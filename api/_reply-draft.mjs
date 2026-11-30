// 분야별 첫 회신 초안 — 접수 때 받은 답을 채워 쓰고, 이미 받은 답은 다시 묻지 않는다(GP-05).
// 설계: docs/2026-10-19-reply-draft-routing-plan.md. 홈페이지 /admin과 로컬 대기함(연동기 GET)이 같은 초안을 쓴다.
// 원칙: 결과를 예단·약속하지 않는다. 기한 날짜를 계산하지 않는다. 자동 발송하지 않는다(초안 → 행정사 검토 → 발송).
// 국적·출입국 위반 이력은 첫 회신에서 묻지도 되짚지도 않는다(두 번째 회신으로 미룸).
// 화면 번들에도 들어가므로 서버 전용 모듈(_validate 등)을 가져오지 않는다.

import LABELS from './_reply-labels.mjs';
import { consultationContext, reuseFollowThrough, reuseQuestions } from './_consult-context.mjs';
import { isUrgent, urgentReasons } from './_urgency.mjs';

/**
 * 상담 분야 → 처리 경로. case는 로컬 행정심판 사건 유형으로 전환할 수 있는 분야, reply는 회신으로 처리하는 분야.
 * 키는 api/_validate.mjs TOPICS와 같아야 한다(테스트). 연동 계약 api/_inquiry-contract.json에도 실린다.
 */
export const TOPIC_ROUTES = {
  '음주운전 면허 구제': { route: 'case', caseType: 'driver_license' },
  '영업정지 · 행정심판': { route: 'case', caseType: 'business_suspension' },
  '인허가': { route: 'reply' },
  '출입국 · 비자': { route: 'reply' },
  '국가보훈': { route: 'reply' },
  '토지보상 · 내용증명 · 계약서': { route: 'reply' },
};

/**
 * 셀프 진단 분야 → 처리 경로. 진단을 마치고 들어온 접수는 상담 분야보다 이 경로를 먼저 본다.
 * caseType이 없으면 사건으로 진행할 때 행정사가 받은 통지를 보고 로컬 사건 유형을 고른다
 * (일반 행정구제 진단은 거절·취소·환수 등 처분이 사건마다 달라 하나로 정할 수 없다, 2026-11-27 주인님 결정).
 * 연동 계약 api/_inquiry-contract.json diagnosisRoutes에 실린다.
 */
export const DIAGNOSIS_ROUTES = {
  appeal: { route: 'case' },
};

const UNANSWERED = ['unknown', 'unsure', ''];
const DATED_VISA_STAGES = ['supplement', 'denied', 'departure-notice'];
/** 접수 화면의 '누구의 일' 선택지는 고객 1인칭이라 회신에서는 사무소 표현으로 바꾼다. */
const REQUESTER_WORDING = {
  self: '본인',
  'family-sponsor': '가족 초청·동거',
  company: '회사의 외국인 직원 채용·관리',
  other: '그 밖의 분(지인 등)',
};

/** 통지를 받은 뒤 지난 기간(음주운전·영업정지·보훈 진단이 같은 보기를 쓴다). */
const ELAPSED_WORDING = {
  none: '아직 받지 않음',
  within30: '받은 지 30일 이내',
  d31to60: '받은 지 31~60일',
  d61to90: '받은 지 61~90일',
  d31to90: '받은 지 31~90일',
  over90: '받은 지 90일 넘음',
};

/*
 * 질문 항목
 * - ask: 묻는 문장
 * - from: [진단 문항 id, 되짚기 라벨, (선택) 값별 표현] 목록. 답한 문항은 되짚고, 모두 답했으면 질문을 뺀다.
 *   '모름'이면 다시 묻는다. 진단 보기는 고객 말투("~했어요")라 되짚을 때는 값별 표현(사무소 말투)을 쓴다.
 *   보기가 이미 명사형이면 표현을 생략한다(테스트가 고객 말투가 남았는지 확인한다).
 * - recapOnly: 질문과 상관없이 답이 있으면 되짚는다(정확한 날짜처럼 다시 물어야 하는 항목에 쓴다).
 * - deadline: 기한 질문. 긴급 건이면 맨 앞에 둔다.
 * - when(answers): 이 조건일 때만 묻는다.
 */
