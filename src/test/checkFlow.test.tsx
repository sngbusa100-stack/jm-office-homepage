import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AppRouter } from '../app/AppRouter';
import { checks } from '../data/checks';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRouter />
    </MemoryRouter>,
  );
}

async function finishDui(choices: Record<string, string>) {
  const user = userEvent.setup();
  renderAt('/check/dui');
  const visited: string[] = [];
  for (let i = 0; i < checks.dui.questions.length; i++) {
    const options = await screen.findAllByRole<HTMLInputElement>('radio');
    const id = options[0].name;
    visited.push(id);
    const selected = choices[id] ? options.find((option) => option.value === choices[id]) : options[0];
    expect(selected, id).toBeDefined();
    await user.click(selected!);
    const next = screen.getByRole('button', { name: /다음|결과 보기/ });
    const last = next.textContent === '결과 보기';
    await user.click(next);
    if (last) break;
  }
  expect(await screen.findByRole('heading', { name: /진단 결과/ })).toBeInTheDocument();
  return visited;
}

describe('진단 흐름', () => {
  beforeEach(() => sessionStorage.clear());

  it('/check에서 모든 진단을 고를 수 있다', () => {
    renderAt('/check');
    const links = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
    for (const def of Object.values(checks)) {
      expect(links).toContain(`/check/${def.domain}`);
    }
    expect(screen.getByRole('link', { name: /비자 진단 열기/ })).toHaveAttribute('href', expect.stringContaining('visa.jungmyungoffice.com'));
  });

  it('조사 중이고 측정을 거부했다면 통지서 날짜와 측정 수치를 묻거나 저장하지 않는다', async () => {
    const visited = await finishDui({ 'dui-disposition': 'investigation', 'dui-refusal': 'yes' });
    const stored = JSON.parse(sessionStorage.getItem('check:dui')!).answers;
    for (const id of ['dui-elapsed', 'dui-procedure', 'dui-bac']) {
      expect(visited).not.toContain(id);
      expect(stored).not.toHaveProperty(id);
    }
    expect(stored['dui-refusal']).toBe('yes');
  });

  it('긴급 답변이 있으면 결과 상단에 전화 없이 카카오톡·이메일·110 안내가 나오고 priority=urgent로 상담 연결된다', async () => {
    await finishDui({ 'dui-disposition': 'revoke', 'dui-elapsed': 'over90' });
    const urgentHeading = screen.getByRole('heading', { name: /지금 바로 확인이 필요합니다/ });
    const urgentSection = urgentHeading.closest('section') as HTMLElement;
    expect(urgentSection.querySelector('a[href^="tel:"]')).toBeNull();
    const urgentEmailLink = urgentSection.querySelector('a[href^="mailto:"]') as HTMLAnchorElement | null;
    expect(urgentEmailLink).not.toBeNull();
    expect(screen.getAllByText(/110/).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: /이 진단 결과로 무료 첫 안내·상담 신청/ })).toHaveAttribute(
      'href',
      '/consult?topic=dui&priority=urgent',
    );
    const emailLink = screen.getByRole('link', { name: /이메일로 진단 결과 보내기/ });
    const href = emailLink.getAttribute('href') ?? '';
    expect(urgentEmailLink?.getAttribute('href')).toBe(href);
    expect(document.querySelector('.print-only')?.textContent).not.toContain('02-899-1849');
    expect(href).toMatch(/^mailto:jungmyungoffice@naver\.com\?/);
    expect(href).toContain('%0D%0A');
    expect(href.length).toBeLessThanOrEqual(1800);
    const decodedBody = decodeURIComponent(href.split('&body=')[1] ?? '');
    expect(decodedBody).toContain('· [먼저 확인할 일정]');
  });

  it('긴급 답변이 없으면 priority 없이 상담으로 연결되고, 체크리스트 복사·인쇄가 동작한다', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    renderAt('/check/land');
    await user.click(screen.getByRole('radio', { name: /다른 일이거나/ }));
    await user.click(screen.getByRole('button', { name: '다음' }));
    await user.click(screen.getByRole('radio', { name: '받은 기한은 없어요' }));
    await user.click(screen.getByRole('button', { name: '결과 보기' }));

    expect(await screen.findByRole('link', { name: /이 진단 결과로 무료 첫 안내·상담 신청/ })).toHaveAttribute(
      'href',
      '/consult?topic=land',
    );

    await user.click(screen.getByRole('button', { name: '진단 체크리스트 복사' }));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('정명 행정사사무소 3분 셀프 진단 결과');
    expect(writeText.mock.calls[0][0]).toContain('받은 기한은 없어요');
    expect(writeText.mock.calls[0][0]).not.toContain('02-899-1849');
    expect(writeText.mock.calls[0][0]).toContain('전화 문의는 별도로 받지 않으며');
    expect(await screen.findByRole('button', { name: '복사했습니다' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/클립보드에 복사했습니다/);

    await user.click(screen.getByRole('button', { name: '인쇄 · PDF 저장' }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    printSpy.mockRestore();
  });

  it('클립보드 복사가 막힌 환경이면 status 영역에 대체 안내를 표시한다', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });

    renderAt('/check/land');
    await user.click(screen.getByRole('radio', { name: /다른 일이거나/ }));
    await user.click(screen.getByRole('button', { name: '다음' }));
    await user.click(screen.getByRole('radio', { name: '받은 기한은 없어요' }));
    await user.click(screen.getByRole('button', { name: '결과 보기' }));

    await user.click(await screen.findByRole('button', { name: '진단 체크리스트 복사' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/자동 복사에 실패했습니다/);
  });

  it('다음 질문으로 이동한 뒤 새로 열어도 같은 탭에서 이어서 답한다', async () => {
    const user = userEvent.setup();
    const first = renderAt('/check/land');
    await user.click(screen.getByRole('radio', { name: /땅을 사거나/ }));
    await user.click(screen.getByRole('button', { name: '다음' }));
    expect(screen.getAllByRole<HTMLInputElement>('radio')[0].name).toBe('land-use');
    first.unmount();

    renderAt('/check/land');
    expect(screen.getAllByRole<HTMLInputElement>('radio')[0].name).toBe('land-use');
    await user.click(screen.getByRole('button', { name: '이전' }));
    expect(screen.getByRole('radio', { name: /땅을 사거나/ })).toBeChecked();
    await user.click(screen.getByRole('button', { name: '처음부터 다시 답하기' }));
    expect(screen.getByRole('radio', { name: /땅을 사거나/ })).not.toBeChecked();
    expect(sessionStorage.getItem('check:land')).toBeNull();
  });

  it('결과에서 질문을 바로 수정하고 새 분기 답만 결과에 사용한다', async () => {
    const user = userEvent.setup();
    renderAt('/check/land');
    await user.click(screen.getByRole('radio', { name: /다른 일이거나/ }));
    await user.click(screen.getByRole('button', { name: '다음' }));
    await user.click(screen.getByRole('radio', { name: '받은 기한은 없어요' }));
    await user.click(screen.getByRole('button', { name: '결과 보기' }));

    sessionStorage.setItem('consult:diagnosis', JSON.stringify({ domain: 'land' }));
    await user.click(await screen.findByRole('link', { name: /답변 수정.*먼저 준비하려는 일/ }));
    expect(screen.getByRole('radio', { name: /다른 일이거나/ })).toBeChecked();
    await waitFor(() => expect(screen.getByText(checks.land.questions[0].text)).toHaveFocus());
    await user.click(screen.getByRole('radio', { name: /내용증명을 보내려/ }));
    expect(sessionStorage.getItem('consult:diagnosis')).toBeNull();
    await user.click(screen.getByRole('button', { name: '남은 질문 답하기' }));
    const choices = screen.getAllByRole<HTMLInputElement>('radio');
    expect(choices[0].name).toBe('land-notice');
    await user.click(choices[0]);
    await user.click(screen.getByRole('button', { name: '결과 보기' }));

    expect(await screen.findByRole('heading', { name: /진단 결과/ })).toBeInTheDocument();
    expect(screen.getByText(/내 답변: 받은 기한은 없어요/)).toBeInTheDocument();
    expect(screen.queryByText(/내 답변: 다른 일이거나/)).toBeNull();
  });

  it('답변 없이 결과 주소로 직행하면 진단 시작을 안내한다', async () => {
    renderAt('/check/dui/result');
    expect(await screen.findByText(/진단을 먼저 진행해 주세요/)).toBeInTheDocument();
  });
});
