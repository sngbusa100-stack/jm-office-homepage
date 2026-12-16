import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRouter } from '../app/AppRouter';
import { office } from '../data/office';
import { getPageMeta } from '../lib/pageMeta';
import { mapEmbedUrl, mapLinks } from '../lib/officeContact';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRouter />
    </MemoryRouter>,
  );
}

describe('오시는 길', () => {
  beforeEach(() => sessionStorage.clear());

  it.each(['/process', '/missing-page'])('%s 본문에서 두 접수 경로를 제공한다', (path) => {
    renderAt(path);
    const main = within(screen.getByRole('main'));
    expect(main.getByRole('link', { name: '온라인 상담 신청' })).toHaveAttribute('href', '/consult');
    expect(main.getByRole('link', { name: '카카오톡으로 문의' })).toHaveAttribute('href', office.kakaoChannelUrl);
    if (path === '/process') {
      expect(main.getByText(/온라인 상담 신청서, 카카오톡 채널, 이메일로 상황을 알려 주세요/)).toBeInTheDocument();
      expect(main.getByText(/전화 문의는 별도로 받지 않으며/)).toBeInTheDocument();
    }
  });

  it('상단 주요 메뉴에서 오시는 길 페이지로 갈 수 있다', () => {
    renderAt('/');
    const nav = within(screen.getByRole('navigation', { name: '주요 메뉴' }));
    expect(nav.getByRole('link', { name: '오시는 길' })).toHaveAttribute('href', '/location');
  });

  it('주소·교통 안내·지도 바로가기·연락처를 보여준다', () => {
    renderAt('/location');
    const main = within(screen.getByRole('main'));
    expect(main.getByRole('heading', { level: 1, name: '오시는 길' })).toBeInTheDocument();
    expect(main.getByText('경기도 광명시 새빛공원로 67 광명역자이타워 B동 13층 1305호')).toBeInTheDocument();
    expect(main.getByText('광명역(KTX) 5번 출구 앞')).toBeInTheDocument();
    const maps = mapLinks(office)!;
    for (const [name, href] of [['네이버 지도', maps.naver], ['카카오맵', maps.kakao], ['구글 지도', maps.google]]) {
      const link = main.getByRole('link', { name });
      expect(link).toHaveAttribute('href', href);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
    // 지도는 페이지 안에 바로 보인다(2026-11-17 주인님 지시). CSP frame-src와 짝이다.
    expect(main.getByTitle('정명 행정사사무소 위치 지도')).toHaveAttribute('src', mapEmbedUrl(office.mapQuery!));
    expect(main.getByRole('link', { name: '온라인 상담 신청' })).toHaveAttribute('href', '/consult');
    expect(main.getByRole('link', { name: '카카오톡으로 문의' })).toHaveAttribute('href', 'https://pf.kakao.com/_KxhlvX/chat');
    expect(main.queryByRole('link', { name: '02-899-1849' })).toBeNull();
    expect(main.getByText(/02-897-6254/)).toBeInTheDocument();
    expect(main.getByRole('link', { name: 'jungmyungoffice@naver.com' })).toHaveAttribute('href', 'mailto:jungmyungoffice@naver.com');
    expect(main.getByText(/전화 문의는 별도로 받지 않으며/)).toBeInTheDocument();
  });

  it('상담 시간과 주차 안내를 보여준다(2026-11-02 주인님 지정 값)', () => {
    renderAt('/location');
    const section = within(screen.getByRole('region', { name: '상담 시간·주차' }));
    expect(section.getByText('월~금 10:00~17:00')).toBeInTheDocument();
    expect(section.getByText('1시간 30분 무료')).toBeInTheDocument();
  });

  it('검색 노출용 고유 제목과 설명을 갖는다', () => {
    const meta = getPageMeta('/location');
    expect(meta.title).toBe('오시는 길: 광명역(KTX) 5번 출구 앞 광명역자이타워 | 정명 행정사사무소');
    expect(meta.description).toContain('광명역(KTX) 5번 출구 앞');
    expect(meta.canonical).toBe('https://jungmyungoffice.com/location');
    expect(meta.robots).toBe('index, follow');
  });
});