export const REPLY_TEMPLATES = [
  {
    topic: '음주운전 면허 구제',
    domain: 'dui',
    intro: '음주운전 행정처분(면허 취소·정지) 관련으로 문의 주셨습니다.',
    items: [
      {
        ask: "처분 통지서를 받으신 정확한 날짜(아직 받지 않으셨다면 '아직'이라고 적어 주십시오)",
        deadline: true,
        contextKey: 'noticeDate',
        recapOnly: [['dui-elapsed', '결정 통지서 수령', ELAPSED_WORDING]],
      },
      {
        // 결과 통보일부터 90일 특례 — 결과 전에 행정심판을 먼저 청구했으면 대상이 아니다(도로교통법 제94조 제3항).
        ask: '이의신청 결과를 통보받으신 정확한 날짜와, 결과를 받기 전에 행정심판을 이미 청구하셨는지',
        deadline: true,
        when: (a) => a['dui-procedure'] === 'objection-result',
      },
      {
        ask: '받으신 처분이 면허 정지인지 취소인지',
        from: [['dui-disposition', '받은 안내', {
          suspend: '면허정지 결정 통지를 받음',
          revoke: '면허취소 결정 통지를 받음',
          'prior-notice': '처분 전 의견제출 안내를 받음',
          investigation: '조사 중이며 면허 처분 안내는 아직 없음',
        }]],
      },
      { ask: '측정된 혈중알코올농도 수치(채혈 측정 여부 포함)', from: [['dui-bac', '혈중알코올농도 구간']] },
      { ask: '단속 일시와 장소' },
      {
        ask: '최근 5년 안의 음주운전 이력',
        from: [['dui-history', '최근 5년 음주운전 이력', { none: '없음', once: '1회', multi: '2회 이상' }]],
      },
      {
        ask: '운전이 생계에 필요한 사정(직업, 업무상 운전 필요성)',
        from: [['dui-livelihood', '운전의 생계 필요성', {
          job: '운전이 직업(화물·버스·택시 등)',
          work: '직업은 아니지만 업무에 꼭 필요',
          commute: '주로 출퇴근·일상생활에 사용',
          no: '평소 꼭 필요하지는 않음',
          other: '그 밖의 용도',
        }]],
      },
      {
        ask: '이의신청·행정심판을 이미 진행하고 계신지',
        from: [['dui-procedure', '이의신청·행정심판 진행 여부', {
          no: '아직 진행하지 않음',
          objection: '경찰에 이의신청, 결과 대기 중',
          'objection-result': '이의신청 결과를 받음',
          appeal: '행정심판 청구, 결과 대기 중',
          'appeal-done': '행정심판 결과를 받음',
        }]],
      },
    ],
  },
  {
    topic: '영업정지 · 행정심판',
    domain: 'suspension',
    intro:
      '영업정지 등 행정처분 관련으로 문의 주셨습니다. 받은 문서와 날짜를 먼저 확인하겠습니다.',
    items: [
      {
        ask: '처분 통지서(또는 사전통지서)를 받으신 날짜',
        deadline: true,
        contextKey: 'noticeDate',
        recapOnly: [['susp-elapsed', '확정 처분 통지 수령', ELAPSED_WORDING]],
      },
      {
        ask: '사전통지서에 적힌 의견제출 기한',
        deadline: true,
        contextKey: 'deadlineDate',
        when: (a) => ['prenotice', 'prior-notice'].includes(a['susp-stage']),
        recapOnly: [['susp-opinion-deadline', '의견제출 기한', {
          'four-plus': '4일 이상 남음',
          soon: '오늘 마감이거나 1~3일 남음',
          passed: '기한이 지남',
        }]],
      },
      {
        ask: '사전통지를 받으신 단계라면, 사전통지서에 적힌 의견제출 기한',
        deadline: true,
        contextKey: 'deadlineDate',
        when: (a) => !a['susp-stage'],
      },
      {
        ask: '처분 단계(사전통지를 받은 단계인지, 처분이 확정됐는지)',
        from: [['susp-stage', '처분 단계', {
          'prior-notice': '사전통지(의견제출 안내)를 받음',
          confirmed: '영업정지 최종 처분서를 받음',
          investigating: '점검·조사만 받음',
          none: '아직 점검·통지를 받은 적 없음',
        }]],
      },
      { ask: '처분 내용(정지 기간 등)' },
      {
        ask: '처분 사유(위반 내용)',
        from: [['susp-reason', '처분 사유', {
          youth: '청소년에게 술·유해물 제공',
          hygiene: '위생·시설 상태 지적',
          unlicensed: '허가를 받지 않았거나 변경 신고를 하지 않았다는 내용',
          other: '그 밖의 사유',
        }]],
      },
      { ask: '위반이 문제 된 당시 경위' },
      {
        ask: '업종과 영업 형태',
        from: [['susp-business', '업종', {
          restaurant: '음식점·주점',
          karaoke: '노래연습장·게임장',
          academy: '학원·교습소',
          other: '그 밖의 업종',
        }]],
      },
      { ask: '이의신청·행정심판 등 이미 진행한 절차' },
      { ask: '영업 중단 시 예상되는 피해(직원 수, 매출 등)' },
    ],
  },
  {
    topic: '인허가',
    domain: 'permit',
    intro: '인허가 관련으로 문의 주셨습니다.',
    items: [
      { ask: '보완 요구서에 적힌 보완 기한', deadline: true, contextKey: 'deadlineDate', when: (a) => a['permit-stage'] === 'supplement' },
      { ask: '반려 통지서를 받으신 날짜', deadline: true, contextKey: 'noticeDate', when: (a) => a['permit-stage'] === 'rejectedwithdoc' },
      { ask: '준비 중인 인허가 종류와 업종', contextKey: 'permitType', from: [['permit-type', '인허가 종류']] },
      { ask: '사업장 소재지(관할 시·군·구)', contextKey: 'permitLocation' },
      // 인허가 진단 선택지는 고객 1인칭이라 되짚을 때 사무소 표현으로 바꾼다.
      {
        ask: '사업장 확보 여부(임대차 계약 등)',
        from: [['permit-address', '사업장 확보', {
          candidate: '후보지만 정함(계약 전)',
          contracted: '이번에 쓸 장소를 새로 계약함',
          owned: '원래 소유한 장소를 사용',
          notyet: '아직 후보지 없음',
          'no-location-change': '장소는 그대로, 등록사항만 변경',
          'no-site-advised': '장소가 필요 없다는 안내를 받음',
        }]],
      },
      {
        ask: '시설과 교육·자격·직원 서류에 관해 받은 안내',
        missingAsk: {
          'permit-facility-advice': '시설을 손보라고 안내받으셨나요? 안내받으셨다면 어떤 작업이 남아 있나요?',
          'permit-personnel-advice': '교육·자격증이나 직원 관련 서류를 준비하라는 안내를 받으셨나요?',
        },
        from: [
          ['permit-facility-advice', '시설 관련 안내', {
            pending: '안내받은 작업이 남아 있음',
            done: '안내받은 작업을 마침',
            'not-needed': '시설을 손볼 필요가 없다는 안내를 받음',
            none: '아직 안내를 받지 않음',
            na: '이번 신청은 시설과 관계없음',
          }],
          ['permit-personnel-advice', '교육·자격·직원 서류', {
            collected: '요청받은 서류를 모두 모음',
            pending: '요청받았고 준비할 서류가 남음',
            'not-needed': '필요 없다는 안내를 받음',
            none: '아직 요청받은 적 없음',
          }],
        ],
      },
      {
        ask: '사업 시작(또는 변경) 희망 시기',
        from: [['permit-opening', '시작·변경 희망 시기', {
          already: '이미 시작했거나 변경함',
          month: '1개월 이내',
          later: '1개월 이후',
          undecided: '아직 정하지 않음',
        }]],
      },
    ],
  },
  {
    topic: '출입국 · 비자',
    visa: true,
    intro: '출입국·체류자격 관련으로 문의 주셨습니다.',
  },
  {
    topic: '국가보훈',
    domain: 'veterans',
    intro: '국가보훈 등록 관련으로 문의 주셨습니다.',
    items: [
      {
        ask: '비해당 결정 통지를 받으신 날짜',
        deadline: true,
        contextKey: 'noticeDate',
        when: (a) => a['vet-stage'] === 'rejected',
        recapOnly: [['vet-elapsed', '비해당 결정 통지 수령', ELAPSED_WORDING]],
      },
      {
        ask: '신청 대상자와의 관계(본인 또는 유족)',
        from: [['vet-applicant', '신청인', { self: '본인', family: '가족', other: '그 밖의 관계' }]],
      },
      { ask: '복무 기간과 소속(군별, 부대)' },
      { ask: '부상·질병의 발생 경위와 시기' },
      {
        ask: '진단서, 병상일지 등 의무기록 확보 여부',
        from: [['vet-records', '의무기록', {
          collected: '찾으려던 진료기록을 모두 확보',
          partial: '일부만 확보(빠진 병원이나 기간 있음)',
          'no-copies': '진료는 받았으나 기록 사본 없음',
          'no-treatment': '당시 진료받은 적 없음',
        }]],
      },
      {
        ask: '기존 보훈 신청·심사 이력',
        from: [['vet-history', '과거 등록 신청', {
          first: '이번이 처음',
          once: '예전에 비해당 결정 1회',
          multi: '예전에 비해당 결정 2회 이상',
          other: '예전 신청 있음(위 경우와 다름)',
        }]],
      },
    ],
  },
  {
    topic: '토지보상 · 내용증명 · 계약서',
    intro: '토지보상·내용증명·계약서 관련으로 문의 주셨습니다. 사안 유형에 따라 절차가 달라 아래 내용을 확인 부탁드립니다.',
    items: [
      { ask: '사안 유형(토지보상 협의, 내용증명 발송, 계약서 작성·검토 중 해당 사항)' },
      { ask: '관련 문서 보유 여부(보상 통지서, 계약서 초안, 상대방 서면 등)' },
      { ask: '상대방(기관 또는 개인)과 현재 진행 상황' },
      { ask: '희망하는 처리 기한' },
    ],
  },
];

