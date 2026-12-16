import { office } from './office';

/** 명함·블로그 썸네일과 같은 슬로건. 정·명 두 글자를 강조해 상호와 잇는다. */
export const SLOGAN = '복잡한 행정절차를 정확하고 명쾌하게';

export interface ProfilePromise {
  mark?: string;   // 금색으로 강조할 첫 글자(정·명)
  rest: string;
  detail: string;
}

export interface ProfileStrength {
  title: string;
  detail: string;
}

export interface ProfilePhoto {
  src: string;
  alt: string;
  width: number;
  height: number;
}

export interface Profile {
  name: string | null;
  role: string;
  nameEn: string;
  photo: ProfilePhoto | null;
  cardPhoto: ProfilePhoto | null;
  intro: string;
  strengths: ProfileStrength[];
  greetingTitle: string;
  greetingSummary: string[];
  greeting: string[];
  promises: ProfilePromise[];
}

/**
 * 대표 행정사 소개. 사진·문구는 주인님이 확인한 사실만 넣고 지어내지 않는다.
 * - photo: 2026-11-02 주인님이 준 증명사진. 작은 썸네일(모바일 홈·업무 상세)에 쓴다
 * - cardPhoto: 큰 대표 카드(홈 첫 화면·/about) 사진. 2026-11-22 주인님이 준 행사 사진에서 간판을 가리키는 모습을 4:5로 자름.
 *   null이면 photo를, 둘 다 null이면 엠블럼을 쓴다
 * - 학력·경력·법률 업무제휴 약력은 싣지 않는다(2026-11-06 주인님: "별로 자랑할 게 못 돼... 그냥 빼"). 이동호 변호사는 인사말 본문에만 나온다
 * - 변호사 협업 문구는 변호사법 제34조④(고용·운영)·제112조 제3호(법률 상담 표시)를 피해
 *   "같은 공간에 행정사사무소를 열었다", "변호사에게 상담받는다"로 쓴다(docs/2026-11-02-home-intro-copy-plan.md 4절).
 *   소개 대가는 없다(2026-11-02 주인님 확인, 제34조①은 대가 있는 소개만 금지). 다만 "소개 대가는 받지 않습니다" 문장은
 *   게시 의무가 없고 오히려 이상하게 읽혀 2026-11-06 주인님 판단으로 뺐다. 상담·사건 의뢰는 변호사와 직접 한다는 설명만 /about에 둔다.
 */
export const profile: Profile = {
  name: office.representative ?? null,
  role: '대표 행정사',
  nameEn: 'JUNG JAE HOON',
  photo: { src: '/images/profile-jung-jaehoon.jpg', alt: '대표 행정사 정재훈', width: 352, height: 470 },
  cardPhoto: { src: '/images/hero-jung-jaehoon.jpg', alt: '대표 행정사 정재훈', width: 864, height: 1152 },
  // 첫 화면 소개 — 주인님이 직접 쓴 문장(2026-11-02). 다듬지 않는다.
  intro: '서류 한 장에도 의뢰인의 생업과 생활이 걸려 있다는 것을 명심하고, 맡겨 주신 일에 끝까지 최선을 다하겠습니다.',
  // '대표 행정사가 직접'은 2026-11-02 주인님 확인("내가 직접이라고 해야 좋을듯")
  strengths: [
    { title: '대표 행정사가 직접', detail: '상담부터 서류 작성까지 맡습니다' },
    // 셀프 진단 줄을 KTX역 줄 위로, 개수는 괄호·두 도구는 '/'로 나눔(2026-11-06 주인님 지시)
    // 변호사 줄은 셀프 진단 줄 아래로 내림(2026-11-17 주인님 지시)
    { title: '셀프 진단(4종) / 비자 진단(5개 언어)', detail: '상담 전에 확인할 것부터 정리' },
    { title: '변호사 사무실과 같은 공간', detail: '법률 문제는 변호사에게 바로 상담' },
    { title: '광명KTX역 5번출구 앞', detail: '서울·지방에서도 KTX로 바로' },
  ],
  // 예전 제목 '서류보다 사람을 먼저 보겠습니다'는 바로 위 첫 화면 주인님 문장("서류 한 장에도…")과 같은 뜻이라
  // 인사 한 줄을 제목으로 올렸다(2026-11-06). 홈·/about이 같은 제목을 쓴다.
  greetingTitle: office.representative ? `안녕하세요, 대표 행정사 ${office.representative}입니다.` : '대표 인사말',
  // 홈 요약판. 전문은 /about. 방어적인 부정형('장담할 수는 없습니다')은 쓰지 않는다(2026-11-06).
  // 2026-12-14 주인님 승인: 자신감을 낮출 수 있는 "모든 부분을 다 알기는 어렵지만"을 빼고,
  // 대표 행정사의 법령·기한 직접 검토 및 명확한 구분 + 최선의 다짐으로 보완.
  greetingSummary: [
    '대표 행정사가 관련 법령과 기한부터 직접 검토해, 직접 하셔도 되는 일과 맡기시는 게 나은 일을 명확히 구분해 드립니다. 의뢰인께 가장 좋은 결과가 나오는 것을 목표로 항상 최선을 다하겠습니다.',
    '법률 판단이나 소송이 필요한 일이 생기면, 같은 사무실의 이동호 변호사에게 바로 상담받으실 수 있습니다.',
  ],
  greeting: [
    '행정 일로 사무소를 찾는 분들은 대개 마음이 급합니다. 영업정지 통지서를 받고 가게를 어떻게 해야 하나 밤잠을 설치는 사장님, 몇 번을 고쳐 내도 허가가 나지 않아 애가 타는 분, 체류 기간이 얼마 남지 않아 가족과 떨어질까 걱정하는 분.',
    '저는 먼저 이야기를 끝까지 듣겠습니다. 지금 할 수 있는 일과 해야 할 일을 쉬운 말로 말씀드리고, 상담부터 서류 작성까지 제가 직접 맡겠습니다.',
    '관련 법령과 기한부터 직접 검토해, 직접 하셔도 되는 일과 맡기시는 게 나은 일을 명확히 구분해 드립니다. 의뢰인께 가장 좋은 결과가 나오는 것을 목표로 맡겨 주신 날부터 일이 끝나는 날까지 항상 최선을 다하겠습니다.',
    '법률 판단이나 소송이 필요한 일이 생기면, 같은 사무실의 이동호 변호사에게 바로 상담받으실 수 있습니다. 변호사 상담과 사건 의뢰는 변호사와 직접 하십니다.',
  ],
  promises: [
    {
      mark: '정',
      rest: '확하게',
      // 2026-11-17 주인님이 고른 안(1안)
      detail: '관련 법령과 기한을 하나하나 살펴 정확하게 준비하고, 필요한 서류도 빠짐없이 챙기겠습니다.',
    },
    {
      mark: '명',
      rest: '쾌하게',
      // 2026-11-17 주인님 문장. 다듬지 않는다.
      detail: '가용한 방법을 찾아 명쾌하게 설명하고, 무슨 일을 하고 비용이 얼마인지 먼저 알려 드립니다.',
    },
  ],
};
