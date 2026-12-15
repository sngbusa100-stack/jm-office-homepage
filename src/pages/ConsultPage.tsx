import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { office, isAcceptingRequests } from '../data/office';
import { removeStorage, safeSessionGet, safeSessionSet } from '../lib/browserStorage';
import { submitConsult } from '../lib/consultSubmit';
import type { ConsultDiagnosis, SubmitErrorKind, VisaConsultDiagnosis } from '../lib/consultSubmit';
import type { ResultLevel } from '../types/content';
import { readAttribution, trackContactClick, trackFunnelEvent } from '../lib/funnel';
import { OfficeLocation } from '../components/OfficeLocation';
import { VisaIntakeFields } from '../components/VisaIntakeFields';
import { DeadlineReportField } from '../components/DeadlineReportField';
import type { DeadlineReport } from '../data/deadlineReport';
import { diagnosisForm, diagnosisTopicSlug } from '../../api/_diagnosis-routing.mjs';
import { checkPath, classifyAnswers, summarize, LEVEL_LABEL } from '../domain/diagnosis';
import { findCheck } from '../data/checks';
import { CONSULT_TOPIC_BY_SLUG } from '../data/consultTopics';
import { EMPTY_VISA_INTAKE, buildVisaIntakePayload, intakeWording } from '../data/visaIntake';
import type { VisaIntakeAnswers } from '../data/visaIntake';

const VISA_TOPIC = '출입국 · 비자';
const DIAGNOSIS_LANGUAGES = ['ko', 'en', 'zh', 'vi', 'ja'];

const LEVEL_KEYS: ResultLevel[] = ['urgent', 'documents', 'official', 'ready'];

/** 외부 사이트(비자 진단 등)에서 ?topic=슬러그로 분야를 미리 선택해 진입할 수 있다. */
const TOPIC_SLUGS = CONSULT_TOPIC_BY_SLUG;

const TOPIC_FUNNEL = {
  dui: 'dui',
  suspension: 'suspension',
  permit: 'permit',
  visa: 'visa',
  veterans: 'veterans',
  land: 'documents',
} as const;

const VISA_CODES = {
  d2: 'D-2',
  d10: 'D-10',
  e7: 'E-7',
  f27: 'F-2-7',
  f5: 'F-5',
  f6: 'F-6',
} as const;
type VisaSlug = keyof typeof VISA_CODES;

function isVisaSlug(value: string): value is VisaSlug {
  return Object.hasOwn(VISA_CODES, value);
}

function visaCode(value: string): string {
  return isVisaSlug(value) ? VISA_CODES[value] : value.toUpperCase();
}

type VisaHandoffStatus = 'idle' | 'loading' | 'loaded' | 'expired' | 'error';
interface VisaHandoffState {
  token: string;
  status: VisaHandoffStatus;
  value?: VisaConsultDiagnosis;
}
type VisaHandoffFetchResult =
  | { status: 'loaded'; value: VisaConsultDiagnosis }
  | { status: 'expired' | 'error' };

// React StrictMode가 effect를 개발 중 두 번 실행해도 GETDEL 토큰을 두 번
// 소비하지 않도록 같은 토큰의 진행·완료 요청을 하나로 공유한다.
const visaHandoffRequests = new Map<string, Promise<VisaHandoffFetchResult>>();

function fetchVisaHandoff(token: string): Promise<VisaHandoffFetchResult> {
  const existing = visaHandoffRequests.get(token);
  if (existing) return existing;
  const request = fetch('/api/visa-handoff', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'consume', token }),
  })
    .then(async (response): Promise<VisaHandoffFetchResult> => {
      if (!response.ok) {
        return { status: response.status === 404 ? 'expired' : 'error' };
      }
      const data = await response.json() as { visaDiagnosis?: VisaConsultDiagnosis };
      const value = data.visaDiagnosis;
      if (
        !value
        || value.schemaVersion !== 1
        || value.consent !== true
        || typeof value.visaSlug !== 'string'
        || typeof value.answers !== 'object'
      ) return { status: 'error' };
      return { status: 'loaded', value };
    })
    .catch((): VisaHandoffFetchResult => ({ status: 'error' }));
  visaHandoffRequests.set(token, request);
  void request.finally(() => {
    if (visaHandoffRequests.get(token) === request) {
      visaHandoffRequests.delete(token);
    }
  });
  return request;
}

