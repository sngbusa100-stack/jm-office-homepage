import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AppRouter } from '../app/AppRouter';
import { getPageMeta, HOME_TITLE } from '../lib/pageMeta';
import { profile, SLOGAN } from '../data/profile';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRouter />
    </MemoryRouter>,
  );
}

function h2Ids(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('h2')).map((h) => h.id);
}

describe('홈 첫 화면 — 사무소와 대표 행정사 소개', () => {
  it('첫 제목은 명함·썸네일과 같은 슬로건이다', () => {
    renderAt('/');
    expect(SLOGAN).toBe('복잡한 행정절차를 정확하고 명쾌하게');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(SLOGAN);
  });

  it('첫 화면에 처분 대응 문구를 두지 않는다', () => {
    renderAt('/');
    expect(screen.getByRole('heading', { level: 1 }).textContent).not.toMatch(/영업정지|면허 취소/);
  });

  it('첫 화면 소개는 주인님이 직접 쓴 문장 그대로다', () => {
    const { container } = renderAt('/');
    const intro = container.querySelector('.hero__intro');
    expect(intro?.textContent).toBe('서류 한 장에도 의뢰인의 생업과 생활이 걸려 있다는 것을 명심하고, 맡겨 주신 일에 끝까지 최선을 다하겠습니다.');
  });

  it('첫 화면에 차별점 네 줄(대표 직접·진단 도구·소송·등기까지 한 사무실·KTX역 앞)이 있다(셋째 줄은 2026-12-16 지시서)', () => {
    renderAt('/');
    const list = screen.getByRole('list', { name: '정명 행정사사무소의 특징' });
    const items = within(list).getAllByRole('listitem').map((li) => li.querySelector('strong')?.textContent);
    expect(items).toEqual(['대표 행정사가 직접', '셀프 진단(4종) / 비자 진단(5개 언어)', '소송·등기까지 한 사무실', '광명역(KTX) 5번 출구 앞']);
  });

  it('첫 화면에 같은 말을 두 번 쓰지 않는다 — 맨 위 위치 글씨를 빼고 KTX역 안내는 차별점 한 줄만(2026-11-06 주인님 지시)', () => {
    const { container } = renderAt('/');
    const hero = container.querySelector('.hero') as HTMLElement;
    expect(hero.querySelector('.eyebrow')).toBeNull();
    // 2026-12-16 재점검 지시서 2: 금색 이어짐 꼬리말("광명역(KTX) 5번 출구 앞, 한 사무실에서 이어집니다")은 주인님 문장이라 특징 줄과 함께 둔다
    expect(hero.textContent?.match(/광명역\(KTX\) 5번 출구 앞/g)).toHaveLength(2);
    // '대표 행정사가 직접 — … 직접 맡습니다'처럼 한 줄에 같은 말을 두 번 쓰지 않는다
    // 제목 끝말은 괄호를 떼고 비교한다('비자 진단(5개 언어)' → '언어')
    for (const s of profile.strengths) {
      const lastWord = (s.title.split(' ').at(-1) ?? '').replace(/[()]/g, '');
      expect(s.detail.includes(lastWord), s.title).toBe(false);
    }
    // 첫 화면 주인님 문장("서류 한 장에도…")과 같은 뜻의 인사말 제목("서류보다 사람을 먼저")을 바로 아래 두지 않는다
    expect(container.textContent).not.toContain('서류보다 사람을 먼저');
  });

  it('첫 화면에는 3분 셀프 진단 금색 버튼 1개와 "바로 상담 신청" 글자 링크만 둔다(재점검 지시서 2)', () => {
    const { container } = renderAt('/');
    const hero = container.querySelector('.hero') as HTMLElement;
    const buttons = Array.from(hero.querySelectorAll('a.button'));
    expect(buttons.map((link) => link.textContent)).toEqual(['3분 셀프 진단 시작']);
    expect(buttons.map((link) => link.getAttribute('href'))).toEqual(['/check']);
    expect(buttons[0]).toHaveClass('button--gold');
    expect(within(hero).getByRole('link', { name: '바로 상담 신청' })).toHaveAttribute('href', '/consult');
    expect(hero.querySelector('.hero__sublink')).toHaveClass('text-link');
    expect(hero.querySelector('.hero__kinetic')).toBeNull();
    expect(hero.querySelector('.hero__intake')).toBeNull();
    // 상담 경로는 상단 헤더·우측 플로팅 독·모바일 하단 바에서 유지한다
    expect(screen.getByRole('link', { name: '상담 문의' })).toHaveAttribute('href', '/consult');
  });

  it('첫 화면 소개 아래 금색 이어짐 한 줄: 첫 쌍과 꼬리말을 보여 주고, 화면 낭독기에는 세 쌍을 모두 알린다', () => {
    const { container } = renderAt('/');
    const flow = container.querySelector('.hero__flow') as HTMLElement;
    expect(container.querySelector('.hero__intro')?.nextElementSibling).toBe(flow);
    expect(flow.querySelector('.hero__flow-pair')).toHaveTextContent('행정심판 → 행정소송');
    expect(flow.querySelector('.hero__flow-tail')).toHaveTextContent('광명역(KTX) 5번 출구 앞, 한 사무실에서 이어집니다');
    expect(flow.querySelector('.sr-only')).toHaveTextContent('행정심판 → 행정소송, 면허취소 → 형사 사건, 인허가 → 등기');
  });

  it('홈 본문 큰 버튼은 첫 화면 1개 + 맨 아래 상담 칸 2개(온라인 상담 신청·카카오톡)뿐이다(재점검 지시서 2)', () => {
    const { container } = renderAt('/');
    const main = container.querySelector('main') as HTMLElement;
    const buttons = Array.from(main.querySelectorAll('a.button'));
    expect(buttons.map((b) => b.textContent)).toEqual(['3분 셀프 진단 시작', '온라인 상담 신청', '카카오톡으로 문의']);
    const cta = main.querySelector('.consult-cta') as HTMLElement;
    expect(within(cta).getByRole('link', { name: '온라인 상담 신청' })).toHaveClass('button--gold');
    expect(within(cta).getByRole('link', { name: '카카오톡으로 문의' })).toHaveClass('button--ghost');
    // 아래쪽 안내는 글자 링크(→)로 바뀐다
    for (const name of ['행정사가 필요한 이유 보기', '의뢰 절차와 보수 보기', '비자 진단 열기']) {
      expect(screen.getByRole('link', { name })).toHaveClass('text-link');
    }
    expect(screen.getAllByRole('link', { name: /질문 시작$/ }).every((a) => a.classList.contains('text-link'))).toBe(true);
  });

  it('하단에는 관리자 링크를 두지 않는다(/admin 화면은 그대로, 재점검 지시서 2)', () => {
    renderAt('/');
    expect(within(screen.getByRole('contentinfo')).queryByRole('link', { name: /관리자/ })).toBeNull();
    expect(document.querySelector('a[href="/admin"]')).toBeNull();
  });

  it('첫 화면의 3분 셀프 진단 시작 버튼은 현재 앱 안에서 진단 경로로 이동한다', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<AppRouter />} />
          <Route path="/check" element={<h1>진단 경로 도착</h1>} />
        </Routes>
      </MemoryRouter>,
    );
    const hero = within(container.querySelector('.hero') as HTMLElement);
    await user.click(hero.getByRole('link', { name: '3분 셀프 진단 시작' }));
    expect(screen.getByRole('heading', { name: '진단 경로 도착' })).toBeInTheDocument();
  });

  it('하단 4대 특징 항목 버튼과 전환 버튼으로 활성 특징을 바꾸고, 호버·포커스 일시정지가 독립적으로 유지된다', async () => {
    const user = userEvent.setup();
    const { container } = renderAt('/');
    const strip = container.querySelector('.hero__strip') as HTMLElement;
    const track = container.querySelector('.hero__strengths') as HTMLElement;
    const list = screen.getByRole('list', { name: '정명 행정사사무소의 특징' });
    const itemButtons = within(list).getAllByRole('button');
    const group = screen.getByRole('group', { name: '사무소 특징 전환' });
    const dots = within(group).getAllByRole('button');

    expect(itemButtons).toHaveLength(4);
    expect(dots).toHaveLength(4);
    expect(itemButtons[0]).toHaveAttribute('aria-pressed', 'true');
    expect(dots[0]).toHaveAttribute('aria-pressed', 'true');

    // 항목 버튼 클릭으로 전환 및 CSS 변수 동기화
    await user.click(itemButtons[1]);
    expect(itemButtons[1]).toHaveAttribute('aria-pressed', 'true');
    expect(dots[1]).toHaveAttribute('aria-pressed', 'true');
    expect(track.getAttribute('style')).toContain('--active-strength: 1');

    // 포커스가 남아 있는 상태에서 마우스가 떠나도 일시정지(.is-paused) 유지
    await user.hover(strip);
    expect(strip).toHaveClass('is-paused');
    await user.unhover(strip);
    expect(strip).toHaveClass('is-paused');

    // 전환 버튼 클릭으로 3번 이동
    await user.click(dots[2]);
    expect(dots[2]).toHaveAttribute('aria-pressed', 'true');
    expect(itemButtons[2]).toHaveAttribute('aria-pressed', 'true');
    expect(track.getAttribute('style')).toContain('--active-strength: 2');
  });

  it('모바일용 대표 한 줄(hero__rep)이 첫 제목 위에 있고, 사진 alt는 비어 있다', () => {
    const { container } = renderAt('/');
    const rep = container.querySelector('.hero__rep') as HTMLElement;
    expect(rep).not.toBeNull();
    expect(rep).toHaveTextContent('대표 행정사 정재훈');
    expect(rep.textContent).not.toContain('JUNG JAE HOON');
    const img = rep.querySelector('img') as HTMLImageElement;
    expect(img).toHaveAttribute('src', profile.photo!.src);
    expect(img).toHaveAttribute('alt', '');
    expect(img).toHaveAttribute('width', '56');
    expect(img).toHaveAttribute('height', '70');
    expect(img).toHaveAttribute('decoding', 'async');
    const h1 = container.querySelector('.hero h1') as HTMLElement;
    expect(rep.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('대표 카드는 사진과 직함·이름 한 줄만 둔다', () => {
    renderAt('/');
    const card = screen.getByRole('complementary', { name: '대표 행정사 소개' });
    expect(within(card).getByRole('img', { name: '대표 행정사 정재훈' })).toHaveAttribute('src', '/images/hero-jung-jaehoon.jpg');
    expect(card.querySelector('.profile-card__id')).toHaveTextContent('대표 행정사정재훈JUNG JAE HOON');
    expect(within(card).queryByText('학력')).toBeNull();
    expect(within(card).queryAllByRole('link')).toHaveLength(0);
  });

  it('대표 사진 파일이 public/images에 있다', () => {
    expect(profile.photo?.src).toBe('/images/profile-jung-jaehoon.jpg');
    expect(existsSync(join(__dirname, '../../public/images/profile-jung-jaehoon.jpg'))).toBe(true);
    expect(profile.cardPhoto?.src).toBe('/images/hero-jung-jaehoon.jpg');
    expect(existsSync(join(__dirname, '../../public/images/hero-jung-jaehoon.jpg'))).toBe(true);
  });

  it('학력·경력·업무제휴 약력은 싣지 않는다(2026-11-06 주인님: "별로 자랑할 게 못 돼... 그냥 빼")', () => {
    expect(Object.keys(profile)).not.toEqual(expect.arrayContaining(['education']));
    expect(Object.keys(profile)).not.toEqual(expect.arrayContaining(['career']));
    for (const path of ['/', '/about']) {
      const { container, unmount } = renderAt(path);
      const main = container.querySelector('main') as HTMLElement;
      for (const text of ['중앙대학교', '법률사무소 고문', '법률 업무제휴', '학력', '경력']) expect(main.textContent, `${path} ${text}`).not.toContain(text);
      expect(main.querySelector('[aria-label="약력"]')).toBeNull();
      unmount();
    }
  });

  it('홈 순서는 첫 화면 → 대표 인사말 → 업무 분야 → 셀프 진단이다(2026-11-06 주인님 지시)', () => {
    const { container } = renderAt('/');
    const ids = h2Ids(container);
    const greeting = ids.indexOf('greeting-heading');
    const services = ids.indexOf('services-heading');
    const check = ids.indexOf('check-heading');
    expect(greeting).toBeGreaterThanOrEqual(0);
    expect(greeting).toBeLessThan(services);
    expect(services).toBeLessThan(check);
  });

  it('대표 인사말 요약은 최선의 다짐과 같은 사무실 변호사 상담을 담고, 전문은 /about으로 간다', () => {
    renderAt('/');
    // 인사말 제목은 인사 한 줄이다(따로 있던 인사 문단과 합침, 2026-11-06)
    expect(profile.greetingTitle).toBe('안녕하세요, 대표 행정사 정재훈입니다.');
    const section = screen.getByRole('region', { name: profile.greetingTitle });
    expect(within(section).getAllByText('안녕하세요, 대표 행정사 정재훈입니다.')).toHaveLength(1);
    // 2026-12-14 주인님 승인: 법령·기한 직접 검토와 명확한 구분 + 최선의 다짐으로 보완
    expect(section.textContent).toContain('대표 행정사가 관련 법령과 기한부터 직접 검토해, 직접 하셔도 되는 일과 맡기시는 게 나은 일을 명확히 구분해 드립니다. 의뢰인께 가장 좋은 결과가 나오는 것을 목표로 항상 최선을 다하겠습니다');
    // 2026-12-16 지시서: 변호사·등기 연결 문장으로 바꾸고 'DHL 법률사무소'를 함께 쓴다
    expect(section.textContent).toContain('같은 사무실 이동호 변호사(DHL 법률사무소)에게 바로 이어서 상담받으실 수 있습니다');
    expect(section.textContent).not.toContain('변호사 사무실과 같은 공간에 행정사사무소를 열었습니다');
    expect(within(section).getByRole('link', { name: /인사말 전문 보기/ })).toHaveAttribute('href', '/about');
    const promises = within(section).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(promises).toEqual(['정확하게', '명쾌하게']);
  });

  it('방어적인 부정형 문구를 쓰지 않는다(2026-11-06 주인님: "장담할 수는 없습니다·아는 척하지 않고·솔직히 말씀드리고" 싫다)', () => {
    const texts = [
      profile.intro, ...profile.greeting, ...profile.greetingSummary,
      ...profile.promises.map((p) => p.detail), ...profile.strengths.map((s) => `${s.title} ${s.detail}`),
    ].join('\n');
    for (const phrase of ['장담', '아는 척', '솔직히']) expect(texts, phrase).not.toContain(phrase);
  });

  it('변호사 협업 문구는 변호사법 위험 표현을 쓰지 않는다(docs/2026-11-02-home-intro-copy-plan.md 4절)', () => {
    const texts = [
      ...profile.greeting, ...profile.greetingSummary,
      ...profile.promises.map((p) => p.detail), ...profile.strengths.map((s) => `${s.title} ${s.detail}`),
    ].join('\n');
    // '법률 상담을 제공' 같은 표시는 사이트 전체 금지어 검사(scripts/forbidden-phrases.mjs)가 본다.
    for (const risky of ['즉각', '만들었습니다', '원스톱', '소송까지 책임', '함께 수임', '보장']) {
      expect(texts, risky).not.toContain(risky);
    }
    // 상담하는 사람이 변호사라는 것이 문장에 드러나야 한다
    expect(texts).toContain('변호사(DHL 법률사무소)에게 바로 이어서 상담받으실 수 있');
    // 소개 대가 문장은 싣지 않는다(2026-11-06 주인님: "이게 있어서 오히려 이상한 거 같다" — 법에 게시 의무는 없다).
    // 상담·사건 의뢰는 변호사와 직접 한다는 설명은 /about 전문에 남긴다.
    expect(texts).not.toContain('소개 대가');
    expect(profile.greeting.join('\n')).toContain('변호사 상담과 사건 의뢰는 변호사와 직접 하십니다');
  });

  it('업무 분야는 지시서 순서(행정심판 먼저)이고, 머리말 아래에는 기한 안내 줄을 두지 않는다', () => {
    const { container } = renderAt('/');
    const section = screen.getByRole('region', { name: '이런 일을 도와드립니다' });
    const areas = within(section).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    // 2026-12-16 지시서: 행정심판·권리구제를 맨 앞으로(셀프 진단 카드 순서는 그대로)
    expect(areas).toEqual(['행정심판 · 권리구제', '인허가 · 등록 · 변경', '토지개발 · 보상', '출입국 · 비자', '공공조달 · 기업인증']);
    // 2026-11-06 주인님: 다섯 분야 중 행정심판에만 해당하고, 기한은 '맡기기 전에'·셀프 진단·상세 페이지 '법정 기한'에서 안내한다.
    expect(section.textContent).not.toContain('통지서를 받으셨다면');
    expect(container.textContent).not.toContain('초기 대응이 중요합니다');

    const remedy = within(section).getByRole('heading', { name: '행정심판 · 권리구제' }).closest('article') as HTMLElement;
    expect(within(remedy).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '/services/suspension', '/services/dui', '/services/veterans',
    ]);
  });

  it('셀프 진단은 행정심판·권리구제가 먼저이고(2026-12-16 2차 보완) 비자 진단 사이트 카드가 함께 있다', () => {
    renderAt('/');
    const section = screen.getByRole('region', { name: '3분 셀프 진단' });
    const titles = within(section).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(titles).toEqual([
      '행정심판 · 권리구제', '인허가 · 등록 · 변경', '토지개발 · 보상', '출입국 · 비자', '공공조달 · 기업인증',
    ]);
    const visa = within(section).getByRole('link', { name: /비자 진단 열기/ });
    expect(visa.getAttribute('href')).toMatch(/^https:\/\/visa\.jungmyungoffice\.com\/?\?lang=ko&utm_content=jm_main/);
    expect(section.querySelectorAll('a[href^="/check/"]')).toHaveLength(7);
  });

  it('셀프 진단 섹션에 일반 정보·브라우저 저장 안내가 한 번만 있다', () => {
    renderAt('/');
    const section = screen.getByRole('region', { name: '3분 셀프 진단' });
    expect(within(section).getByText(/처분·인용 여부에 대한 판단이 아닌 일반 정보/)).toBeInTheDocument();
    expect(within(section).getByText(/브라우저에만 저장되며, 상담 신청 때 직접 선택하신 경우에만 함께 전송됩니다/)).toBeInTheDocument();
    expect(section.textContent).not.toContain('결과는 일반 정보이며');
  });

  it('진행 절차는 비용 안내를 포함한 4단계다', () => {
    renderAt('/');
    const section = screen.getByRole('region', { name: '진행 절차' });
    const steps = within(section).getByRole('list');
    expect(within(steps).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      '이야기 듣기', '방법과 비용 안내', '서류 준비·작성', '제출과 결과 확인',
    ]);
  });

  it('의뢰 절차와 보수 화면으로 가는 입구는 진행 절차 아래 안내 상자이고, 푸터에는 없다', () => {
    renderAt('/');
    const section = screen.getByRole('region', { name: '진행 절차' });
    expect(within(section).getByRole('heading', { level: 3, name: '의뢰 절차와 보수 안내' })).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: '의뢰 절차와 보수 보기' })).toHaveAttribute('href', '/process');
    expect(within(screen.getByRole('contentinfo')).queryByRole('link', { name: /의뢰 절차/ })).toBeNull();
  });

  it('업무 상세 화면 진행 절차 아래에도 같은 안내 상자가 있다', () => {
    renderAt('/services/dui');
    const section = screen.getByRole('region', { name: '진행 절차' });
    expect(within(section).getByRole('link', { name: '의뢰 절차와 보수 보기' })).toHaveAttribute('href', '/process');
  });
});

