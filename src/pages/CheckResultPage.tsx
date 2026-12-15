import { useEffect, useRef, useState } from 'react';
import { office } from '../data/office';
import { Link, useParams } from 'react-router-dom';
import { findCheck } from '../data/checks';
import { diagnosisForm, diagnosisTopicSlug } from '../../api/_diagnosis-routing.mjs';
import {
  classifyAnswers,
  summarize,
  checkPath,
  LEVEL_LABEL,
  LEVEL_ORDER,
  type ResultItem,
} from '../domain/diagnosis';
import { safeSessionSet } from '../lib/browserStorage';
import { trackContactClick } from '../lib/funnel';
import { SITE_URL } from '../lib/pageMeta';
import { NotFoundPage } from './NotFoundPage';
import { readCheckProgress } from '../lib/checkProgress';

interface GroupedItems {
  level: (typeof LEVEL_ORDER)[number];
  items: ResultItem[];
}

function buildChecklistText(
  title: string,
  grouped: GroupedItems[],
  consultPath: string,
): string {
  const lines: string[] = [
    `[정명 행정사사무소 3분 셀프 진단 결과] ${title}`,
    '',
  ];
  for (const group of grouped) {
    lines.push(`■ ${LEVEL_LABEL[group.level]} (${group.items.length})`);
    for (const item of group.items) {
      lines.push(`- ${item.questionText}`);
      lines.push(`  내 답변: ${item.answerLabel}`);
      lines.push(`  확인 사항: ${item.note}`);
      if (item.lawRef) lines.push(`  근거: ${item.lawRef}`);
    }
    lines.push('');
  }
  lines.push('--- 정명 행정사사무소 문의 안내 ---');
  if (office.isOpen && office.email) lines.push(`이메일(서류 첨부 가능): ${office.email}`);
  if (office.isOpen && office.kakaoChannelUrl) lines.push(`카카오톡 채널: ${office.kakaoChannelUrl}`);
  lines.push(`온라인 상담 신청: ${SITE_URL}${consultPath}`);
  if (office.isOpen) {
    const channels = ['온라인', office.kakaoChannelUrl ? '카카오톡' : '', office.email ? '이메일' : ''].filter(Boolean).join('·');
    lines.push(`※ 전화 문의는 별도로 받지 않으며, ${channels}${channels.endsWith('이메일') ? '로' : '으로'} 문의해 주세요.`);
  }
  lines.push('※ 이 결과는 일반 정보이며 최종 판단은 관할 기관이 합니다.');
  return lines.join('\n');
}

function buildMailtoHref(
  email: string,
  title: string,
  grouped: GroupedItems[],
): string {
  const MAX_MAILTO_LENGTH = 1800;
  const CRLF = '\r\n';
  const TRUNCATE_MORE = '… (나머지는 복사 버튼으로 붙여 넣어 주세요)';
  const TRUNCATE_EMPTY = '※ 상세 항목은 복사 버튼으로 붙여 넣어 주세요.';
  const subject = `[정명 행정사사무소] ${title} 진단 문의`;
  const prefix = `mailto:${email}?subject=${encodeURIComponent(subject)}&body=`;
  const summaryLine = grouped.map((g) => `${LEVEL_LABEL[g.level]} ${g.items.length}건`).join(' / ');
  const headerLines = [`[${title} 진단 요약]`, summaryLine];
  const footerLines = ['', '성함·연락처·기한을 함께 적어 주세요(민감정보 가림).'];

  const candidateItemLines: string[] = [];
  for (const group of grouped) {
    for (const item of group.items) {
      candidateItemLines.push(`· [${LEVEL_LABEL[group.level]}] ${item.questionText}: ${item.answerLabel}`);
    }
  }

  const chosenItems: string[] = [];
  let truncated = false;
  for (let i = 0; i < candidateItemLines.length; i += 1) {
    const nextItems = [...chosenItems, candidateItemLines[i]];
    const hasMore = i < candidateItemLines.length - 1;
    const candidateLines = [
      ...headerLines,
      '',
      ...nextItems,
      ...(hasMore ? [TRUNCATE_MORE] : []),
      ...footerLines,
    ];
    if ((prefix + encodeURIComponent(candidateLines.join(CRLF))).length > MAX_MAILTO_LENGTH) {
      truncated = true;
      break;
    }
    chosenItems.push(candidateItemLines[i]);
  }

  const bodyLines = chosenItems.length > 0
    ? [...headerLines, '', ...chosenItems, ...(truncated ? [TRUNCATE_MORE] : []), ...footerLines]
    : [...headerLines, ...(truncated ? ['', TRUNCATE_EMPTY] : []), ...footerLines];
  const fullHref = prefix + encodeURIComponent(bodyLines.join(CRLF));
  if (fullHref.length <= MAX_MAILTO_LENGTH) return fullHref;
  const fallbackHref = prefix + encodeURIComponent([...headerLines, ...footerLines].join(CRLF));
  return fallbackHref.length <= MAX_MAILTO_LENGTH ? fallbackHref : `mailto:${email}?subject=${encodeURIComponent(subject)}`;
}