function readStoredVisaDiagnosis(token: string): VisaConsultDiagnosis | undefined {
  const raw = safeSessionGet('consult:visaDiagnosis');
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as { token?: unknown; value?: VisaConsultDiagnosis };
    if (
      parsed.token === token
      && parsed.value?.schemaVersion === 1
      && parsed.value.consent === true
      && typeof parsed.value.visaSlug === 'string'
      && parsed.value.answers
      && typeof parsed.value.answers === 'object'
    ) return parsed.value;
  } catch {
    // 손상되거나 다른 토큰의 임시값은 무시한다.
  }
  return undefined;
}

/** 비자 진단 연결 안내에 붙일 한 줄 요약. 상담 내용(고객이 쓰는 글)에는 넣지 않는다. */
function visaSummary(diagnosis: VisaConsultDiagnosis): string {
  const level = {
    checked: diagnosis.answers.stayHistory === 'deferred' ? '상담에서 확인할 항목 있음' : '현재 답변상 추가 표시 없음',
    'needs-documents': '서류 보완 항목 있음',
    'official-check': '공식 확인 항목 있음',
    urgent: '긴급 확인 항목 있음',
  }[diagnosis.level];
  return `${visaCode(diagnosis.visaSlug)} · ${level}`;
}

/** 진단 결과 페이지에서 저장해 둔 진단 상세를 읽는다. 없거나 손상되면 무시한다. */
function readDiagnosis(): ConsultDiagnosis | undefined {
  const raw = safeSessionGet('consult:diagnosis');
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as ConsultDiagnosis;
    if (typeof parsed.domain === 'string' && parsed.answers && typeof parsed.answers === 'object') {
      const definition = findCheck(parsed.domain);
      // 문항을 고치기 전에 남긴 답(같은 탭에 남은 옛 진단)은 뜻이 다를 수 있어 쓰지 않는다.
      if (!definition || parsed.form !== diagnosisForm(definition)) return undefined;
      const { answers } = checkPath(definition, parsed.answers);
      const { counts } = summarize(definition, classifyAnswers(definition, answers));
      return { ...parsed, answers, counts };
    }
  } catch {
    // 손상된 저장값은 진단 없이 접수한다.
  }
  return undefined;
}

/** 함께 보낼 진단 답변을 문항·선택지 문장으로 풀어 보여 준다(진단 정의에 없는 답은 뺀다). */
function describeDiagnosis(diagnosis: ConsultDiagnosis): { question: string; answer: string }[] {
  const definition = findCheck(diagnosis.domain);
  if (!definition) return [];
  return checkPath(definition, diagnosis.answers).questions.flatMap((question) => {
    const option = question.options.find((item) => item.id === diagnosis.answers[question.id]);
    return option ? [{ question: question.text, answer: option.label }] : [];
  });
}

/** 진단 등급별 개수 요약. 함께 보내기 옆에 읽기 전용으로 보여 주고, 상담 내용에는 넣지 않는다. */
function diagnosisCountsText(counts: ConsultDiagnosis['counts']): string {
  return LEVEL_KEYS
    .filter((level) => (counts?.[level] ?? 0) > 0)
    .map((level) => `${LEVEL_LABEL[level]} ${counts?.[level]}`)
    .join(', ');
}

/** 접수번호 복사 버튼. clipboard가 없거나 실패하면 아무 표시도 하지 않는다. */
function CopyInquiryId({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard?.writeText(id);
    } catch {
      return;
    }
    if (!navigator.clipboard) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  }
  return (
    <button className="button button--ghost" type="button" onClick={() => { void copy(); }} aria-live="polite">
      {copied ? '복사했습니다' : '접수번호 복사'}
    </button>
  );
}

