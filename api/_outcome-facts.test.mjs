import { describe, expect, it } from 'vitest';
import { applyConsultationOutcome } from './_consultation-outcome.mjs';
import { buildOutcomeDocument, memoSentences } from './_outcome-facts.mjs';

const now = new Date('2026-12-01T04:30:00Z');
const memo = {
  at: '2026-12-01T04:00:00Z',
  text: '고객은 수량을 0.5로 말했다.\n신고번호는 확인 전이다. 자료를 받기로 했다.',
};
const facts = [
  { kind: 'customer_statement', text: '고객 진술상 수량 0.5', source: { memoIndex: 0, sentenceIndex: 0 } },
  { kind: 'commitment', text: '자료를 받기로 함', source: { memoIndex: 0, sentenceIndex: 2 } },
];
const input = {
  expectedRevision: 0, confirm: true, reviewedMemoCount: 1,
  customerText: '', internalPlan: '', evidence: '', nextAction: '',
  facts, documents: [{ kind: 'customer_reply', text: '검토 후 안내드리겠습니다.' }],
  reviewedDocuments: true,
};

describe('통화 메모 근거와 문서', () => {
  it('원문 문장과 수정한 내용을 함께 보존하며 단위나 번호를 추정하지 않는다', () => {
    expect(memoSentences(memo.text)).toEqual(['고객은 수량을 0.5로 말했다.', '신고번호는 확인 전이다.', '자료를 받기로 했다.']);
    expect(memoSentences('2026. 12. 1. 접수, 기존 신고증 사본을 받기로 했다.'))
      .toEqual(['2026. 12. 1. 접수,', '기존 신고증 사본을 받기로 했다.']);
    const saved = applyConsultationOutcome({ memos: [memo] }, input, undefined, now);
    expect(saved.ok).toBe(true);
    expect(saved.value.confirmed[0].facts[0]).toEqual({
      ...facts[0],
      source: { memoIndex: 0, memoAt: memo.at, sentenceIndex: 0, originalText: '고객은 수량을 0.5로 말했다.' },
    });
    const assembled = buildOutcomeDocument('customer_reply', facts);
    expect(assembled).toContain('고객 진술상 수량 0.5');
    expect(assembled).toContain('자료를 받기로 함');
    expect(assembled).not.toContain('신고번호');
  });

  it('없는 문장, 편집 대상 중복, 문서 미확인을 거부한다', () => {
    for (const patch of [
      { facts: [{ ...facts[0], source: { memoIndex: 0, sentenceIndex: 9 } }] },
      { facts: [facts[0], facts[0]] },
      { documents: [input.documents[0], input.documents[0]] },
      { reviewedDocuments: false },
      { documents: [] },
    ]) {
      expect(applyConsultationOutcome({ memos: [memo] }, { ...input, ...patch }, undefined, now))
        .toEqual({ ok: false, error: 'invalid_outcome' });
    }
  });

  it('고객용에서 해제한 문장이 고객 문안에 남아 있으면 확정을 거부한다', () => {
    const record = { memos: [memo] };
    const content = {
      ...input,
      documents: [{ kind: 'customer_reply', text: '통화 메모\n- 고객 진술상 수량 0.5' }],
    };
    expect(applyConsultationOutcome(record, content, undefined, now).ok).toBe(false);
    expect(applyConsultationOutcome(record, { ...content, confirm: false }, undefined, now).ok).toBe(true);
    expect(applyConsultationOutcome(record, {
      ...content, facts: [{ ...facts[0], forCustomer: true }, facts[1]],
    }, undefined, now).ok).toBe(true);
    expect(applyConsultationOutcome(record, {
      ...content, documents: [{ ...content.documents[0], kind: 'fact_summary' }],
    }, undefined, now).ok).toBe(true);
  });
});