// 상담 접수 분야를 공유해도 고객에게 묻는 내용은 실제로 마친 진단에 맞춘다.
export const SPECIFIC_TEMPLATES = {
  development: {
    topic: '인허가', domain: 'land', serviceSlug: 'land-development',
    intro: '토지 이용 계획에 관해 문의 주셨습니다.',
    items: [
      {
        ask: '그 땅에서 하려는 일',
        from: [['land-use', '토지 이용 계획', {
          build: '주택·창고 등 건물·시설 신축',
          ground: '흙 메우기 또는 주차장·야적장 등으로 사용',
          split: '여러 필지로 분할',
        }]],
      },
      { ask: '후보지의 위치와 현재 사용 모습' },
      { ask: '받은 안내가 있다면 문서 제목과 기재된 기한', deadline: true },
    ],
  },
  land: {
    topic: '토지보상 · 내용증명 · 계약서', domain: 'land',
    intro: '토지보상이나 문서 준비에 관해 문의 주셨습니다.',
    items: [
      {
        ask: '가장 먼저 준비하려는 일',
        from: [['land-topic', '준비할 일', {
          development: '토지 매입·용도 변경·분할 검토',
          compensation: '토지·건물 보상 안내를 받음',
          notice: '상대방에게 내용증명 발송 예정',
          contract: '계약서 작성·검토',
        }]],
      },
      { ask: '가장 최근 보상 안내에 적힌 문서 제목', when: (a) => a['land-topic'] === 'compensation', from: [['land-compensation-paper', '보상 관련 문서']] },
      { ask: '내용증명으로 상대방에게 요청하려는 일', when: (a) => a['land-topic'] === 'notice' },
      { ask: '계약서에서 확인하고 싶은 부분', when: (a) => a['land-topic'] === 'contract' },
      { ask: '받은 안내가 있다면 제출·회신 날짜', deadline: true },
    ],
  },
  procurement: {
    topic: '인허가', domain: 'procurement', serviceSlug: 'procurement',
    intro: '공공조달 참여에 필요한 확인·등록을 문의 주셨습니다.',
    items: [
      {
        ask: '준비하는 확인이나 등록의 이름',
        from: [['procurement-topic', '준비할 업무', {
          production: '직접생산확인',
          women: '여성기업확인',
          registration: '나라장터 입찰참가자격 등록',
        }]],
      },
      { ask: '참여할 공고가 있다면 공고 제목이나 번호' },
      { ask: '공고나 보완 요청에 적힌 마감 날짜와 시각', deadline: true },
    ],
  },
  appeal: {
    topic: '영업정지 · 행정심판', domain: 'appeal',
    intro: '기관의 결정이나 신청 처리에 관해 문의 주셨습니다.',
    items: [
      {
        ask: '최근 받은 안내나 신청 후 진행 상황',
        from: [['appeal-stage', '현재 상황', {
          decision: '거절·취소·환수 등 결정 통지를 받음',
          before: '결정 전 의견·추가 자료 제출 안내를 받음',
          waiting: '신청 후 아직 답을 받지 못함',
          spoken: '전화·방문으로만 설명을 들음',
        }]],
      },
      { ask: '신청을 받거나 안내를 보낸 기관과 문서 제목' },
      { ask: '신청일이나 통지를 받은 날짜, 문서에 적힌 기한', deadline: true },
    ],
  },
};

