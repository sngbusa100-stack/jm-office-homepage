// 접수 원문·저장된 후속 메모는 내부에서만 보여 준다. 회신에는 확인된 규칙의 문구만 쓴다.
const LOCATION_FIELD = /사업장 소재지|사업장 주소|공장 주소|사업장 위치/;
const PERMIT_TYPE = /(?:음식점|휴게음식점|제과점)\s*영업\s*(?:신고|허가)/;
const NOTICE_DATE = /(?:^|[.!?\n]\s*)(?:통지서 받은 날|통지서 수령일|처분서 수령일)\s*[:：]\s*(20\d{2})[-.]\s*(0?[1-9]|1[0-2])[-.]\s*(0?[1-9]|[12]\d|3[01])(?=\s|[.!?\n]|$)/;
const DEADLINE_DATE = /(?:^|[.!?\n]\s*)(?:서류에 적힌 기한|문서에 적힌 기한|제출 기한|마감일)\s*[:：]\s*(20\d{2})[-.]\s*(0?[1-9]|1[0-2])[-.]\s*(0?[1-9]|[12]\d|3[01])(?=\s|[.!?\n]|$)/;
const REUSE = /(?:전분|농산물|식품|곡물|콩|과일|채소|가공|제조).{0,24}(?:잔재물|찌꺼기|부산물|박).{0,36}(?:퇴비|비료)/s;
const SALE = /(?:외부에 |농가에 |완성한 퇴비를 |제품을 )?판매(?:할 예정|하려고|합니다|하고 있|하기로)/;
const TRANSFER = /(?:농가|다른 업체|이웃|외부).{0,30}(?:무상(?:으로)?\s*(?:제공|줍니다|줄|넘깁니다|넘길)|(?:그대로\s*)?(?:줍니다|줄 예정|주려고|넘깁니다|넘길 예정|넘기려고))/;
const OWN_USE = /(?:우리|제|자기|본인)\s*(?:농장|농지|밭).{0,16}(?:쓰려고|사용할 예정|사용합니다|씁니다)/;
const AREA = /[가-힣]{2,}(?:시|군|구)(?=\s|[.,!?]|$|에|의|입니다)/;
const DAILY_AMOUNT = /(?:하루|일일|작업일 기준|1일)(?:에|당)?\s*(?:약|대략|평균)?\s*\d[\d,.]*\s*(?:kg|킬로그램|킬로|㎏|포대|톤)/i;
const NEGATED_REUSE = /(?:퇴비|비료).{0,18}(?:쓰지 않|사용하지 않|지 않|없이|폐기|계획.{0,6}(?:없|취소|철회))/;
const NEGATED_DESTINATION = /(?:판매|무상 제공|농가에 (?:주|넘기)|직접 사용).{0,18}(?:안 (?:함|합니다|할|합)|않|아니|아닙|취소|바뀌|변경|없음)/;
const NEGATED_PROCESS = /(?:발효|가공|만들).{0,18}(?:안 (?:함|합니다|할|합)|않|아니|아닙|취소|없음)|(?:안 (?:만들|발효|가공))/;
const MAKES = /(?:직접|자체적으로)\s*(?:만든 퇴비|퇴비를 만들|퇴비로 만들|발효|건조|섞어)/;

export function consultationContext(record) {
  const message = typeof record.message === 'string' ? record.message.trim() : '';
  const memos = Array.isArray(record.memos) ? record.memos.flatMap((memo) =>
    typeof memo?.text === 'string' && memo.text.trim() ? [memo.text.trim()] : []) : [];
  const sources = [...memos].reverse().concat(message);
  const reuseStatement = record.topic === '인허가' && sources.map(reuseStatementOf).find(Boolean);
  return {
    hasMessage: Boolean(message),
    memoCount: memos.length,
    permitLocation: sources.some((text) => hasArea(text, LOCATION_FIELD)),
    noticeDate: sources.some((text) => hasDate(text, NOTICE_DATE)),
    deadlineDate: sources.some((text) => hasDate(text, DEADLINE_DATE)),
    permitType: sources.some((text) => PERMIT_TYPE.test(text)),
    reuse: Boolean(reuseStatement && reuseStatement !== 'cancelled'),
    acorn: reuseStatement === 'acorn',
    destination: sources.map(destinationOf).find(Boolean),
    processing: sources.map(processingOf).find(Boolean) === 'makes',
    originArea: sources.some((text) => hasArea(text, /발생지|발생 장소|공장(?: 주소| 위치)?|찌꺼기가 나오는 곳/)),
    useArea: sources.some((text) => hasArea(text, /사용지|사용 장소|퇴비를 (?:만드는|쓰는) 곳|농가(?: 주소| 위치)?|농장(?: 주소| 위치)?/)),
    dailyAmount: sources.map(dailyAmountOf).find(Boolean) === 'known',
  };
}