export function ConsultPage() {
  const accepting = isAcceptingRequests(office);
  const kakaoUrl = accepting ? office.kakaoChannelUrl : null;
  const emailAddr = accepting ? office.email : null;
  const openChannelsText = ['온라인 신청', kakaoUrl ? '카카오톡' : '', emailAddr ? '이메일' : ''].filter(Boolean).join('·');
  // 사전 렌더링(Node)된 폼은 스크립트가 붙기 전까지 막아 둔다. 그대로 제출되면
  // 브라우저 기본 GET으로 성함·연락처가 주소창·서버 기록에 남고 접수도 되지 않는다.
  const formEnabled = accepting && typeof window !== 'undefined';
  const [searchParams] = useSearchParams();
  const topicSlug = searchParams.get('topic') ?? '';
  const presetTopic = TOPIC_SLUGS[topicSlug];
  const handoffToken = searchParams.get('handoff') ?? '';
  const visaSlug = searchParams.get('visa') ?? '';
  const validHandoffToken = /^[A-Za-z0-9_-]{20,80}$/.test(handoffToken);
  const visaFunnelDomain = isVisaSlug(visaSlug)
    ? visaSlug
    : undefined;
  const funnelDomain = visaFunnelDomain
    ?? TOPIC_FUNNEL[topicSlug as keyof typeof TOPIC_FUNNEL]
    ?? 'home';
  // 상담 내용은 고객이 쓰는 글이다. 진단 요약은 넣지 않고(첨부를 고른 경우에만 진단으로 간다),
  // 비자 안내 페이지에서 온 경우에만 그 비자 코드를 보이는 첫 줄로 적어 둔다(고객이 지울 수 있다).
  const [message, setMessage] = useState(() => (visaSlug ? `[비자 선택] ${visaCode(visaSlug)}\n\n` : ''));
  const [handoffState, setHandoffState] = useState<VisaHandoffState>({
    token: handoffToken,
    status: validHandoffToken ? 'loading' : 'idle',
  });
  const handoffStatus = handoffState.token === handoffToken
    ? handoffState.status
    : validHandoffToken ? 'loading' : 'idle';
  const visaDiagnosis = handoffState.token === handoffToken
    && handoffState.status === 'loaded'
    ? handoffState.value
    : undefined;
  // 분야는 기본값 없이 비워 둔다. 첫 항목(음주운전)이 기본값이면 다른 분야 문의가
  // 음주운전으로 접수되고, 로컬 연동기의 사건 유형·회신 템플릿까지 잘못 고른다.
  // 진단 결과 화면에서 남긴 셀프 진단. 자동으로 보내지 않고, 같은 분야일 때
  // 화면의 '함께 보내기'를 고른 경우에만 접수에 붙인다(보고서 2-1 4번).
  const [storedDiagnosis] = useState<ConsultDiagnosis | undefined>(readDiagnosis);
  const diagnosisTopic = storedDiagnosis ? TOPIC_SLUGS[diagnosisTopicSlug(storedDiagnosis.domain, storedDiagnosis.answers)] : undefined;
  const diagnosisItems = storedDiagnosis ? describeDiagnosis(storedDiagnosis) : [];
  const diagnosisCounts = storedDiagnosis ? diagnosisCountsText(storedDiagnosis.counts) : '';
  const [attachChoice, setAttachChoice] = useState(false);
  const [selectedTopic, setSelectedTopic] = useState<string>(presetTopic ?? diagnosisTopic ?? '');
  const [topicMissing, setTopicMissing] = useState(false);
  const topic = visaDiagnosis ? VISA_TOPIC : selectedTopic;
  // 주소의 ?topic=이 바뀌면(다른 화면에서 다시 진입) 분야 선택도 그 값으로 되돌린다.
  useEffect(() => { setSelectedTopic(presetTopic ?? diagnosisTopic ?? ''); }, [presetTopic, diagnosisTopic]);
  const showDiagnosisAttach = Boolean(diagnosisTopic) && diagnosisItems.length > 0 && !visaDiagnosis;
  const diagnosisMatches = diagnosisTopic === topic;
  const attachDiagnosis = showDiagnosisAttach && diagnosisMatches && attachChoice;
  const [visaIntake, setVisaIntake] = useState<VisaIntakeAnswers>(EMPTY_VISA_INTAKE);
  // 기한 자가 응답은 비자 외 분야에서만 묻고 보낸다(비자는 접수 질문이 따로 있다).
  const [deadlineReport, setDeadlineReport] = useState<DeadlineReport | ''>('');
  const asksDeadline = Boolean(topic) && topic !== VISA_TOPIC;
  // 업무 페이지의 '기한이 급하면 상담부터'(법정 기한이 있는 분야만)로 들어오면 긴급 안내를 폼 위에 둔다.
  const urgentEntry = searchParams.get('priority') === 'urgent';
  const personalVisaDiagnosis = visaIntake.requester === 'self' ? visaDiagnosis : undefined;
  const proxyVisaRequest = Boolean(visaIntake.requester && visaIntake.requester !== 'self');
  const diagnosisStay = personalVisaDiagnosis?.answers.stayStatus ?? '';
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [inquiryId, setInquiryId] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<SubmitErrorKind>('outage');
  // 새로고침 뒤에도 실패한 제출은 같은 키를 써서 중복 등록을 막는다.
  const [submissionId] = useState<string>(readOrCreateSubmissionId);

  // 비자 진단에서 쓴 언어를 연락 언어로 미리 골라 둔다(바꿀 수 있음).
  useEffect(() => {
    const language = visaDiagnosis?.language;
    if (language && DIAGNOSIS_LANGUAGES.includes(language)) {
      setVisaIntake((current) => (current.language === 'ko' ? { ...current, language } : current));
    }
  }, [visaDiagnosis?.language]);

  useEffect(() => {
    void trackFunnelEvent({
      event: 'consult_view',
      domain: funnelDomain,
      path: '/consult',
    });
  }, [funnelDomain]);

  useEffect(() => {
    if (!validHandoffToken) {
      removeStorage('sessionStorage', 'consult:visaDiagnosis');
      setHandoffState({ token: handoffToken, status: 'idle' });
      return;
    }
    const cached = readStoredVisaDiagnosis(handoffToken);
    if (cached) {
      setHandoffState({ token: handoffToken, status: 'loaded', value: cached });
      return;
    }
    removeStorage('sessionStorage', 'consult:visaDiagnosis');

    let active = true;
    setHandoffState({ token: handoffToken, status: 'loading' });
    void fetchVisaHandoff(handoffToken)
      .then((result) => {
        if (result.status !== 'loaded') {
          if (active) setHandoffState({ token: handoffToken, status: result.status });
          return;
        }
        const value = result.value;
        safeSessionSet('consult:visaDiagnosis', JSON.stringify({ token: handoffToken, value }));
        if (active) {
          setHandoffState({ token: handoffToken, status: 'loaded', value });
        }
      });
    return () => { active = false; };
  }, [handoffToken, validHandoffToken]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !accepting
      || !office.formEndpoint
      || status === 'sending'
      || (validHandoffToken && (handoffStatus === 'idle' || handoffStatus === 'loading'))
    ) return;
    if (!topic) {
      setTopicMissing(true);
      return;
    }
    const form = new FormData(event.currentTarget);
    setStatus('sending');
    const diagnosis = attachDiagnosis ? storedDiagnosis : undefined;
    const utmSource = safeSessionGet('consult:utm') ?? undefined;
    const attribution = readAttribution();
    const result = await submitConsult(office.formEndpoint, {
      name: String(form.get('name') ?? ''),
      phone: String(form.get('phone') ?? ''),
      email: String(form.get('email') ?? ''),
      topic,
      message,
      consent: form.get('consent') === 'on',
      company: String(form.get('company') ?? ''),
      ...(diagnosis ? { diagnosis, sourcePath: `/check/${diagnosis.domain}/result` } : {}),
      ...(personalVisaDiagnosis ? {
        visaDiagnosis: personalVisaDiagnosis,
        sourcePath: `/result?visa=${encodeURIComponent(personalVisaDiagnosis.visaSlug)}`,
      } : {}),
      ...(topic === VISA_TOPIC ? { visaIntake: buildVisaIntakePayload(visaIntake, diagnosisStay) } : {}),
      ...(asksDeadline && deadlineReport ? { deadlineReport } : {}),
      ...(utmSource ? { utmSource } : {}),
      ...(Object.keys(attribution).length > 0 ? { attribution } : {}),
      submissionId,
    });
    setStatus(result.status);
    setInquiryId(result.status === 'sent' ? (result.id ?? null) : null);
    if (result.status === 'error') setErrorKind(result.kind);
    if (result.status === 'sent') {
      void trackFunnelEvent({
        event: 'consult_submit',
        domain: funnelDomain,
        path: '/consult',
      });
      // 접수 완료된 개인 데이터와 제출 키를 브라우저 세션에서 즉시 정리한다.
      removeStorage('sessionStorage', 'consult:diagnosis');
      removeStorage('sessionStorage', 'consult:utm');
      removeStorage('sessionStorage', 'consult:attribution');
      removeStorage('sessionStorage', 'consult:submission');
      removeStorage('sessionStorage', 'consult:visaDiagnosis');
    }
  }

  const hasDirectChannel = Boolean(kakaoUrl || emailAddr);
  const urgentNotice = (
    <section className="card level-urgent">
      <h2>기한이 임박했다면 기다리지 마세요</h2>
      {accepting && (
        <p>
          처분·이의신청·체류 만료 기한이 얼마 남지 않았다면
          {hasDirectChannel ? (
            <>
              {kakaoUrl ? (
                <>
                  {' '}
                  <a href={kakaoUrl} target="_blank" rel="noopener noreferrer">카카오톡 채널</a>
                </>
              ) : ''}
              {emailAddr ? (
                <>
                  {kakaoUrl ? '이나 ' : ' '}이메일(
                  <a
                    href={`mailto:${emailAddr}`}
                    onClick={() => trackContactClick('email', funnelDomain)}
                  >
                    {emailAddr}
                  </a>
                  )
                </>
              ) : ''}
              로 바로 연락하시거나 온라인 상담 신청서에서 기한 항목을 표시해 접수해 주세요. 기한과 대응 여부부터 우선 확인해 드립니다.
            </>
          ) : (
            ' 온라인 상담 신청서에서 기한 항목을 표시해 접수해 주세요. 기한과 대응 여부부터 우선 확인해 드립니다.'
          )}
        </p>
      )}
      <p className={accepting ? 'note' : undefined}>
        공적 기관의 즉시 안내가 필요한 경우 국민권익위원회 상담전화(국번 없이 110) 또는
        해당 처분을 한 기관, 외국인 체류·비자 문의는 외국인종합안내센터(국번 없이 1345)에서도 확인하실 수 있습니다.
      </p>
    </section>
  );

  return (
    <div className="page-shell section narrow-page">
      <header className="page-header">
        <h1>상담 안내</h1>
      </header>

      {!accepting && (
        <section className="card">
          <h2>상담·수임 접수는 개업 후 시작됩니다</h2>
          <p>
            현재 개업 준비 중으로 접수 중인 상담·대행 서비스가 없습니다.
            개업과 필수 고지(등록번호 게시) 준비가 끝나면 이 페이지에서 바로 신청하실 수 있습니다.
          </p>
        </section>
      )}

      <section aria-labelledby="channels">
        <h2 id="channels">상담 채널</h2>
        <div className="grid-2">
          <article className="card">
            <h3>온라인 신청</h3>
            <p className="note">{accepting ? '아래 상담 신청서를 작성해 주세요.' : '개업 후 신청하실 수 있습니다.'}</p>
          </article>
          <article className="card">
            <h3>카카오톡 채널</h3>
            {kakaoUrl
              ? <a className="button button--primary" href={kakaoUrl} target="_blank" rel="noopener noreferrer">카카오톡으로 문의</a>
              : <p className="note">준비 중입니다.</p>}
          </article>
        </div>
        {office.email && (
          <article className="card consult-email-card">
            <h3>이메일</h3>
            {emailAddr ? (
              <>
                <p className="note">
                  통지서 사본이나 서류 사진이 있다면 주민등록번호 등 고유식별·민감정보를 가려 이메일({emailAddr})로 보내 주세요.
                </p>
                <a
                  className="button button--ghost"
                  href={`mailto:${emailAddr}`}
                  onClick={() => trackContactClick('email', funnelDomain)}
                >
                  이메일로 문의
                </a>
              </>
            ) : (
              <p className="note">개업 후 문의하실 수 있습니다.</p>
            )}
          </article>
        )}
        <p className="note consult-channel-note">
          {accepting
            ? `전화 문의는 별도로 받지 않으며, ${openChannelsText}${openChannelsText.endsWith('이메일') ? '로' : '으로'} 접수해 주시면 대표 행정사가 직접 확인한 뒤 영업일 기준 24시간 이내(기한 임박 사안은 당일 우선)에 연락드립니다.`
            : '전화 문의는 별도로 받지 않으며, 개업 후 온라인으로 접수하실 수 있습니다.'}
        </p>
      </section>

      {urgentEntry && urgentNotice}

      <form className="card consult-form" onSubmit={handleSubmit}>
        <h2>상담 신청</h2>
        {handoffStatus === 'loading' && <p className="note" role="status">비자 진단 결과를 안전하게 불러오는 중입니다.</p>}
        {handoffStatus === 'loaded' && visaDiagnosis && (
          <p className="note" role="status">
            {proxyVisaRequest
              ? '대신 신청하는 경우에는 비자를 받을 분을 기준으로 아래 질문에 답해 주세요.'
              : <>동의하신 비자 진단 결과가 상담 화면에 안전하게 연결되었습니다.{personalVisaDiagnosis && ` — ${visaSummary(personalVisaDiagnosis)}`}</>}
          </p>
        )}
        {handoffStatus === 'expired' && (
          <p className="note" role="alert">진단 결과 연결이 만료되었거나 이미 사용되었습니다. 아래에 내용을 직접 적어 일반 상담을 신청할 수 있습니다.</p>
        )}
        {handoffStatus === 'error' && (
          <p className="note" role="alert">진단 결과를 불러오지 못했습니다. 아래에 내용을 직접 적어 일반 상담을 신청할 수 있습니다.</p>
        )}
        <input type="text" name="company" className="sr-only" tabIndex={-1} autoComplete="off" aria-hidden="true" />
        <label>성함<input type="text" name="name" required disabled={!formEnabled} /></label>
        <label>연락처<input type="tel" name="phone" required disabled={!formEnabled} /></label>
        <label>이메일 (선택 — 서면 답변을 원하시면 입력해 주세요)
          <input type="email" name="email" disabled={!formEnabled} />
        </label>
        <label>분야
          <select
            name="topic"
            value={topic}
            onChange={(e) => { setSelectedTopic(e.target.value); setTopicMissing(false); }}
            disabled={!formEnabled || Boolean(visaDiagnosis)}
            required
          >
            <option value="" disabled>분야를 선택해 주세요</option>
            <option>음주운전 면허 구제</option>
            <option>영업정지 · 행정심판</option>
            <option value="인허가">인허가 · 등록 · 변경 / 토지개발 / 공공조달 · 기업인증</option>
            <option>출입국 · 비자</option>
            <option>국가보훈</option>
            <option>토지보상 · 내용증명 · 계약서</option>
          </select>
          {visaDiagnosis && <input type="hidden" name="topic" value="출입국 · 비자" />}
        </label>
        {topicMissing && !topic && <p className="note" role="alert">상담 분야를 선택해 주세요.</p>}
        {topic === VISA_TOPIC && (
          <VisaIntakeFields
            answers={visaIntake}
            onChange={(patch) => setVisaIntake((current) => ({ ...current, ...patch }))}
            disabled={!formEnabled}
            fromDiagnosis={personalVisaDiagnosis?.answers ?? null}
          />
        )}
        {asksDeadline && (
          <DeadlineReportField value={deadlineReport} onChange={setDeadlineReport} disabled={!formEnabled} />
        )}
        <label>상담 내용
          <span className="note">
            지금 가장 걱정되는 점이나 정해진 날짜를 한두 줄로 적어 주세요. 주민등록번호·외국인등록번호·여권번호·운전면허번호,
            계좌번호, 신분증·여권 사진, 병명 같은 진단 내용은 적거나 보내지 마세요. 필요한 자료는 상담 후 따로 안내드립니다.
            전화 회신을 원하시면 통화 가능한 시간대를 적어 주세요(선택).
          </span>
          <textarea
            name="message"
            rows={5}
            maxLength={2000}
            placeholder={topic === VISA_TOPIC ? intakeWording(visaIntake.requester).messageExample : undefined}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            disabled={!formEnabled}
          />
        </label>
        {showDiagnosisAttach && (
          <div className={diagnosisMatches ? 'consult-diagnosis consult-diagnosis--ready' : 'consult-diagnosis'}>
            <p className={diagnosisMatches ? 'consult-diagnosis__title' : 'note'}>
              <strong>
                {diagnosisMatches
                  ? '방금 완료하신 셀프 진단 결과가 준비되어 있습니다'
                  : `이전 셀프 진단 결과(${diagnosisTopic})`}
              </strong>
            </p>
            <label className="agree">
              <input
                type="checkbox"
                checked={attachDiagnosis}
                onChange={(e) => setAttachChoice(e.target.checked)}
                disabled={!formEnabled || !diagnosisMatches}
              />
              셀프 진단 답변 {diagnosisItems.length}개 함께 보내기(선택)
            </label>
            <p className="note">
              {diagnosisMatches
                ? '체크하시면 아래 답변이 상담 신청과 함께 전달되어 같은 질문을 다시 묻지 않고 바로 검토해 드립니다. 고르지 않아도 상담을 받으실 수 있습니다.'
                : `진단 분야(${diagnosisTopic})와 상담 분야가 달라 함께 보내지 않습니다.`}
            </p>
            {diagnosisCounts && <p className="note">진단 결과: {diagnosisCounts}</p>}
            <details>
              <summary>보낼 답변 보기</summary>
              <ul>
                {diagnosisItems.map((item) => (
                  <li key={item.question}>{item.question} — {item.answer}</li>
                ))}
              </ul>
            </details>
          </div>
        )}
        <label className="agree">
          <input type="checkbox" name="consent" required disabled={!formEnabled} />
          <span>개인정보 수집·이용에 동의합니다 — 수집 항목: 이름·전화번호·이메일(선택)·분야·문의 글, 기한 질문의 답(답한 경우),
          함께 보내기를 고른 경우 진단 답변, 출입국·비자 분야는 위 질문의 답(선택 항목은 답한 경우만). 목적: 상담 회신. 보관: 처리 완료 후 120일 뒤 파기.
          국외 이전: 접수 서버·저장소 Vercel·Upstash(미국), 접수 알림 Telegram에 처리를 맡깁니다.
          동의하지 않으실 수 있으나, 이 경우 온라인 신청은 접수되지 않습니다.{' '}
          {alternativeIntakeNotice()}선택 항목은 답하지
          않아도 상담을 받으실 수 있습니다. 자세한 내용은 <a href="/privacy">개인정보처리방침</a>을 확인해 주세요.</span>
        </label>
        <button
          className="button button--accent"
          type="submit"
          disabled={
            !formEnabled
            || status === 'sending'
            || status === 'sent'
            || (validHandoffToken && (handoffStatus === 'idle' || handoffStatus === 'loading'))
          }
        >
          {handoffStatus === 'loading' ? '진단 결과 불러오는 중...' : status === 'sending' ? '전송 중...' : '상담 신청하기'}
        </button>
        {status === 'sent' && (
          <p className="note" role="status">
            상담 신청이 접수되었습니다.{inquiryId ? ` 접수번호는 ${inquiryId}입니다.` : ''} 대표 행정사가 내용을 확인한 뒤 영업일 기준 24시간 이내(기한 임박 사안은 당일 우선)에 연락드립니다.
          </p>
        )}
        {status === 'sent' && inquiryId && <CopyInquiryId id={inquiryId} />}
        {status === 'error' && (
          <p className="note" role="alert">{submitErrorMessage(errorKind)}</p>
        )}
        {!accepting && <p className="note">개업 전에는 신청이 접수되지 않습니다. 상담·수임 접수는 개업 후 시작됩니다.</p>}
      </form>

      {office.address && office.mapQuery && (
        <section id="location" className="card" aria-labelledby="location-title">
          <h2 id="location-title">오시는 길</h2>
          <OfficeLocation />
        </section>
      )}

      {!urgentEntry && urgentNotice}
    </div>
  );
}