const NEXT_STEP_BY_DOMAIN = {
  dui: '[ ] 면허 처분서를 받았으면 처분 내용과 수령 기록을 확인한다. 조사 중이면 단속·측정 자료와 다음 일정을 확인한다.',
  suspension: '[ ] 사전통지이면 의견 제출 방법과 기한을 확인한다. 최종 처분이면 결정 이유와 수령 기록을 확인한다.',
  permit: '[ ] 장소가 정해졌으면 실제 사업 내용과 시설·건축물 자료를 관할 기관 안내와 대조한다. 후보지 단계면 계약 전에 가능한 용도를 확인한다.',
  veterans: '[ ] 처음 신청하면 복무와 초진 자료를 확인한다. 비해당 통지를 받았으면 결정 이유와 전에 제출한 자료를 대조한다.',
  'land-development': '[ ] 후보지가 있으면 토지 자료와 하려는 일을 대조한다. 계약 또는 공사 전에 관할 기관에 가능 여부와 필요한 절차를 확인한다.',
  land: '[ ] 보상 통지이면 조서와 실제 물건을 대조한다. 계약이나 내용증명 문의이면 서명·발송 여부와 상대방 답변 자료를 확인한다.',
  procurement: '[ ] 참여할 공고가 있으면 공고문에서 품목, 요구하는 확인과 마감을 대조한다. 공고가 없으면 준비하려는 확인의 신청 요건을 확인한다.',
  appeal: '[ ] 결정을 받았으면 통지서와 수령 기록을 확인한다. 신청 뒤 답이 없으면 접수증과 기관의 처리 상황을 확인한다.',
};

