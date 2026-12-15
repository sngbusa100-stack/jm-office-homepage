import { diagnosisForm } from '../../api/_diagnosis-routing.mjs';
import { checks } from '../data/checks';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRouter } from '../app/AppRouter';
import { office } from '../data/office';
import { submitErrorMessage } from '../pages/ConsultPage';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRouter />
    </MemoryRouter>,
  );
}

describe('상담 페이지 (개업 전)', () => {
  beforeEach(() => sessionStorage.clear());

  it('개업 전에는 채널 주소가 있어도 카드·동의·장애 안내에서 카카오 접수를 권하지 않는다', () => {
    const { isOpen, kakaoChannelUrl } = office;
    try {
      Object.assign(office, { isOpen: false, kakaoChannelUrl: 'https://pf.kakao.com/_test/chat' });
      renderAt('/consult');
      expect(screen.getByRole('button', { name: /상담 신청하기/ })).toBeDisabled();
      expect(screen.getByRole('region', { name: '상담 채널' }).querySelector('a')).toBeNull();
      expect(screen.getByLabelText(/개인정보 수집·이용에 동의/).closest('label')).not.toHaveTextContent('카카오');
      for (const kind of ['closed', 'storage', 'outage'] as const) {
        expect(submitErrorMessage(kind)).not.toContain('카카오');
      }
    } finally {
      Object.assign(office, { isOpen, kakaoChannelUrl });
    }
  });

  it.runIf(office.isOpen)('개업 상태에서는 접수 폼이 열려 있다', () => {
    renderAt('/consult');
    expect(screen.queryAllByText(/개업 후 시작됩니다/)).toHaveLength(0);
    expect(screen.getByRole('button', { name: /상담 신청하기/ })).toBeEnabled();
  });

  it('진단 요약은 상담 내용에 넣지 않고 함께 보내기 옆에 읽기 전용으로 보여 준다', () => {
    sessionStorage.setItem('consult:diagnosis', JSON.stringify({
      domain: 'dui', form: diagnosisForm(checks.dui), answers: { 'dui-disposition': 'revoke' }, counts: { ready: 1 },
    }));
    renderAt('/consult');
    const textarea = screen.getByLabelText(/상담 내용/) as HTMLTextAreaElement;
    expect(textarea.value).toBe('');
    expect(screen.getByText(/^진단 결과: /)).toBeInTheDocument();
  });

  it('함께 남긴 진단이 문항을 고치기 전 판이면 요약도 함께 보내기도 보여 주지 않는다', () => {
    sessionStorage.setItem('consult:diagnosis', JSON.stringify({
      domain: 'dui', form: 'old', answers: { 'dui-disposition': 'revoke' }, counts: { ready: 1 },
    }));
    renderAt('/consult');
    expect(screen.queryByText(/^진단 결과: /)).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /셀프 진단 답변 \d+개 함께 보내기/ })).toBeNull();
    sessionStorage.clear();
  });

  it('긴급 대안 채널(110)을 안내한다', () => {
    renderAt('/consult');
    expect(screen.getAllByText(/110/).length).toBeGreaterThan(0);
  });

  it('외국인종합안내센터(1345)를 분야와 상관없이 안내한다', () => {
    renderAt('/consult');
    expect(screen.getByText(/외국인종합안내센터\(국번 없이 1345\)/)).toBeInTheDocument();
  });

  it.runIf(office.isOpen)('개업 상태의 긴급 안내와 회신 안내에서 전화 없이 카카오톡·이메일·온라인과 영업일 24시간 회신을 안내한다', () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    try {
      renderAt('/consult');
      expect(screen.getByText(/전화 문의는 별도로 받지 않으며/)).toBeInTheDocument();
      expect(screen.getByText(/영업일 기준 24시간 이내/)).toBeInTheDocument();
      const urgentHeading = screen.getByRole('heading', { name: '기한이 임박했다면 기다리지 마세요' });
      const urgentSection = urgentHeading.closest('section') as HTMLElement;
      expect(urgentSection.textContent).toContain('기한과 대응 여부부터 우선 확인해 드립니다');
      expect(urgentSection.textContent).toContain('온라인 상담 신청서에서');
      expect(urgentSection.querySelector('a[href^="tel:"]')).toBeNull();
      if (office.email) {
        const emailLink = urgentSection.querySelector('a[href^="mailto:"]') as HTMLAnchorElement | null;
        expect(emailLink).not.toBeNull();
        emailLink?.click();
        const channelEmail = screen.getByRole('link', { name: '이메일로 문의' });
        channelEmail.click();
        const emailCalls = fetchMock.mock.calls.filter(
          ([url, init]) => url === '/api/funnel' && String((init as RequestInit)?.body ?? '').includes('contact_email_click'),
        );
        expect(emailCalls.length).toBeGreaterThanOrEqual(2);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('개업 전에는 긴급 안내에서도 사무소 전화·카카오톡·이메일 링크를 노출하지 않는다', () => {
    const { isOpen, kakaoChannelUrl } = office;
    try {
      Object.assign(office, { isOpen: false, kakaoChannelUrl: 'https://pf.kakao.com/_test/chat' });
      renderAt('/consult');
      const urgentHeading = screen.getByRole('heading', { name: '기한이 임박했다면 기다리지 마세요' });
      const urgentSection = urgentHeading.closest('section') as HTMLElement;
      expect(urgentSection.querySelector('a[href^="tel:"]')).toBeNull();
      expect(urgentSection.querySelector('a[href*="kakao"]')).toBeNull();
      expect(urgentSection.querySelector('a[href^="mailto:"]')).toBeNull();
    } finally {
      Object.assign(office, { isOpen, kakaoChannelUrl });
    }
  });

  it('고지 페이지들이 열린다', () => {
    renderAt('/privacy');
    expect(screen.getByRole('heading', { level: 1, name: /개인정보/ })).toBeInTheDocument();
    renderAt('/disclaimer');
    expect(screen.getByRole('heading', { level: 1, name: /면책/ })).toBeInTheDocument();
  });
});
