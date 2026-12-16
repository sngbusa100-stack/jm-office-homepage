import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRouter } from '../app/AppRouter';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRouter />
    </MemoryRouter>,
  );
}

describe('라우팅', () => {
  it('홈에서 업무 분야가 셀프 진단보다 먼저 나온다', () => {
    const { container } = renderAt('/');
    const headings = Array.from(container.querySelectorAll('h2')).map((h) => h.id);
    const services = headings.indexOf('services-heading');
    const check = headings.indexOf('check-heading');
    expect(services).toBeGreaterThanOrEqual(0);
    expect(check).toBeGreaterThanOrEqual(0);
    expect(services).toBeLessThan(check);
  });

  it('홈의 첫 화면 주 버튼은 셀프 진단으로, 업무 분야 섹션 링크는 /services로 간다', () => {
    renderAt('/');
    expect(screen.getByRole('link', { name: /3분 셀프 진단 시작/ })).toHaveAttribute('href', '/check');
    expect(screen.getByRole('link', { name: /전체 업무 보기/ })).toHaveAttribute('href', '/services');
  });

  it('홈에는 진단 진입과 행정사 필요성 안내가 있다', () => {
    renderAt('/');
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.getAllByText(/셀프 진단/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/행정사가 필요한 이유/).length).toBeGreaterThan(0);
  });

  it('인허가 진단 경로가 열린다', () => {
    renderAt('/check/permit');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('인허가 신청·변경 사전 점검');
  });

  it('없는 주소는 404와 복구 경로를 보여준다', () => {
    renderAt('/no-such-page');
    expect(screen.getByText(/페이지를 찾을 수 없습니다/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /홈으로/ })).toHaveAttribute('href', '/');
  });

  it('객체 프로토타입 이름을 진단 도메인으로 오인하지 않는다', () => {
    renderAt('/check/toString');
    expect(screen.getByText(/페이지를 찾을 수 없습니다/)).toBeInTheDocument();
  });
});