export function CheckResultPage() {
  const { domain } = useParams();
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(copyTimer.current), []);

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
        <Link className="button button--primary" to={`/check/${definition.domain}`}>{canResume ? '이어서 답하기' : '진단 시작'}</Link>
      </div>
    );
  }
  const { answers } = path;
  const form = diagnosisForm(definition);
  const result = classifyAnswers(definition, answers);
  const summary = summarize(definition, result);
  const grouped: GroupedItems[] = LEVEL_ORDER.map((level) => ({
    level,
    items: result.items.filter((i) => i.level === level),
  })).filter((g) => g.items.length > 0);

  const topicSlug = diagnosisTopicSlug(definition.domain, answers);
  const isUrgent = summary.counts.urgent > 0;
  const consultPath = `/consult?topic=${topicSlug}${isUrgent ? '&priority=urgent' : ''}`;
  const checklistText = buildChecklistText(definition.title, grouped, consultPath);
  const kakaoUrl = office.isOpen ? office.kakaoChannelUrl : null;
  const mailtoHref = office.isOpen && office.email
    ? buildMailtoHref(office.email, definition.title, grouped)
    : null;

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

  function copyWithTextareaFallback(text: string): boolean {
    if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false;
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('aria-hidden', 'true');
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.left = '0';
    area.style.opacity = '0';
    area.style.fontSize = '16px';
    document.body.appendChild(area);
    let ok = false;
    try {
      area.focus({ preventScroll: true });
      area.select();
      area.setSelectionRange(0, text.length);
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    } finally {
      document.body.removeChild(area);
      active?.focus({ preventScroll: true });
    }
    return ok;
  }

  async function handleCopyChecklist() {
    let ok = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(checklistText);
        ok = true;
      } catch {
        ok = copyWithTextareaFallback(checklistText);
      }
    } else {
      ok = copyWithTextareaFallback(checklistText);
    }
    setCopyStatus(ok ? 'copied' : 'failed');
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopyStatus('idle'), 3000);
  }

  function handlePrintChecklist() {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  }

  return (
    <div className="page-shell section narrow-page">
      <h1>진단 결과 — {definition.title}</h1>

      {isUrgent && (
        <section className="card level-urgent">
          <h2>지금 바로 확인이 필요합니다</h2>
          {office.isOpen ? (
            <>
              <p>
                법정 기한이나 마감일을 먼저 확인해야 하는 항목이 있습니다.{' '}
                {kakaoUrl && (
                  <a href={kakaoUrl} target="_blank" rel="noopener noreferrer">카카오톡 채널</a>
                )}
                {mailtoHref && office.email && (
                  <>
                    {kakaoUrl ? '이나 ' : ''}
                    이메일(
                    <a
                      href={mailtoHref}
                      onClick={() => trackContactClick('email', definition.domain)}
                    >
                      {office.email}
                    </a>
                    )
                  </>
                )}
                {(kakaoUrl || mailtoHref) ? '로 바로 연락하시거나 ' : ''}
                아래 <strong>무료 첫 안내·상담 신청</strong>으로 접수해 주시면 기한과 대응 여부부터 우선 확인해 드립니다.
              </p>
              <p className="note">
                전화 문의는 별도로 받지 않습니다. 공적 기관의 즉시 안내가 필요한 경우 국민권익위원회 상담전화(국번 없이 110) 또는 관할 기관에서도 확인하실 수 있습니다.
              </p>
            </>
          ) : (
            <p>
              날짜를 먼저 확인할 항목이 있습니다. 받은 문서나 공고에서 마감일과 담당자 연락처를 찾아보세요.{' '}
              이 사이트의 개업을 기다리지 마시고 국민권익위원회 상담전화(국번 없이 110) 또는 관할 기관에 즉시 확인하세요.
            </p>
          )}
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
              <Link className="text-link result-edit no-print" to={`/check/${definition.domain}?question=${item.questionId}`}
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

      <section className="card result-cta no-print" aria-labelledby="result-next-action">
        <h2 id="result-next-action">다음 단계로 바로 이어가세요</h2>
        <p className="note">
          온라인 상담 신청을 누르시면 방금 답하신 진단 항목을 상담 화면으로 이어갈 수 있습니다.
          {office.isOpen && office.email && (
            <> 서류 사진이나 통지서 사본을 함께 보내시려면 주민등록번호 등 민감정보를 가려 이메일({office.email})로 문의하실 수 있습니다.</>
          )}
        </p>
        <div className="button-row">
          <Link className="button button--accent" to={consultPath} onClick={saveDiagnosisForConsult}>
            {office.isOpen ? '이 진단 결과로 무료 첫 안내·상담 신청' : '상담 안내 보기'}
          </Link>
          {kakaoUrl && (
            <a className="button button--primary" href={kakaoUrl} target="_blank" rel="noopener noreferrer">
              카카오톡으로 바로 문의
            </a>
          )}
          {mailtoHref && (
            <a
              className="button button--ghost"
              href={mailtoHref}
              onClick={() => trackContactClick('email', definition.domain)}
            >
              이메일로 진단 결과 보내기
            </a>
          )}
        </div>
        <div className="result-tools" aria-label="진단 결과 보관">
          <button
            className="button button--ghost"
            type="button"
            onClick={() => { void handleCopyChecklist(); }}
          >
            {copyStatus === 'copied' ? '복사했습니다' : '진단 체크리스트 복사'}
          </button>
          <button
            className="button button--ghost"
            type="button"
            onClick={handlePrintChecklist}
          >
            인쇄 · PDF 저장
          </button>
        </div>
        <p className="note result-copy-status" role="status" aria-live="polite">
          {copyStatus === 'copied'
            ? '진단 체크리스트를 클립보드에 복사했습니다. 카카오톡이나 이메일에 바로 붙여 넣으실 수 있습니다.'
            : copyStatus === 'failed'
              ? '자동 복사에 실패했습니다. 화면을 직접 선택해 복사하거나 인쇄 · PDF 저장을 이용해 주세요.'
              : ''}
        </p>
      </section>

      <section className="print-only" aria-label="사무소 연락처 인쇄 안내">
        <h2>정명(正明) 행정사사무소 문의 안내</h2>
        <p>
          {office.isOpen && office.email && <>이메일(서류 첨부): {office.email} | </>}
          {kakaoUrl && <>카카오톡 채널: {kakaoUrl} | </>}
          온라인 상담: {SITE_URL}{consultPath}
        </p>
        {office.isOpen && (
          <p>
            전화 문의는 별도로 받지 않으며,{' '}
            {(() => {
              const channels = ['온라인', kakaoUrl ? '카카오톡' : '', office.email ? '이메일' : ''].filter(Boolean).join('·');
              return `${channels}${channels.endsWith('이메일') ? '로' : '으로'}`;
            })()} 문의해 주세요.
          </p>
        )}
        {office.address && <p>오시는 길: {office.address}</p>}
      </section>
    </div>
  );
}
