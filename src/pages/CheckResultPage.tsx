import { office } from '../data/office';
import { Link, useParams } from 'react-router-dom';
import { findCheck } from '../data/checks';
import { diagnosisForm, diagnosisTopicSlug } from '../../api/_diagnosis-routing.mjs';
import { classifyAnswers, summarize, checkPath, LEVEL_LABEL, LEVEL_ORDER } from '../domain/diagnosis';
import { safeSessionSet } from '../lib/browserStorage';
import { readCheckProgress } from '../lib/checkProgress';
import { NotFoundPage } from './NotFoundPage';

export function CheckResultPage() {
  const { domain } = useParams();
  const definition = findCheck(domain);
  if (!definition) return <NotFoundPage />;

  const progress = readCheckProgress(definition);
  const path = progress ? checkPath(definition, progress.answers) : null;
  if (!path || !Object.keys(path.answers).length || path.questions.some((q) => !path.answers[q.id])) {
    const canResume = path && Object.keys(path.answers).length > 0;
    return (
      <div className="page-shell section narrow-page">
        <h1>진단 결과</h1>
        <p>{canResume ? '아직 답하지 않은 질문이 있어요. 이어서 답해 주세요.' : '진단을 먼저 진행해 주세요.'}</p>
        <Link className="button button--primary" to={`/check/${definition.domain}`}>{canResume ? '이어서 답하기' : '진단 시작'} →</Link>
      </div>
    );
  }
  const { answers } = path;
  const form = diagnosisForm(definition);
  const result = classifyAnswers(definition, answers);
  const summary = summarize(definition, result);
  const grouped = LEVEL_ORDER.map((level) => ({
    level,
    items: result.items.filter((i) => i.level === level),
  })).filter((g) => g.items.length > 0);

  // 상담 접수에 함께 전달할 진단 상세 (도메인·답변·등급별 개수)
  const diagnosisPayload = JSON.stringify({
    domain: definition.domain,
    form,
    answers,
    counts: summary.counts,
  });

  function saveDiagnosisForConsult() {
    safeSessionSet('consult:diagnosis', diagnosisPayload);
  }

  return (
    <div className="page-shell section narrow-page">
      <h1>진단 결과 — {definition.title}</h1>

      {summary.counts.urgent > 0 && (
        <section className="card level-urgent">
          <h2>지금 바로 확인이 필요합니다</h2>
          <p>
            날짜를 먼저 확인할 항목이 있습니다. 받은 문서나 공고에서 마감일과 담당자 연락처를 찾아보세요.{' '}
            {office.isOpen ? '상담 회신을 기다리지 마시고' : '이 사이트의 개업을 기다리지 마시고'} 국민권익위원회
            상담전화(국번 없이 110) 또는 관할 기관에 즉시 확인하세요.
          </p>
        </section>
      )}

      {grouped.map((group) => (
        <section key={group.level} className={`result-group level-${group.level}`}>
          <h2>{LEVEL_LABEL[group.level]} ({group.items.length})</h2>
          {group.items.map((item) => (
            <article className="card" key={item.questionId}>
              <h3>{item.questionText}</h3>
              <p className="answer">내 답변: {item.answerLabel}</p>
              <p className="result-note">{item.note}</p>
              {item.lawRef && <p className="law-ref">근거: {item.lawRef}</p>}
              <Link className="text-link result-edit" to={`/check/${definition.domain}?question=${item.questionId}`}
                aria-label={`답변 수정 — ${item.questionText}`}>
                답변 수정
              </Link>
            </article>
          ))}
        </section>
      ))}

      <p className="note">
        이 결과는 답변을 정리한 일반 정보이며, 처분·인용 여부에 대한 판단이나 법률 자문이 아닙니다.
        최종 판단은 관할 기관이 합니다.
      </p>

      <div className="button-row">
        <Link className="button button--accent" to={`/consult?topic=${diagnosisTopicSlug(definition.domain, answers)}`} onClick={saveDiagnosisForConsult}>
          상담 안내 보기 →
        </Link>
      </div>
    </div>
  );
}