function hasDate(text, field) {
  const match = text.match(field);
  if (!match || /^(?:(?![.!\n]).)*(?:\?|맞나요|미정|모름)/.test(text.slice(match.index + match[0].length))) return false;
  const [, year, month, day] = match.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function reuseStatementOf(text) {
  for (const sentence of text.split(/[!?\n]|\.(?!\d)/).reverse()) {
    if (/이번.{0,12}(?:무관|관계없)/.test(sentence)) continue;
    if (NEGATED_REUSE.test(sentence)) return 'cancelled';
    if (!REUSE.test(sentence)) continue;
    return /도토리\s*전분/.test(sentence) ? 'acorn' : 'general';
  }
  return undefined;
}

function statements(text) {
  return text.split(/(?<!\d)[.!]|\?(?=\s|$)|\n/)
    .filter((sentence) => !/(?:미정|고민|가능한지|모름|할 예정인가요|하나요|하시나요|까요|인가요|나요)/.test(sentence));
}

function hasArea(text, label) {
  return statements(text).some((sentence) => {
    const match = sentence.match(label);
    if (!match) return false;
    const after = sentence.slice(match.index + match[0].length);
    const before = sentence.slice(0, match.index);
    return AREA.test(after.split(/[,，;]|이고|이며|지만/)[0].slice(0, 22))
      || AREA.test(before.slice(-16));
  });
}

function dailyAmountOf(text) {
  for (const sentence of statements(text).reverse()) {
    if (!DAILY_AMOUNT.test(sentence)) continue;
    return /(?:틀렸|잘못|다릅|아닙|아니|정정|취소)/.test(sentence) ? 'cancelled' : 'known';
  }
  return undefined;
}

function processingOf(text) {
  const sentences = statements(text);
  if (sentences.some((sentence) => NEGATED_PROCESS.test(sentence))) return 'cancelled';
  return sentences.some((sentence) => MAKES.test(sentence)) ? 'makes' : undefined;
}

function destinationOf(text) {
  const sentences = statements(text);
  const options = [
    sentences.some((sentence) => !NEGATED_DESTINATION.test(sentence) && SALE.test(sentence)) && 'sale',
    sentences.some((sentence) => !NEGATED_DESTINATION.test(sentence) && TRANSFER.test(sentence)) && 'transfer',
    sentences.some((sentence) => !NEGATED_DESTINATION.test(sentence) && OWN_USE.test(sentence)) && 'self',
  ].filter(Boolean);
  if (options.length > 1) return 'multiple';
  return options[0] ?? (sentences.some((sentence) => NEGATED_DESTINATION.test(sentence) || /계획.{0,10}(?:취소|변경)/.test(sentence)) ? 'cancelled' : undefined);
}

export function reuseQuestions({ destination, processing, originArea, useArea, dailyAmount }) {
  const questions = [];
  if (destination === 'sale') {
    questions.push('판매하실 물건은 찌꺼기 그대로인가요, 다 만든 퇴비인가요? 누구에게 판매할 예정인가요?');
  } else if (destination === 'transfer') {
    questions.push('받는 농가에 찌꺼기 그대로 주시나요, 만든 퇴비를 주시나요?');
  } else if (destination === 'multiple') {
    questions.push('여러 방식으로 쓰실 계획이라면, 각각 찌꺼기 그대로 쓰는지 퇴비로 만들어 쓰는지 알려 주세요.');
  } else if (!destination || destination === 'cancelled') {
    questions.push('찌꺼기나 퇴비를 직접 쓰실 건가요, 다른 농가에 그냥 주실 건가요, 아니면 판매하실 계획인가요?');
  }
  if (!originArea && !useArea) {
    questions.push('찌꺼기가 나오는 곳과 실제로 퇴비를 만들거나 쓰는 곳은 각각 어느 시·군·구인가요?');
  } else if (!originArea) {
    questions.push('찌꺼기가 나오는 곳은 어느 시·군·구인가요?');
  } else if (!useArea) {
    questions.push('실제로 퇴비를 만들거나 쓰는 곳은 어느 시·군·구인가요?');
  }
  if (!dailyAmount) questions.push('작업하는 날 하루에 찌꺼기가 대략 몇 kg이나 몇 포대 나오나요?');
  if (!processing && destination !== 'transfer') questions.push('찌꺼기를 그대로 쓰거나 넘기시나요? 아니면 직접 섞거나 발효시켜 퇴비를 만드실 계획인가요?');
  return questions.map((text) => ({ text, deadline: false }));
}

export function contextFacts(context) {
  const facts = [];
  if (context.reuse) {
    facts.push(`${context.acorn ? '도토리 전분을 만들고 남은 찌꺼기' : '가공하면서 나온 찌꺼기'}를 퇴비로 쓰는 절차 문의`);
    const destinations = {
      sale: '외부 판매 계획',
      transfer: '다른 농가·업체에 무상 제공 또는 바로 인계할 계획',
      self: '본인 농지에서 사용할 계획',
      multiple: '사용 계획이 둘 이상 언급됨',
      cancelled: '기존 사용 계획에 변경이나 취소 언급이 있음. 현재 계획 확인 필요',
    };
    if (context.destination) facts.push(destinations[context.destination]);
    if (context.processing) facts.push('직접 가공 계획이 언급됨');
    if (context.originArea) facts.push('찌꺼기 발생지가 적혀 있음');
    if (context.useArea) facts.push('퇴비를 만들거나 쓰는 곳이 적혀 있음');
    if (context.dailyAmount) facts.push('작업일 하루 발생량이 적혀 있음');
  }
  if (context.noticeDate) facts.push('통지서 수령일이 기재되어 있음. 원문 및 수령 기록 대조 필요');
  if (context.deadlineDate) facts.push('제출 기한이 기재되어 있음. 통지서 원문 대조 필요');
  if (context.permitLocation) facts.push('사업장 소재지가 접수 내용 또는 후속 메모에 적혀 있음');
  if (context.permitType && !context.reuse) facts.push('음식점·제과점 영업신고 또는 허가가 언급됨');
  return facts;
}

export function reuseFollowThrough({ destination, processing }) {
  const nextSteps = [
    '[ ] 찌꺼기가 나온 공정과 찌꺼기의 종류, 발생량, 보관 방법을 확인한다. 공정 설명, 찌꺼기 사진, 현재 처리 기록을 받는다.',
    '[ ] 발생 장소·가공 장소·사용 장소와 각 운영 주체를 적고 관할 기관에 어느 기준과 절차를 적용하는지 확인한다.',
  ];
  if (!processing) nextSteps.push('[ ] 찌꺼기를 그대로 넘기는 경우 인수자와 이후 용도를 확인한다. 현장에서 가공하는 경우 공정, 시설, 섞는 물질을 확인한다.');
  else nextSteps.push('[ ] 직접 가공하는 시설과 공정 자료를 받고, 시설 설치 전에 관할 기관에 확인한다.');
  if (!destination || ['multiple', 'cancelled'].includes(destination)) {
    nextSteps.push('[ ] 자가 사용, 외부 무상 제공, 판매 중 어느 계획인지 구분한다. 여러 방식이면 방식별로 적용 기준을 확인한다.');
  } else if (destination === 'sale') {
    nextSteps.push('[ ] 외부 판매라면 찌꺼기인지 만든 퇴비인지, 판매 상대와 제품 표시·성분 자료가 있는지 확인한다. 관할 기관에 판매 형태별 요건을 확인한다.');
  } else if (destination === 'transfer') {
    nextSteps.push('[ ] 무상 제공이라면 받는 농가, 인계량·운반 방식·농가의 실제 사용을 확인한다. 기관에 인계와 사용 단계의 적용 기준을 확인한다.');
  } else {
    nextSteps.push('[ ] 자가 사용이라면 사용하는 토지, 투입량과 사용 방법을 확인하고, 관할 기관에 적용 기준을 확인한다.');
  }
  nextSteps.push('[ ] 기관 확인 결과와 공식 근거를 기록한 뒤 가능한 절차, 대행 범위, 비용을 안내한다.');
  return nextSteps;
}