describe('진단 선택 화면 — 통지서 준비 안내', () => {
  it('홈에서 옮겨 온 통지서 준비 안내가 있다', () => {
    renderAt('/check');
    expect(screen.getByText(/받은 통지가 있다면 받은 날짜를 확인/)).toBeInTheDocument();
  });

  it('진단 선택 화면도 행정심판·권리구제가 먼저이고 비자 진단 카드가 있다', () => {
    renderAt('/check');
    const main = within(screen.getByRole('main'));
    const titles = main.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(titles.indexOf('행정심판 · 권리구제')).toBeLessThan(titles.indexOf('인허가 · 등록 · 변경'));
    expect(titles).toContain('출입국 · 비자');
  });
});

describe('홈 문서 제목 — 슬로건 + 지역', () => {
  it('홈 제목은 상호·광명KTX역·명함 슬로건을 담는다', () => {
    expect(getPageMeta('/').title).toBe(HOME_TITLE);
    expect(HOME_TITLE).toContain('정명 행정사사무소');
    expect(HOME_TITLE).toContain('광명');
    expect(HOME_TITLE).toContain(SLOGAN);
    expect(getPageMeta('/').description).toContain('광명');
  });

  it('원본 HTML(셸)의 제목도 같다', () => {
    const html = readFileSync(join(__dirname, '../../index.html'), 'utf8');
    expect(html).toContain(`<title>${HOME_TITLE}</title>`);
    expect(html).toContain(`<meta property="og:title" content="${HOME_TITLE}" />`);
    expect(html).not.toContain('정확함으로 길을 밝히다');
  });
});
