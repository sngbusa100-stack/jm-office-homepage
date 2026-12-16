import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRouter } from '../app/AppRouter';
import { exampleCases, handoffFlows, HANDOFF_BENEFIT, partners } from '../data/handoff';
import { profile } from '../data/profile';
import { services } from '../data/services';
import { getPageMeta } from '../lib/pageMeta';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRouter />
    </MemoryRouter>,
  );
}

describe('2026-12-16 2차 보완 — 같은 사무실에서 이어지는 흐름', () => {
  it('첫 화면 "이렇게 이어집니다"에 흐름 4개가 있고 각 흐름에 한 번만 설명·시간과 비용 문구가 있다', () => {
    renderAt('/');
    const section = within(screen.getByRole('region', { name: '이렇게 이어집니다' }));
    expect(section.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(handoffFlows.map((f) => f.title));
    expect(section.getAllByText(HANDOFF_BENEFIT)).toHaveLength(4);
    expect(section.getByRole('link', { name: '함께하는 분들 보기' })).toHaveAttribute('href', '/about#partners');
  });

  it('예시 3개는 "예시"로 표시하고 결과 보장·감경 수치를 쓰지 않는다', () => {
    renderAt('/');
    const section = screen.getByRole('region', { name: '진행 예시' });
    expect(within(section).getAllByText('예시')).toHaveLength(3);
    expect(section.textContent).toContain('실제 사건이 아닙니다');
    const text = exampleCases.map((c) => [c.title, c.situation, ...c.steps].join(' ')).join(' ');
    for (const risky of ['보장', '감경되', '%', '일로 줄', '개월', '인용되', '구제됩니다', '심리']) expect(text, risky).not.toContain(risky);
  });

  it('/about "함께하는 분들"은 이름·소속·맡는 일 한 줄만 싣고 빈 사진 틀이 없다(재점검 지시서 2)', () => {
    const { container } = renderAt('/about');
    const region = screen.getByRole('region', { name: '함께하는 분들' });
    const section = within(region);
    expect(section.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['이동호 변호사 · DHL 법률사무소', '김명선 사무장']);
    expect(container.querySelector('.partner-card__photo')).toBeNull();
    for (const card of region.querySelectorAll('.partner-card')) expect(card.querySelectorAll('p')).toHaveLength(1);
    expect(partners.map((p) => Object.keys(p).sort())).toEqual([
      ['affiliation', 'name', 'role', 'work'],
      ['name', 'role', 'work'],
    ]);
  });

  it('/about 마지막 문단은 주인님 문장 그대로다(재점검 지시서 2)', () => {
    const last = profile.greeting[profile.greeting.length - 1];
    expect(last).toBe('소송이나 등기가 필요해지면 그동안의 자료와 경과를 같은 사무실 변호사·사무장에게 그대로 넘겨 드립니다. 처음부터 다시 설명하실 필요가 없어 시간과 비용을 훨씬 줄일 수 있습니다.');
    expect(profile.greeting.join(' ').split('처음부터 다시 설명하실 필요가 없').length - 1).toBe(1);
  });

  it('/about 검색 설명은 새 핵심을 담고 60~110자다', () => {
    const { description } = getPageMeta('/about');
    expect(description).toContain('소송·등기까지 한 사무실에서 이어갑니다');
    expect(description).toContain('광명역(KTX) 5번 출구 앞');
    expect(description).not.toContain('변호사 사무실과 같은 공간');
    expect(description.length).toBeGreaterThanOrEqual(60);
    expect(description.length).toBeLessThanOrEqual(110);
  });

  it('업무 화면 8개의 담당 행정사 칸에 이어짐 문구가 있다', () => {
    const notes = Object.fromEntries(services.map((s) => [s.slug, s.handoffNote]));
    expect(notes.license).toContain('김명선 사무장');
    expect(notes['land-development']).toContain('김명선 사무장');
    expect(notes.documents).toContain('재결 뒤 소송');
    for (const slug of ['immigration', 'veterans', 'procurement']) {
      expect(notes[slug]).toBe('소송이 필요하면 같은 사무실 이동호 변호사에게 바로 이어서 상담받으실 수 있습니다.');
    }
    renderAt('/services/license');
    expect(within(screen.getByRole('region', { name: '담당 행정사' })).getByText(notes.license)).toBeInTheDocument();
  });
});
