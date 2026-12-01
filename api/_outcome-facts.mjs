export const FACT_LABELS = Object.freeze({
  customer_statement: '고객 진술',
  document_verified: '자료로 확인',
  commitment: '약속·다음 행동',
});

export const DOCUMENT_LABELS = Object.freeze({
  customer_reply: '고객 회신문',
  document_request: '자료요청서',
  fact_summary: '사실관계 정리서',
});

export const OUTCOME_FACT_LIMIT = 50;
export const OUTCOME_FACT_TEXT_LIMIT = 1000;
export const OUTCOME_DOCUMENT_TEXT_LIMIT = 12000;
export const DOCUMENT_REQUEST_PLACEHOLDER = '[요청할 자료와 전달 방법을 확인해 적어 주세요.]';

export function memoSentences(text) {
  // 숫자 뒤의 점과 쉼표는 날짜·수량 표기의 일부일 수 있다.
  return text.split(/\r?\n|(?<=[.!?。！？,，;；])(?<!\d[.,，])[^\S\r\n]+/u)
    .map((sentence) => sentence.trim()).filter(Boolean);
}

export function buildOutcomeDocument(kind, facts) {
  const groups = Object.entries(FACT_LABELS).map(([key, label]) => {
    const lines = facts.filter((fact) => fact.kind === key).map((fact) => `- ${fact.text}`);
    return lines.length ? [label, ...lines].join('\n') : '';
  });
  if (kind === 'customer_reply') {
    return ['안녕하세요. 정명 행정사사무소입니다. 통화에서 이야기한 내용을 정리해 드립니다.', ...groups].filter(Boolean).join('\n\n');
  }
  if (kind === 'document_request') {
    return [
      '안녕하세요. 정명 행정사사무소입니다. 통화 후 검토에 필요한 자료를 요청드립니다.',
      groups[2] || `요청할 자료\n${DOCUMENT_REQUEST_PLACEHOLDER}`,
    ].filter(Boolean).join('\n\n');
  }
  return groups.filter(Boolean).join('\n\n');
}

/** 문안의 직접 편집을 보존하면서 공개 선택에서 빠진 원문·편집문이 그대로 남았는지 확인한다. */
export function customerDocumentConflicts(documents, facts, previouslySelected = []) {
  const normalize = (value) => value?.trim().replace(/\s+/g, ' ') ?? '';
  const allowed = new Set(facts.filter((fact) => fact.forCustomer).map((fact) => normalize(fact.text)));
  const excluded = [...facts.filter((fact) => !fact.forCustomer), ...previouslySelected]
    .flatMap((fact) => [normalize(fact.text), normalize(fact.source?.originalText)])
    .filter((text) => text && !allowed.has(text));
  return documents.filter((document) => {
    if (document.kind === 'fact_summary') return false;
    const content = normalize(document.text);
    const lines = document.text.split(/\r?\n/).map((line) => normalize(line.replace(/^\s*[-•]\s+/, '')));
    return excluded.some((text) => lines.includes(text) || (text.length >= 8 && content.includes(text)));
  }).map((document) => document.kind);
}

/** 원문과 시각은 브라우저가 보내 준 값 대신 저장된 메모에서 가져온다. */
export function resolveOutcomeFacts(memos, facts) {
  if (!Array.isArray(facts) || facts.length > OUTCOME_FACT_LIMIT) return null;
  const sources = new Set();
  const resolved = [];
  for (const fact of facts) {
    const { memoIndex, sentenceIndex } = fact?.source ?? {};
    if (!Object.hasOwn(FACT_LABELS, fact?.kind)
        || typeof fact.text !== 'string' || !fact.text.trim() || fact.text.length > OUTCOME_FACT_TEXT_LIMIT
        || !Number.isSafeInteger(memoIndex) || memoIndex < 0
        || !Number.isSafeInteger(sentenceIndex) || sentenceIndex < 0) return null;
    const memo = memos[memoIndex];
    const originalText = memo && memoSentences(memo.text)[sentenceIndex];
    const key = JSON.stringify([memoIndex, sentenceIndex, fact.kind, fact.text.trim()]);
    if (!originalText || sources.has(key)) return null;
    sources.add(key);
    resolved.push({
      kind: fact.kind,
      text: fact.text.trim(),
      source: { memoIndex, memoAt: memo.at, sentenceIndex, originalText },
      ...(fact.forCustomer === true ? { forCustomer: true } : {}),
    });
  }
  return resolved;
}

export function resolveOutcomeDocuments(documents) {
  if (!Array.isArray(documents) || documents.length > Object.keys(DOCUMENT_LABELS).length) return null;
  const kinds = new Set();
  const resolved = [];
  for (const document of documents) {
    if (!Object.hasOwn(DOCUMENT_LABELS, document?.kind) || kinds.has(document.kind)
        || typeof document.text !== 'string' || document.text.length > OUTCOME_DOCUMENT_TEXT_LIMIT) return null;
    kinds.add(document.kind);
    resolved.push({ kind: document.kind, text: document.text.trim() });
  }
  return resolved;
}
