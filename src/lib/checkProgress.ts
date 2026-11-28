import { diagnosisForm } from '../../api/_diagnosis-routing.mjs';
import type { Answers } from '../domain/diagnosis';
import type { CheckDefinition } from '../types/content';
import { removeStorage, safeSessionGet, safeSessionSet } from './browserStorage';

interface CheckProgress {
  answers: Answers;
  questionId?: string;
  completed: boolean;
}

export function readCheckProgress(definition: CheckDefinition): CheckProgress | null {
  const raw = safeSessionGet(`check:${definition.domain}`);
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw) as Partial<CheckProgress> & { form?: string };
    if (saved?.form !== diagnosisForm(definition) || !saved.answers
      || typeof saved.answers !== 'object' || Array.isArray(saved.answers)) return null;

    // 이전 저장 형식에는 완료한 답변만 들어 있었다.
    return {
      answers: saved.answers,
      questionId: typeof saved.questionId === 'string' ? saved.questionId : undefined,
      completed: saved.completed ?? true,
    };
  } catch {
    return null;
  }
}

export function saveCheckProgress(definition: CheckDefinition, progress: CheckProgress) {
  safeSessionSet(`check:${definition.domain}`, JSON.stringify({ form: diagnosisForm(definition), ...progress }));
}

export function clearCheckProgress(definition: CheckDefinition) {
  removeStorage('sessionStorage', `check:${definition.domain}`);
}

/** 수정하기 전 답변이 새 상담에 붙는 일을 막는다. 다른 분야의 사전 점검은 유지한다. */
export function clearLinkedCheck(definition: CheckDefinition) {
  const raw = safeSessionGet('consult:diagnosis');
  if (!raw) return;
  try {
    if (JSON.parse(raw)?.domain === definition.domain) removeStorage('sessionStorage', 'consult:diagnosis');
  } catch {
    // 손상된 상담 연결값은 상담 화면에서 무시한다.
  }
}