function alternativeIntakeNotice(): string {
  if (!office.isOpen) return '';
  const parts = [
    office.kakaoChannelUrl ? '카카오톡 채널' : '',
    office.email ? `이메일(${office.email})` : '',
  ].filter(Boolean);
  return parts.length ? `${parts.join(' 또는 ')}로도 문의하실 수 있습니다. ` : '';
}

/** 전송 실패 안내(CV-12). */
export function submitErrorMessage(kind: SubmitErrorKind): string {
  const alt = alternativeIntakeNotice().trim();
  const alternative = alt ? ` ${alt}` : '';
  switch (kind) {
    case 'closed':
      return `지금은 홈페이지 접수를 받지 않고 있습니다.${alternative}`;
    case 'storage':
      return `접수 저장을 확인하지 못했습니다. 이 화면에서 1분 뒤 다시 신청해 주세요.${alternative}`;
    case 'retry':
      return '요청이 잠시 몰려 접수하지 못했습니다. 1~2분 뒤 다시 눌러 주세요. 같은 내용이 두 번 접수되지는 않습니다.';
    case 'invalid':
      return '입력하신 내용을 확인하지 못했습니다. 이름·연락처·문의 내용을 다시 확인한 뒤 눌러 주세요.';
    default:
      return `일시적인 문제로 전송하지 못했습니다. 잠시 후 다시 시도해 주세요.${alternative}`;
  }
}

function createSubmissionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
}

function readOrCreateSubmissionId(): string {
  const existing = safeSessionGet('consult:submission');
  if (existing && /^[A-Za-z0-9-]{8,64}$/.test(existing)) return existing;
  const created = createSubmissionId();
  safeSessionSet('consult:submission', created);
  return created;
}
