import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { checkPath } from '../domain/diagnosis';
import type { CheckDefinition } from '../types/content';
import { findCheck } from '../data/checks';
import { clearCheckProgress, clearLinkedCheck, readCheckProgress, saveCheckProgress } from '../lib/checkProgress';
import { Breadcrumbs } from '../components/Breadcrumbs';
import { NotFoundPage } from './NotFoundPage';
import { trackFunnelEvent } from '../lib/funnel';

export function CheckPage() {
  const { domain } = useParams();
  const definition = findCheck(domain);
  return definition ? <Questionnaire key={definition.domain} definition={definition} /> : <NotFoundPage />;
}

function Questionnaire({ definition }: { definition: CheckDefinition }) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const editing = searchParams.has('question');
  const [saved] = useState(() => readCheckProgress(definition));
  const legend = useRef<HTMLLegendElement>(null);
  const [progress, setProgress] = useState(() => {
    const { questions, answers } = checkPath(definition, saved?.answers ?? {});
    const questionId = searchParams.get('question') ?? saved?.questionId;
    const current = questions.find((question) => question.id === questionId) ?? questions[0];
    return { answers, questionId: current.id, completed: saved?.completed ?? false };
  });
  const path = checkPath(definition, progress.answers);
  const index = path.questions.findIndex((question) => question.id === progress.questionId);
  const question = path.questions[index];
  const previousIndex = useRef(index);

  useEffect(() => {
    if (!editing && previousIndex.current === index) return;
    previousIndex.current = index;
    // 질문을 바로 열면 공통 화면의 본문 초점 이동이 끝난 뒤 제목으로 옮긴다.
    const frame = window.requestAnimationFrame(() => legend.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [editing, index]);

  const eventPath = `/check/${definition.domain}`;
  useEffect(() => {
    if (saved) return;
    void trackFunnelEvent({
      event: 'diagnosis_start',
      domain: definition.domain,
      path: eventPath,
    });
  }, [definition.domain, eventPath, saved]);

  const { answers } = path;
  const total = path.questions.length;
  const pendingBranch = definition.questions.some((item) => item.showWhen && Object.keys(item.showWhen)
    .some((id) => !answers[id] && path.questions.some((visible) => visible.id === id)));
  const selected = answers[question.id];
  const isLast = index === total - 1;

  const unanswered = path.questions.find((item) => !answers[item.id]);
  const nextLabel = editing || isLast
    ? unanswered && unanswered.id !== question.id ? '남은 질문 답하기' : '결과 보기'
    : '다음';

  function update(next: typeof progress) {
    setProgress(next);
    saveCheckProgress(definition, next);
  }

  function goTo(questionId: string) {
    update({ ...progress, questionId });
    if (editing) setSearchParams({ question: questionId }, { replace: true });
  }

  function select(optionId: string) {
    const next = checkPath(definition, { ...answers, [question.id]: optionId });
    clearLinkedCheck(definition);
    update({ ...progress, answers: next.answers });
  }

  function restart() {
    clearCheckProgress(definition);
    clearLinkedCheck(definition);
    setProgress({ answers: {}, questionId: definition.questions[0].id, completed: false });
    if (editing) setSearchParams({}, { replace: true });
    legend.current?.focus();
    void trackFunnelEvent({ event: 'diagnosis_start', domain: definition.domain, path: eventPath });
  }

  function goNext() {
    if (!selected) return;
    if (!editing && !isLast) {
      goTo(path.questions[index + 1].id);
      return;
    }
    if (unanswered) {
      goTo(unanswered.id);
      return;
    }
    saveCheckProgress(definition, { answers, completed: true });
    if (!progress.completed) {
      void trackFunnelEvent({ event: 'diagnosis_complete', domain: definition.domain, path: eventPath });
    }
    navigate(`${eventPath}/result`);
  }

  return (
    <div className="page-shell section narrow-page">
      <Breadcrumbs parents={[{ name: '셀프 진단', to: '/check' }]} current={definition.title} />
      <h1>{definition.title}</h1>
      <p className="question-position">{index + 1}번째 질문 <span>{pendingBranch ? '답변에 따라 질문 수가 달라져요' : `전체 ${total}문항`}</span></p>
      <div
        role="progressbar"
        aria-valuemin={1}
        aria-valuemax={total}
        aria-valuenow={index + 1}
        aria-label={pendingBranch ? `진행 중, ${index + 1}번째 질문` : `전체 ${total}문항 중 ${index + 1}번째`}
        className="progress"
      >
        <span style={{ width: `${((index + 1) / total) * 100}%` }} />
      </div>

      <fieldset className="question-card card" aria-describedby={question.help ? "question-help" : undefined}>
        <legend ref={legend} tabIndex={-1}>{question.text}</legend>
        {question.help && <p id="question-help" className="question-help">{question.help}</p>}
        {question.options.map((option) => (
          <label key={option.id} className="option-row">
            <input
              type="radio"
              name={question.id}
              value={option.id}
              checked={selected === option.id}
              onChange={() => select(option.id)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </fieldset>

      <div className="button-row">
        <button className="button button--ghost" disabled={index === 0} onClick={() => goTo(path.questions[index - 1].id)}>
          이전
        </button>
        <button className="button button--primary" disabled={!selected} onClick={goNext}>
          {nextLabel}
        </button>
        {Object.keys(answers).length > 0 && (
          <button className="button button--ghost" type="button" onClick={restart}>처음부터 다시 답하기</button>
        )}
      </div>
    </div>
  );
}
