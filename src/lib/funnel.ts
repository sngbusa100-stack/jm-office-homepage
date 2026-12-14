import { readStorage, safeSessionGet, safeSessionSet, writeStorage } from './browserStorage';

export const FUNNEL_EVENTS = [
  'landing_view',
  'landing_cta_click',
  'diagnosis_start',
  'diagnosis_complete',
  'consult_view',
  'consult_submit',
  // 연락 버튼 누름(2026-11-14 D13). 단계가 아니라 창구별 횟수라 관리 화면 퍼널 칸에는 넣지 않는다.
  'contact_phone_click',
  'contact_email_click',
] as const;

export const FUNNEL_DOMAINS = [
  'home',
  'dui',
  'suspension',
  'permit',
  'visa',
  'veterans',
  'documents',
  'landdev',
  'land',
  'appeal',
  'procurement',
  'd2',
  'd10',
  'e7',
  'f27',
  'f5',
  'f6',
] as const;

export type FunnelEventName = typeof FUNNEL_EVENTS[number];
export type FunnelDomain = typeof FUNNEL_DOMAINS[number];

export interface Attribution {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
}

const LINK_SOURCES = new Set([
  'naver',
  'google',
  'kakao',
  'instagram',
  'facebook',
  'youtube',
  'blog',
  'tistory',
  'blogspot',
  'referral',
  'newsletter',
  'jm_main',
  'jm_visa_precheck',
]);
const FUNNEL_SOURCE_BUCKETS = new Set([
  'direct',
  ...LINK_SOURCES,
  // 지도 장소 화면의 홈페이지 링크(utm_medium=place) — 집계 전용이라 다른 사이트로 넘기는 UTM(LINK_SOURCES)에는 넣지 않는다.
  'naver_place',
  'google_place',
  'kakao_place',
  'other',
]);

function safeLinkValue(value: string | undefined): string | undefined {
  return value && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value) ? value : undefined;
}

export function normalizeFunnelSource(value: string | undefined): string {
  const source = value?.trim().toLowerCase();
  if (!source) return 'direct';
  return FUNNEL_SOURCE_BUCKETS.has(source) ? source : 'other';
}

/** 집계에 보낼 출처 묶음. 지도 장소 링크(naver·google·kakao + medium=place)는 검색과 나눠 'naver_place'처럼 센다(2026-11-25). */
export function funnelSourceOf(attribution: Attribution): string {
  const source = normalizeFunnelSource(attribution.source);
  const place = `${source}_place`;
  return attribution.medium?.toLowerCase() === 'place' && FUNNEL_SOURCE_BUCKETS.has(place) ? place : source;
}

/** 사이트 사이를 이동할 때 허용된 UTM과 내부 접점만 이어 붙인다. */
export function attributedExternalUrl(
  rawUrl: string,
  touchpoint: string,
  suppliedAttribution?: Attribution,
): string {
  const url = new URL(rawUrl);
  const attribution = suppliedAttribution ?? readAttribution();
  const source = safeLinkValue(attribution.source)?.toLowerCase();
  if (source && LINK_SOURCES.has(source)) url.searchParams.set('utm_source', source);
  for (const key of ['medium', 'campaign'] as const) {
    const value = safeLinkValue(attribution[key]);
    if (value) url.searchParams.set(`utm_${key}`, value);
  }
  const priorContent = safeLinkValue(attribution.content);
  const nextContent = safeLinkValue(touchpoint);
  if (nextContent) {
    url.searchParams.set(
      'utm_content',
      priorContent ? `${priorContent}--${nextContent}`.slice(0, 80) : nextContent,
    );
  }
  return url.toString();
}

export interface FunnelEventInput {
  event: FunnelEventName;
  domain: FunnelDomain;
  path: string;
}

const ATTRIBUTION_KEY = 'consult:attribution';

function cleanValue(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.trim().slice(0, 80);
  return cleaned || undefined;
}

/** 허용된 유입 식별자만 남긴다. 이름·전화·상담내용 같은 임의 필드는 받을 수 없다. */
export function sanitizeAttribution(value: unknown): Attribution {
  const input = typeof value === 'object' && value !== null
    ? value as Record<string, unknown>
    : {};
  const result: Attribution = {};
  for (const key of ['source', 'medium', 'campaign', 'content'] as const) {
    const cleaned = cleanValue(input[key]);
    if (cleaned) result[key] = cleaned;
  }
  return result;
}

export function readAttribution(): Attribution {
  const raw = safeSessionGet(ATTRIBUTION_KEY);
  if (!raw) return {};
  try {
    return sanitizeAttribution(JSON.parse(raw));
  } catch {
    return {};
  }
}

