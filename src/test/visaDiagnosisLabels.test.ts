import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildInquiryContract } from '../lib/inquiryContract';
import { describeVisaDiagnosisAnswer } from '../data/visaDiagnosisLabels';

describe('관리자용 비자 진단 문항 표시', () => {
  it('개발자 ID를 사람이 읽을 한국어 문항·답변으로 바꾼다', () => {
    expect(describeVisaDiagnosisAnswer('e7Contract', 'partial')).toEqual({
      question: 'E-7 고용계약·업무 설명',
      answer: '일부 준비·확인',
    });
  });

  it('새 규격 값은 원 ID를 잃지 않고 대체 표시한다', () => {
    expect(describeVisaDiagnosisAnswer('futureQuestion', 'futureAnswer')).toEqual({
      question: 'futureQuestion',
      answer: 'futureAnswer',
    });
  });
});

describe('비자 진단 문항·답 라벨 완전성 (api/_visa-handoff-contract.json 대조)', () => {
  const handoff = JSON.parse(
    readFileSync(join(__dirname, '../../api/_visa-handoff-contract.json'), 'utf8'),
  ) as { questions: Record<string, Record<string, string[]>> };
  const labels = buildInquiryContract().visaDiagnosisLabels;

  it('모든 비자 문항 ID와 선택지 값에 관리자용 라벨이 있다(빠진 목록을 그대로 보여 준다)', () => {
    const missing: string[] = [];
    for (const [visa, questions] of Object.entries(handoff.questions)) {
      for (const [questionId, values] of Object.entries(questions)) {
        if (!labels.questions[questionId as keyof typeof labels.questions]) missing.push(`${visa}.${questionId} (문항)`);
        for (const value of values) {
          if (!labels.answers[value as keyof typeof labels.answers]) missing.push(`${visa}.${questionId}=${value} (답)`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
