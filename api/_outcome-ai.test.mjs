import { describe, expect, it, vi } from 'vitest';
import { generateOutcomeAiDraft, publicOutcomeQuestion } from './_outcome-ai.mjs';

const record = {
  id: 'JM-20261130-NAME', name: '김테스트', phone: '010-0000-1234',
  message: '비공개 계약에 따른 익명 회사의 내부 조항', memos: [{ text: '직원용 내부 확인 내용입니다.\n절차 담당자가 기록한 비공개 경위입니다.' }],
};
const question = '일반적으로 공공시설에서 비판매 전시를 하려면 무엇을 확인하나요?';

describe('무료 Gemini 상담 결과', () => {
  it('별도로 확인한 질문만 허용하고 알려진 식별정보와 원문을 차단한다', () => {
    expect(publicOutcomeQuestion(question, true, record)).toBe(question);
    for (const input of [record.message, record.memos[0].text, '절차 담당자가 기록한 비공개 경위입니다.',
      record.name, record.phone, record.id, '']) {
      expect(publicOutcomeQuestion(input, true, record)).toBeNull();
    }
    expect(publicOutcomeQuestion(question, false, record)).toBeNull();
  });

  it('Google 모델에는 공개용 질문만 보내고 고객 안내와 내부 확인 사항을 나눈다', async () => {
    const customerText = '사용하려는 시설의 이용 기준과 전시 공간을 먼저 확인해 보시면 좋겠습니다.';
    const internalPlan = '공공시설 운영 안내에서 비판매 전시와 시설 이용 절차를 확인합니다.';
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ customerText, internalPlan }) }] } }],
    }) });
    expect(await generateOutcomeAiDraft(record, question, true, 'synthetic-key', fetch))
      .toEqual({ ok: true, source: 'ai', customerText, internalPlan });
    const [[url, options]] = fetch.mock.calls;
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
    expect(options.headers['x-goog-api-key']).toBe('synthetic-key');
    expect(JSON.parse(options.body).contents).toEqual([{ role: 'user', parts: [{ text: question }] }]);
    for (const input of [record.name, record.id, record.message, record.memos[0].text]) expect(options.body).not.toContain(input);
  });

  it('승인 없는 요청은 모델을 호출하지 않고 429가 오면 재시도하지 않는다', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: false, status: 429 });
    expect(await generateOutcomeAiDraft(record, question, false, 'synthetic-key', fetch))
      .toMatchObject({ source: 'fallback', reason: 'invalid_question' });
    expect(fetch).not.toHaveBeenCalled();
    expect(await generateOutcomeAiDraft(record, question, true, 'synthetic-key', fetch))
      .toMatchObject({ source: 'fallback', reason: 'rate_limited' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