const NEXT_STEP_BY_TOPIC = {
  '출입국 · 비자': '[ ] 안내문을 받았으면 요구 내용과 시한을 확인한다. 안내문이 없으면 체류자격·체류기간과 원하는 일을 공식 기준에 대조한다.',
  '토지보상 · 내용증명 · 계약서': NEXT_STEP_BY_DOMAIN.land,
};

const URGENT_LINE = '기한이 지나면 진행할 수 있는 절차가 줄어들 수 있어, 날짜부터 먼저 여쭙습니다.';
const SELF_REPORTED_DEADLINE_ASK = '처분서·통지서에 적힌 기한 날짜';
const CLOSING =
  '위 내용을 알려 주시면 확인 후 진행 가능한 절차와 준비 서류를 구체적으로 안내드리겠습니다. ' +
  '말씀해 주신 사정을 바탕으로 가장 좋은 결과가 나올 수 있는 길을 함께 찾겠습니다. 감사합니다.';
const CLOSING_NO_QUESTIONS =
  '알려 주신 내용을 확인해 진행 가능한 절차와 준비 서류를 안내드리겠습니다. ' +
  '말씀해 주신 사정을 바탕으로 가장 좋은 결과가 나올 수 있는 길을 함께 찾겠습니다. 감사합니다.';

function answered(value) {
  return typeof value === 'string' && !UNANSWERED.includes(value);
}

