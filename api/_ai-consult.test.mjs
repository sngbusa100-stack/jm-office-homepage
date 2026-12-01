import { describe, expect, it, vi } from 'vitest';
import { prepareAiConsultContext } from './_ai-consult-context.mjs';
import { generateAiConsultDraft, validatedConsultAiText } from './_ai-consult.mjs';

const inquiry = {
  id: 'JM-20261130-TST1', topic: '기타', name: '김테스트', phone: '010-0070-1234', email: 'demo@example.test',
  message: '김테스트, 010-0070-1234, demo@example.test. 공공시장 좌판에서 빈 병을 전시하고 싶습니다.',
  memos: [{ text: '담당자: 한담당\n서류 없이 구두로만 안내받았고 판매는 하지 않습니다.' }],
};
const outcome = {
  answer: '판매 없는 전시라면 먼저 시설 이용 담당자에게 공용 좌판을 전시에 쓸 수 있는지 확인해 보시는 게 좋겠습니다.',
  questions: ['전시 자리가 시장에서 지정한 구역인가요?'],
  facts: ['고객이 판매는 하지 않으며 구두로만 안내를 받았다고 설명했습니다.'],
  verify: ['시장 운영 안내의 전시물 기준을 확인합니다.'],
  nextSteps: ['관리 담당 부서에 시설 사용 절차를 문의합니다.'],
};

function gatewayOutput(result, finishReason = 'stop') {
  return { ok: true, json: async () => ({
    choices: [{ finish_reason: finishReason, message: { content: JSON.stringify(result) } }],
  }) };
}

describe('AI 상담 초안', () => {
  it('개인 식별 정보를 가리고 처음 보는 문의와 최신 후속 답변을 사용한다', async () => {
    const context = prepareAiConsultContext(inquiry);
    expect(context).toContain('공공시장 좌판');
    expect(context).toContain('판매는 하지 않습니다');
    for (const identifier of [inquiry.id, inquiry.name, inquiry.phone, inquiry.email, '한담당']) {
      expect(context).not.toContain(identifier);
    }
    const fetch = vi.fn().mockResolvedValue(gatewayOutput(outcome));
    const result = await generateAiConsultDraft(inquiry, context + '\n재입력 010-0070-1234', 'oidc', fetch);
    expect(result.source).toBe('ai');
    expect(result.draft).toContain(outcome.answer);
    expect(result.draft).toContain(outcome.questions[0]);
    expect(result.draft).not.toContain(outcome.nextSteps[0]);
    expect(result.brief.flatMap(({ lines }) => lines)).toContain(outcome.nextSteps[0]);
    const payload = JSON.parse(fetch.mock.calls[0][1].body);
    expect(payload.messages[1].content).not.toContain('010-0070-1234');
    expect(payload.messages[1].content).toContain('판매는 하지 않습니다');
    expect(payload.providerOptions.gateway).toEqual({ zeroDataRetention: true, only: ['vertex'] });
  });

  it('자가진단 선택지와 접수 기한 답을 원문과 함께 준비한다', () => {
    const context = prepareAiConsultContext({
      ...inquiry,
      diagnosis: { domain: 'dui', answers: { 'dui-disposition': 'revoke' } },
      deadlineReport: 'soon',
    });
    expect(context).toContain('자가진단 선택 답변');
    expect(context).toContain('취소');
    expect(context).toContain('처분서·통지서 기한에 관한 답변');
  });

  it.each([
    '신고는 필요 없습니다.',
    '신고를 하지 않아도 됩니다.',
    '허가 없이 설치하셔도 됩니다.',
    '기한은 30일입니다.',
    '기한은 ３０\u200b일입니다.',
    '시청이 관할합니다.',
    '신청이 가능합니다.',
    '수임료는 30만 원입니다.',
    '공식 근거를 조회했습니다.',
  ])('근거 없는 단정 %s 대신 기본 초안을 돌려준다', async (answer) => {
    const fetch = vi.fn().mockResolvedValue(gatewayOutput({ ...outcome, answer }));
    const result = await generateAiConsultDraft(inquiry, '합성 문의', 'oidc', fetch);
    expect(result).toMatchObject({ source: 'fallback', reason: 'provider_unavailable' });
    expect(result.draft).not.toContain(answer);
  });

  it('응답 누락, 잘린 응답, 네트워크 실패 때 기본 초안을 유지한다', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(gatewayOutput({ answer: outcome.answer }))
      .mockResolvedValueOnce(gatewayOutput(outcome, 'length'))
      .mockRejectedValueOnce(new Error('timeout'));
    for (let i = 0; i < 3; i++) {
      const result = await generateAiConsultDraft(inquiry, '합성 문의', 'oidc', fetch);
      expect(result).toMatchObject({ source: 'fallback', reason: 'provider_unavailable' });
      expect(result.draft).toContain('정명 행정사사무소');
    }
  });
});

describe('근거 없는 절차 불필요 단정 차단', () => {
  const record = { id: 'JM-20261201-TEST', name: '김테스트', phone: '010-0000-1234', message: '문의' };

  it.each([
    '별도 절차 없이 바로 시작하시면 됩니다.',
    '따로 신고하지 않으셔도 됩니다.',
    '추가 절차 없이 진행하셔도 됩니다.',
    '별도로 준비하실 것은 없습니다.',
  ])('절차가 필요 없다는 단정은 거절한다: %s', (text) => {
    expect(() => validatedConsultAiText(text, record, 350)).toThrow('invalid_model_text');
  });

  it.each([
    '통화에서 말씀하신 내용을 정리했습니다.',
    '자료를 받은 뒤 필요한 절차를 확인해 안내드리겠습니다.',
    '추가로 확인할 절차를 안내드리겠습니다.',
    '별도로 연락드리겠습니다.',
    '빠짐없이 확인해 진행하겠습니다.',
    '지체 없이 검토를 시작하겠습니다.',
    '신고증 사본이 아직 없습니다.',
  ])('정상 문장은 통과한다: %s', (text) => {
    expect(validatedConsultAiText(text, record, 350)).toBe(text);
  });
});
