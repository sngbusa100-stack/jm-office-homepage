import { describe, expect, it } from 'vitest';
import { buildConsultBrief } from './_consult-brief.mjs';
import { buildReplyDraft } from './_reply-draft.mjs';

const record = {
  id: 'JM-20261130-TEST', name: '김상담', topic: '인허가',
  message: '도토리 전분채취후 잔재물 재활용(퇴비)로 사용하기위한 신고대행 가능 한가요?',
};
const draftedQuestions = (input) => buildReplyDraft(input).text.split('\n').filter((line) => /^\d+\)/.test(line));

describe('실제 문의에 맞춘 상담 준비', () => {
  it('원료나 사용 목적 대신 처리 방식, 쓰는 사람, 장소를 확인한다', () => {
    const text = buildReplyDraft(record).text;
    expect(text).toContain('도토리 전분');
    expect(draftedQuestions(record)).toHaveLength(3);
    expect(text).toContain('작업하는 날 하루에');
    expect(text).toMatch(/농가.*판매/);
    expect(draftedQuestions(record)[1]).toMatch(/나오는 곳.*쓰는 곳/);
    expect(text).not.toMatch(/업종|사업 시작|신고하면 됩니다|수임합니다/);
    const brief = buildConsultBrief(record);
    expect(brief.some((section) => section.lines.some((line) => line.includes('도토리 전분을 만들고 남은 찌꺼기')))).toBe(true);
    expect(brief.some((section) => section.title.includes('답에 따라'))).toBe(true);
  });

  it('공장에서 나온 찌꺼기를 옆 농가에 준다는 후속 메모를 반영한다', () => {
    const input = { ...record, memos: [{ text: '공장에서 나온 찌꺼기를 옆 농가에 무상으로 줍니다. 내부 연락처 010-9876-0000' }] };
    expect(draftedQuestions(input).join(' ')).not.toMatch(/판매하실|쓰실 건가요|넘기실 건가요/);
    expect(buildReplyDraft(input).text).not.toContain('010-9876-0000');
    expect(buildConsultBrief(input).flatMap((section) => section.lines).join(' ')).toContain('무상');
  });

  it('외부 판매가 명시돼 있으면 같은 질문 대신 판매 형태를 구체화한다', () => {
    const input = { ...record, message: record.message + ' 외부에 판매할 예정입니다.' };
    const questions = draftedQuestions(input).join(' ');
    expect(questions).not.toMatch(/판매하실 건가요|쓰실 건가요/);
    expect(questions).toMatch(/판매|제품/);
  });

  it('발생지만 알려 주면 사용 장소만 묻고, 양쪽 장소와 일일량을 알면 다시 묻지 않는다', () => {
    const input = { ...record, message: record.message + ' 찌꺼기가 나오는 곳은 경기도 광명시입니다.' };
    expect(draftedQuestions(input)[1]).toContain('퇴비를 만들거나 쓰는 곳');
    expect(draftedQuestions(input)[1]).not.toContain('찌꺼기가 나오는 곳');
    const answered = { ...input, memos: [{ text: '사용지는 경기도 시흥시입니다. 작업일 기준 하루에 약 80kg 나옵니다. 우리 농장에 사용합니다.' }] };
    expect(draftedQuestions(answered).join(' ')).not.toMatch(/쓰실 건가요|몇 kg|시·군·구/);
  });

  it('질문과 부정은 확정 사실로 쓰지 않고 후속 메모의 취소가 이전 계획에 우선한다', () => {
    const asked = { ...record, message: record.message + ' 직접 발효하지 않습니다. 외부에 판매할 예정인가요?' };
    expect(draftedQuestions(asked)[0]).toContain('판매하실 계획인가요');
    const cancelled = { ...record, message: record.message + ' 외부에 판매할 예정입니다.', memos: [{ text: '판매 계획 취소.' }] };
    expect(draftedQuestions(cancelled)[0]).toContain('판매하실 계획인가요');
    const brief = buildConsultBrief(cancelled).flatMap((section) => section.lines).join(' ');
    expect(brief).not.toContain('외부 판매 계획');
    expect(brief).toContain('변경이나 취소');
    const processing = {
      ...record,
      message: record.message + ' 직접 발효할 예정입니다. 외부에 판매할 예정입니다.',
      memos: [{ text: '직접 발효하는 것은 아닙니다.' }],
    };
    const processingBrief = buildConsultBrief(processing).flatMap((section) => section.lines).join(' ');
    expect(processingBrief).not.toContain('직접 가공 계획이 언급됨');
    expect(processingBrief).toContain('외부 판매 계획');

  });

  it('발생량 정정 메모가 이전 수량을 무효화하면 작업일 발생량을 다시 확인한다', () => {
    const input = {
      ...record,
      message: record.message + ' 작업일 하루 3kg 나옵니다.',
      memos: [{ text: '하루 3kg이라는 말은 사실과 다릅니다.' }],
    };
    expect(draftedQuestions(input).join(' ')).toContain('작업하는 날 하루에');
    expect(buildConsultBrief(input).flatMap((section) => section.lines).join(' ')).not.toContain('작업일 하루 발생량이 적혀 있음');
  });

  it('퇴비 사용을 부정한 문의에는 재활용 질문을 적용하지 않는다', () => {
    const input = { ...record, message: '도토리 전분 잔재물은 퇴비로 사용하지 않고 폐기하려고 합니다.' };
    expect(buildReplyDraft(input).text).not.toContain('퇴비로 쓰는 데 필요한 절차');
    const cancelled = { ...record, memos: [{ text: '퇴비 재활용 계획을 취소했습니다. 폐기만 문의합니다.' }] };
    expect(buildReplyDraft(cancelled).text).not.toContain('퇴비로 쓰는 데 필요한 절차');
  });

  it('실제 없는 날짜와 미정 주소를 확정 답으로 취급하지 않는다', () => {
    const input = { ...record, message: '제출 기한: 2026-02-31. 사업장 주소: 시·군·구 미정.', deadlineReport: 'soon' };
    expect(draftedQuestions(input)[0]).toContain('통지서에 적힌 기한 날짜');
    expect(draftedQuestions(input).join(' ')).toContain('사업장 소재지');
  });

  it('다른 메모의 도토리 언급을 현재 잔재물에 섞지 않는다', () => {
    const input = { ...record, message: '콩 가공 찌꺼기로 퇴비를 만들려고 합니다.', memos: [{ text: '이전 통화에서 도토리 전분도 언급했지만 이번 원료와 무관합니다.' }] };
    expect(buildReplyDraft(input).text).toContain('가공하면서 나온 찌꺼기');
    expect(buildReplyDraft(input).text).not.toContain('도토리 전분');
  });

  it('일반 인허가 문의에서 명시한 주소와 진단에 있는 사업장 확보를 되묻지 않는다', () => {
    const input = {
      ...record, message: '사업장 소재지: 경기도 광명시. 음식점 영업신고를 하려고 합니다.',
      diagnosis: { domain: 'permit', answers: { 'permit-address': 'contracted' } },
    };
    expect(draftedQuestions(input).length).toBeLessThanOrEqual(3);
    expect(draftedQuestions(input).join(' ')).not.toMatch(/소재지|확보 여부|인허가 종류/);
  });
});