const OWN_HOSTS = /(^|\.)(jungmyungoffice\.(com|co\.kr)|localhost)$/;

/**
 * 이전 사이트 주소(referrer)를 출처 묶음 이름 하나로만 바꾼다(2026-11-25).
 * 주소·검색어는 어디에도 남기지 않는다. 우리 사이트에서 온 이동은 출처로 보지 않는다.
 */
export function referrerSource(referrer: string): string | undefined {
  let host: string;
  try {
    const url = new URL(referrer);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    host = url.hostname.toLowerCase();
  } catch {
    return undefined;
  }
  if (!host || OWN_HOSTS.test(host)) return undefined;
  const is = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  if (is('blog.naver.com')) return 'blog';
  if (is('tistory.com')) return 'tistory';
  if (/(^|\.)blogspot\.[a-z.]+$/.test(host)) return 'blogspot';
  if (is('naver.com')) return 'naver';
  if (/(^|\.)google\.[a-z.]+$/.test(host)) return 'google';
  if (is('daum.net') || is('kakao.com')) return 'kakao';
  if (is('instagram.com')) return 'instagram';
  if (is('facebook.com')) return 'facebook';
  if (is('youtube.com') || host === 'youtu.be') return 'youtube';
  return 'referral';
}

/**
 * 현재 URL의 UTM 값만 기존 세션 값 위에 합친다.
 * 세션에 출처가 아직 없고 UTM에도 없으면 이전 사이트 주소로 출처 묶음만 정한다.
 */
export function captureAttribution(
  search = window.location.search,
  referrer = typeof document === 'undefined' ? '' : document.referrer,
): Attribution {
  const params = new URLSearchParams(search);
  const incoming = sanitizeAttribution({
    source: params.get('utm_source'),
    medium: params.get('utm_medium'),
    campaign: params.get('utm_campaign'),
    content: params.get('utm_content'),
  });
  const stored = readAttribution();
  if (!incoming.source && !stored.source) {
    const fromReferrer = referrerSource(referrer);
    if (fromReferrer) incoming.source = fromReferrer;
  }
  const merged = { ...stored, ...incoming };
  // 새 출처로 다시 들어왔는데 medium이 없으면 앞 방문의 medium(place 등)을 이어 붙이지 않는다.
  if (incoming.source && !incoming.medium) delete merged.medium;
  if (Object.keys(merged).length > 0) {
    safeSessionSet(ATTRIBUTION_KEY, JSON.stringify(merged));
    if (merged.source) safeSessionSet('consult:utm', merged.source);
  }
  return merged;
}

const INTERNAL_KEY = 'funnel:internal';

/**
 * 관리 화면에 로그인한 브라우저는 사무소 점검용으로 보고 이후 퍼널을 보내지 않는다(2026-11-25).
 * 운영 점검 순회가 손님 방문처럼 집계되던 문제(11/12 설명 조회 45건) 때문. 로그아웃해도 표시는 남긴다.
 */
export function markInternalBrowser(): void {
  writeStorage('localStorage', INTERNAL_KEY, '1');
}

/**
 * 전환 이벤트는 업무분야·단계·유입 출처만 전송한다.
 * 개별 이동 경로와 익명 식별자도 중앙 서버에는 전송하지 않는다.
 * 측정 실패가 고객 동선을 막지 않도록 항상 조용히 종료한다.
 */
export async function trackFunnelEvent(
  input: FunnelEventInput,
  endpoint = '/api/funnel',
): Promise<void> {
  if (!FUNNEL_EVENTS.includes(input.event) || !FUNNEL_DOMAINS.includes(input.domain)) return;
  if (readStorage('localStorage', INTERNAL_KEY) === '1') return;
  const path = typeof input.path === 'string' ? input.path.slice(0, 160) : '';
  if (!path.startsWith('/')) return;
  try {
    await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        event: input.event,
        domain: input.domain,
        attribution: { source: funnelSourceOf(readAttribution()) },
      }),
    });
  } catch {
    // 통계 전송 장애는 공개 기능과 상담 신청에 영향을 주지 않는다.
  }
}

/**
 * 전화·이메일 연결 버튼을 누른 횟수만 센다(2026-11-14 D13). 번호·주소·누른 사람은 보내지 않는다.
 * 링크 이동을 막지 않도록 기다리지 않는다(keepalive 전송).
 */
export function trackContactClick(kind: 'phone' | 'email', domain: FunnelDomain = 'home'): void {
  const path = typeof window === 'undefined' ? '/' : window.location.pathname;
  void trackFunnelEvent({
    event: kind === 'phone' ? 'contact_phone_click' : 'contact_email_click',
    domain,
    path,
  });
}
