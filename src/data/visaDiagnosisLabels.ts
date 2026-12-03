import contract from '../../api/_inquiry-contract.json';

// 관리자용 라벨의 원본은 api/_inquiry-contract.json의 visaDiagnosisLabels다(PC 대기함도 같은 사본을 쓴다).
const QUESTION_LABELS: Record<string, string> = contract.visaDiagnosisLabels.questions;
const ANSWER_LABELS: Record<string, string> = contract.visaDiagnosisLabels.answers;

export function describeVisaDiagnosisAnswer(
  questionId: string,
  answerId: string,
): { question: string; answer: string } {
  return {
    question: QUESTION_LABELS[questionId] ?? questionId,
    answer: ANSWER_LABELS[answerId] ?? answerId,
  };
}
