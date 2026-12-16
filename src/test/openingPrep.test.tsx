// 2026-11-14 개업 커밋 준비(목록표 D13·C19): 연락 버튼 누름 횟수, 영업시간 구조화 데이터, 상담 전송 실패 종류별 안내.
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Footer } from '../components/Footer';
import { office } from '../data/office';
import { submitConsult } from '../lib/consultSubmit';
import { trackContactClick } from '../lib/funnel';
import { buildOfficeJsonLd, parseConsultHours } from '../lib/officeContact';
import { submitErrorMessage } from '../pages/ConsultPage';

function funnelBodies(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls
    .filter(([url]) => url === '/api/funnel')
    .map(([, init]) => JSON.parse((init as RequestInit).body as string));
}

describe('D13 전화·이메일 연결 버튼 누름 횟수', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('누른 종류만 보내고 번호·주소는 보내지 않는다', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    vi.stubGlobal('fetch', fetchMock);
    trackContactClick('phone');
    trackContactClick('email', 'visa');
    await Promise.resolve();
    const bodies = funnelBodies(fetchMock);
    expect(bodies).toEqual([
      { event: 'contact_phone_click', domain: 'home', attribution: { source: 'direct' } },
      { event: 'contact_email_click', domain: 'visa', attribution: { source: 'direct' } },
    ]);
    const raw = JSON.stringify(bodies);
    expect(raw).not.toContain(office.phone ?? '없음');
    expect(raw).not.toContain(office.email ?? '없음');
  });

  it('바닥글 이메일 링크를 누르면 한 번 센다(전화번호는 2026-12-16부터 링크가 아님)', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    vi.stubGlobal('fetch', fetchMock);
    render(<MemoryRouter><Footer /></MemoryRouter>);
    expect(screen.queryByRole('link', { name: office.phone! })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: office.email! }));
    await Promise.resolve();
    expect(funnelBodies(fetchMock).map((b) => b.event)).toEqual(['contact_email_click']);
  });

});

describe('C19 영업시간 구조화 데이터', () => {
  it('"월~금 10:00~17:00"을 OpeningHoursSpecification으로 바꾼다', () => {
    expect(parseConsultHours('월~금 10:00~17:00')).toEqual({
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
      opens: '10:00',
      closes: '17:00',
    });
  });

  it('다른 꼴이면 만들지 않는다(틀린 영업시간을 알리지 않게)', () => {
    expect(parseConsultHours('월~금 10:00~17:00(공휴일 휴무)')).toBeNull();
    expect(parseConsultHours('평일 10시~5시')).toBeNull();
    expect(parseConsultHours(null)).toBeNull();
  });

  it('개업 뒤(isOpen)에만 LegalService에 영업시간이 들어간다', () => {
    const open = buildOfficeJsonLd({ ...office, isOpen: true }, 'https://jungmyungoffice.com');
    expect(open?.openingHoursSpecification).toMatchObject({ opens: '10:00', closes: '17:00' });
    const before = buildOfficeJsonLd({ ...office, isOpen: false }, 'https://jungmyungoffice.com');
    expect(before).not.toHaveProperty('openingHoursSpecification');
  });
});

describe('C19 상담 전송 실패를 종류별로 안내(CV-12)', () => {
  beforeEach(() => vi.unstubAllGlobals());

  const respond = (status: number, body: unknown) => vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
  const payload = { name: '시험', phone: '010-0000-0000', email: '', topic: 'other', message: '시험', consent: true, company: '' };

  it.each([
    [true, 'https://jungmyungoffice.com/api/consult', '/api/consult'],
    [false, 'https://jungmyungoffice.com/api/consult', 'https://jungmyungoffice.com/api/consult'],
    [true, 'https://forms.example/custom', 'https://forms.example/custom'],
  ] as const)('개발 환경 %s에서 %s 문의 주소를 처리한다', async (dev, endpoint, expected) => {
    vi.stubEnv('DEV', dev);
    const fetchMock = respond(200, { ok: true });
    vi.stubGlobal('fetch', fetchMock);
    try {
      await submitConsult(endpoint, payload);
      expect(fetchMock).toHaveBeenCalledWith(expected, expect.anything());
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('운영 사이트(jungmyungoffice.com)에서는 같은 출처 경로로 보낸다 — 봇 차단 확인값이 이 경로에만 붙는다', async () => {
    vi.stubEnv('DEV', false);
    const fetchMock = respond(200, { ok: true });
    vi.stubGlobal('fetch', fetchMock);
    const original = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, origin: 'https://jungmyungoffice.com' } });
    try {
      await submitConsult('https://jungmyungoffice.com/api/consult', payload);
      expect(fetchMock).toHaveBeenCalledWith('/api/consult', expect.anything());
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
      vi.unstubAllEnvs();
    }
  });

  it('봇으로 판정된 접수(403)는 일시 장애 안내(다른 연락 방법)로 보인다', async () => {
    vi.stubGlobal('fetch', respond(403, { ok: false, error: 'bot_detected' }));
    expect(await submitConsult('https://forms.example/custom', payload)).toEqual({ status: 'error', kind: 'outage' });
  });

  it.each([
    [503, { ok: false, error: 'not_accepting' }, 'closed'],
    [503, { ok: false, error: 'inquiry_storage_unavailable' }, 'storage'],
    [503, { ok: false, error: 'inquiry_index_unavailable' }, 'outage'],
    [502, { ok: false, error: 'notify_failed' }, 'outage'],
    [500, { ok: false, error: 'server_config' }, 'outage'],
    [429, { ok: false, error: 'rate_limited' }, 'retry'],
    [409, { ok: false, error: 'submission_pending' }, 'retry'],
    [400, { ok: false, errors: ['name'] }, 'invalid'],
  ])('%i %j → %s', async (status, body, kind) => {
    vi.stubGlobal('fetch', respond(status, body));
    await expect(submitConsult('/api/consult', payload as never)).resolves.toEqual({ status: 'error', kind });
  });

  it('네트워크 오류는 일시 장애로 본다', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await expect(submitConsult('/api/consult', payload as never)).resolves.toEqual({ status: 'error', kind: 'outage' });
  });

  it('접수 닫힘만 "받지 않고 있습니다", 전화는 권하지 않고 카카오·이메일은 개업 후 있을 때만 말한다', () => {
    expect(submitErrorMessage('closed')).toContain('받지 않고 있습니다');
    expect(submitErrorMessage('retry')).toContain('다시 눌러');
    expect(submitErrorMessage('outage')).not.toContain('받지 않고');
    for (const kind of ['closed', 'storage', 'outage'] as const) {
      expect(submitErrorMessage(kind)).not.toMatch(/전화/);
      expect(submitErrorMessage(kind).includes('카카오톡')).toBe(office.isOpen && Boolean(office.kakaoChannelUrl));
      expect(submitErrorMessage(kind).includes('이메일')).toBe(office.isOpen && Boolean(office.email));
    }
  });
});