/**
 * 지금과 다른 판의 문항으로 받은 진단인지. 같은 ID라도 뜻·등급이 바뀌었을 수 있어 되짚거나 등급을 붙이지 않는다.
 * 판 표시가 없는 기록(판 표시를 붙이기 전, 개업 전 시험 접수뿐)은 지금 판으로 본다.
 */
export function isPreviousForm(diagnosis) {
  const form = diagnosis?.form;
  return typeof form === 'string' && form !== LABELS.brief.checks[diagnosis.domain]?.form;
}

function diagnosisLabel(domain, questionId, value) {
  return LABELS.diagnosis[domain]?.[questionId]?.options[value]
    ?? LABELS.previousDiagnosis[domain]?.[questionId]?.options[value];
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** 마감일·목표 시점 특수값의 고객용 표현(src/data/visaIntake.ts SPECIAL_VALUES와 같은 뜻). */
const SPECIAL_WORDING = { none: '마감일 없음', undecided: '아직 정하지 않음' };

/** 진단 분야 템플릿 → 질문·되짚기 목록 */
function planDiagnosis(template, record, context) {
  // 옛 판 문항으로 받은 답은 되짚지 않고 모두 다시 묻는다.
  const diag = record.diagnosis?.domain === template.domain && !isPreviousForm(record.diagnosis) ? record.diagnosis : null;
  const answers = diag?.answers && typeof diag.answers === 'object' ? diag.answers : {};
  // 선택지 목록에 없는 옛 값은 답하지 않은 것으로 본다(되짚을 라벨이 없으므로 다시 묻는다).
  const known = (id) => answered(answers[id]) && Boolean(diagnosisLabel(template.domain, id, answers[id]));
  const recap = [];
  const asks = [];
  const recapOf = (pairs) => {
    for (const [id, label, wording] of pairs) {
      const value = answers[id];
      const text = known(id) && value !== 'na'
        ? wording?.[value] ?? diagnosisLabel(template.domain, id, value)
        : null;
      if (text) recap.push(`${label}: ${text}`);
    }
  };
  for (const item of template.items) {
    let text = item.ask;
    if (item.when && !item.when(answers)) continue;
    if (item.recapOnly) recapOf(item.recapOnly);
    if (item.from) {
      recapOf(item.from);
      const missing = item.from.filter(([id]) => !known(id));
      if (!missing.length) continue;
      if (missing.length === 1) text = item.missingAsk?.[missing[0][0]] ?? text;
    }
    if (!context[item.contextKey]) asks.push({ text, deadline: Boolean(item.deadline) });
  }
  return { recap, asks, notes: [] };
}

function visaLabel(key, value) {
  const def = LABELS.visa[key];
  return def?.options ? def.options[value] : value;
}

/** 출입국 회신 순서: 기한 → 한국/해외 → 자격 → 원하는 도움 → 관계 → 기존 신청·안내 */
function planVisa(record, context) {
  const v = record.visaIntake && typeof record.visaIntake === 'object' ? record.visaIntake : {};
  // 선택지가 있는 항목은 라벨이 있는 값만 답으로 본다(옛 값이면 다시 묻는다).
  const has = (key) =>
    answered(v[key]) && v[key] !== 'declined' && (!LABELS.visa[key]?.options || Boolean(visaLabel(key, v[key])));
  const urgentStay = ['near-expiry', 'expired'].includes(v.stayStatus);
  const recap = [];
  const asks = [];
  const notes = [];
  const add = (key, label, text = visaLabel(key, v[key])) => {
    if (text) recap.push(`${label}: ${text}`);
  };

  // 1. 기한
  if (DATED_VISA_STAGES.includes(v.stage)) {
    const received = ISO_DATE.test(v.receivedDate ?? '');
    const deadline = ISO_DATE.test(v.deadlineDate ?? '') || v.deadlineDate === 'none';
    if (received) add('receivedDate', '안내문을 받은 날짜', v.receivedDate);
    if (deadline) add('deadlineDate', '문서에 적힌 마감일', SPECIAL_WORDING[v.deadlineDate] ?? v.deadlineDate);
    const missing = [!deadline && !context.deadlineDate && '마감일', !received && !context.noticeDate && '받은 날짜'].filter(Boolean);
    if (missing.length > 0) asks.push({ text: `받으신 안내문에 적힌 ${missing.join('과 ')}`, deadline: true });
    asks.push({ text: '받으신 안내문에서 요구하는 내용(예: 보완 서류 목록, 출석 일시)', deadline: true });
  } else if (!has('stage') && !context.deadlineDate) {
    asks.push({
      text: '출입국에서 받은 안내문(보완 요구·불허·출국 안내 등)이 있다면 그 안내문에 적힌 마감일',
      deadline: true,
    });
  }

  // 2. 한국/해외 (잘 모르겠음이면 생략하지 않는다)
  if (has('stayStatus')) {
    add('stayStatus', '체류 상태');
    if (ISO_DATE.test(v.expiryDate ?? '')) add('expiryDate', '체류기간 만료일', v.expiryDate);
    // 만료 임박·만료면 만료일이 곧 기한이다.
    else if (v.stayStatus !== 'overseas') asks.push({ text: '체류기간 만료일(외국인등록증에 적힌 날짜)', deadline: urgentStay });
  } else {
    asks.push({ text: '지금 한국에 계신지 해외에 계신지, 한국에 계시면 체류기간 만료일', deadline: false });
  }

  // 3. 자격 — 외국인등록번호는 받지 않는다. 해외 체류자는 외국인등록증이 없으므로 묻지 않는다.
  if (has('currentStatus')) {
    const code = typeof v.currentStatusCode === 'string' && v.currentStatusCode ? ` (${v.currentStatusCode})` : '';
    add('currentStatus', '현재 체류자격', `${visaLabel('currentStatus', v.currentStatus)}${code}`);
  } else if (v.currentStatus !== 'declined' && v.stayStatus !== 'overseas') {
    asks.push({ text: '현재 체류자격(외국인등록증의 체류자격 코드만, 예: E-7 — 등록번호는 적지 마십시오)', deadline: false });
  }

  // 4. 원하는 도움
  if (has('goal')) {
    add('goal', '하려는 일');
    if (has('desiredStatusCode')) add('desiredStatusCode', '원하는 체류자격', v.desiredStatusCode);
    if (has('targetMonth')) add('targetMonth', '목표 시점', SPECIAL_WORDING[v.targetMonth] ?? v.targetMonth);
  } else {
    asks.push({ text: '원하시는 일(체류기간 연장, 체류자격 변경, 가족 초청 등)', deadline: false });
  }

  // 5. 관계
  if (has('requester')) {
    add('requester', '상담 대상', REQUESTER_WORDING[v.requester] ?? visaLabel('requester', v.requester));
    if (v.requester === 'company' && has('staffCount')) add('staffCount', '처리할 직원 수');
  } else {
    asks.push({ text: '누구의 일인지(본인, 가족 초청, 회사 직원 등)', deadline: false });
  }

  // 6. 기존 신청·안내
  if (has('stage')) add('stage', '진행 단계');
  else asks.push({ text: '이미 신청하셨거나 결과를 기다리고 계신지', deadline: false });

  if (has('language') && v.language !== 'ko') {
    const language = v.language === 'other' && has('languageOther') ? v.languageOther : visaLabel('language', v.language);
    notes.push(`연락 언어: ${language} — 발송 전 번역·검수 필요`);
  }
  return { recap, asks, notes };
}

/**
 * 분야 템플릿에 접수 답을 대조해 되짚을 것(recap)·물어볼 것(asks)·내부 메모(notes)를 정한다.
 * 회신 초안과 상담 준비 메모(api/_consult-brief.mjs)가 같은 결과를 쓴다. 모르는 분야면 null.
 * urgent이면 asks는 기한 질문이 앞에 온다.
 */
export function planReply(record) {
  if (!record) return null;
  const domain = record.diagnosis?.domain;
  const variant = domain === 'land' && record.diagnosis.answers?.['land-topic'] === 'development' ? 'development' : domain;
  const specific = SPECIFIC_TEMPLATES[variant];
  const template = specific?.topic === record.topic ? specific : REPLY_TEMPLATES.find((t) => t.topic === record.topic);
  if (!template) return null;
  const context = consultationContext(record);
  const reuse = template.domain === 'permit' && context.reuse;
  const plan = template.visa ? planVisa(record, context) : planDiagnosis(template, record, context);
  if (reuse) plan.asks = [...plan.asks.filter((ask) => ask.deadline), ...reuseQuestions(context)];
  // 고객이 기한 '급함·모름'을 골랐는데 이 분야 질문에 기한 질문이 없으면 기한 날짜부터 묻는다.
  if (urgentReasons(record).includes('selfReported') && !context.deadlineDate && !plan.asks.some((a) => a.deadline)) {
    plan.asks.unshift({ text: SELF_REPORTED_DEADLINE_ASK, deadline: true });
  }
  const urgent = isUrgent(record) && plan.asks.some((a) => a.deadline);
  const asks = urgent
    ? [...plan.asks.filter((a) => a.deadline), ...plan.asks.filter((a) => !a.deadline)]
    : plan.asks;
  const intro = reuse
    ? `${context.acorn ? '도토리 전분을 만들고 남은 찌꺼기' : '가공하면서 나온 찌꺼기'}를 퇴비로 쓰는 데 필요한 절차를 문의하신 것으로 이해했습니다.`
    : template.intro;
  const nextSteps = reuse ? reuseFollowThrough(context) : [
    NEXT_STEP_BY_DOMAIN[template.serviceSlug ?? template.domain] ?? NEXT_STEP_BY_TOPIC[template.topic],
    '[ ] 기한이 적힌 문서가 있으면 원문에서 받은 날짜와 제출 기한을 확인한다. 문서가 없으면 접수·통지 경위부터 확인한다.',
    '[ ] 답변과 자료가 다르면 어느 내용이 다른지 기록하고 담당 기관 또는 고객에게 확인한다.',
    '[ ] 사실과 공식 근거를 확인한 뒤 다음 행동, 담당, 날짜를 적는다. 대행 범위와 비용은 확인 후 안내한다.',
  ].filter(Boolean);
  return { template, intro, recap: plan.recap, asks, notes: plan.notes, urgent, context, nextSteps, reuse };
}

/**
 * 첫 회신 초안을 만든다. 파기됐거나 이름이 없거나 모르는 분야면 null.
 * @returns {{ text: string, notes: string[] } | null} notes는 행정사용 내부 메모(발송 본문에 넣지 않음)
 */
export function buildReplyDraft(record) {
  if (!record || record.purged || !record.name) return null;
  return composeReplyDraft(record, 3);
}

/**
 * 전화·카카오톡·이메일로 받은 문의의 첫 회신 초안(/admin '다른 경로 문의 응대 메모').
 * 저장하지 않고 화면에서만 만든다. 성함을 모르면 인사만 한다. 모르는 분야면 null.
 */
export function buildDirectReplyDraft({ topic, name = '' } = {}) {
  return composeReplyDraft({ topic, name: typeof name === 'string' ? name.trim() : '' });
}

function composeReplyDraft(record, maxQuestions = Infinity) {
  const plan = planReply(record);
  if (!plan) return null;
  const { intro, urgent, asks } = plan;
  const { office } = LABELS;

  const greeting = record.name ? `${record.name} 님, 안녕하세요.` : '안녕하세요.';
  const lines = [
    `${greeting} ${office.name} 대표 행정사 ${office.representative}입니다.`,
    record.id ? `접수번호 ${record.id} 상담 신청 확인했습니다.` : '문의 주셔서 감사합니다.',
    '',
  ];
  if (urgent) lines.push(URGENT_LINE, '');
  lines.push(intro, '');
  if (plan.recap.length > 0) {
    lines.push('접수 때 알려 주신 내용(서류로 확인하기 전입니다)은 다음과 같습니다.');
    lines.push(...plan.recap.map((r) => `- ${r}`), '');
  }
  if (asks.length > 0) {
    lines.push('정확한 안내를 위해 아래 내용을 알려 주십시오.');
    lines.push(...asks.slice(0, maxQuestions).map((a, i) => `${i + 1}) ${a.text}`), '');
    lines.push(CLOSING);
  } else {
    lines.push(CLOSING_NO_QUESTIONS);
  }
  lines.push('', `${office.name} 대표 행정사 ${office.representative}`, `전화 ${office.phone} · 이메일 ${office.email}`);
  return { text: lines.join('\n'), notes: plan.notes };
}
