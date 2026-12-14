// 관리 화면 "채널·글별 전환 피드백" — 실제 문의·수임이 나온 채널·utm_content·캠페인 집계와 다음 주 기획용 복사.
import { useMemo, useState } from 'react';
import type { FunnelSummary, InquiryRecord } from '../lib/adminApi';
import { FUNNEL_PERIODS } from '../lib/funnelStats';
import type { FunnelPeriod } from '../lib/funnelStats';
import { buildConversionReport, formatWeeklyFeedbackText } from '../lib/conversionReport';

interface AdminConversionReportProps {
  items: InquiryRecord[];
  funnel: FunnelSummary | null;
  until: string;
  copiedKey: string | null;
  onCopy: (key: string, text: string) => Promise<boolean>;
}

export function AdminConversionReport({
  items,
  funnel,
  until,
  copiedKey,
  onCopy,
}: AdminConversionReportProps) {
  const [period, setPeriod] = useState<FunnelPeriod>(30);
  const [copyFailed, setCopyFailed] = useState(false);
  const report = useMemo(
    () => buildConversionReport(items, funnel, period, until),
    [items, funnel, period, until],
  );
  const summaryText = useMemo(() => formatWeeklyFeedbackText(report), [report]);
  const copyKey = `conversion-report-${period}`;
  const isCopied = copiedKey === copyKey && !copyFailed;

  async function handleCopyReport() {
    const ok = await onCopy(copyKey, summaryText);
    setCopyFailed(!ok);
  }

  return (
    <section aria-labelledby="conversion-report">
      <h2 id="conversion-report">채널·글별 전환 피드백 ({period}일)</h2>
      <p className="note">
        실제 문의와 수임(수임 확정·완료·사건 전환)이 어떤 유입 채널과 블로그 글(utm_content)·광고 캠페인에서 나왔는지 집계합니다.
        개인 이름·연락처는 포함하지 않습니다.
      </p>

      <div className="admin-actions" role="group" aria-label="전환 피드백 기간">
        {FUNNEL_PERIODS.map((days) => (
          <button
            key={days}
            className={`button ${period === days ? 'button--primary' : ''}`}
            type="button"
            aria-pressed={period === days}
            onClick={() => {
              setPeriod(days);
              setCopyFailed(false);
            }}
          >
            최근 {days}일
          </button>
        ))}
        <button
          className="button button--ghost"
          type="button"
          onClick={() => { void handleCopyReport(); }}
        >
          {isCopied ? '주간 기획용 요약 복사됨' : '다음 주 블로그·광고 점검용 요약 복사'}
        </button>
      </div>

      <p className="note" role="status" aria-live="polite">
        {isCopied
          ? '비식별 전환 요약을 클립보드에 복사했습니다. 주간 블로그 기획이나 광고 점검에 붙여 넣으세요.'
          : copyFailed
            ? '자동 복사에 실패했습니다. 아래 요약 상자에서 직접 선택해 복사해 주세요.'
            : ''}
      </p>

      {copyFailed && (
        <div className="card admin-item">
          <label>
            비식별 전환 요약 (직접 복사)
            <textarea rows={10} readOnly value={summaryText} />
          </label>
        </div>
      )}

      <p className="note">
        기간: {report.startDate} ~ {report.endDate} · 문의 <strong>{report.totalInquiries}건</strong> · 수임{' '}
        <strong>{report.totalEngaged}건</strong>
        {report.engagementRate !== null && <> (수임률 {report.engagementRate}%)</>}
      </p>

      <div className="grid-2">
        <article className="card">
          <h3>유입 채널별 문의·수임</h3>
          {report.bySource.length === 0 ? (
            <p className="note">이 기간 기록이 없습니다.</p>
          ) : (
            <ul className="admin-stat-list">
              {report.bySource.map((row) => (
                <li key={row.source}>
                  <strong>{row.label}</strong>: 문의 {row.inquiries}건 · 수임 {row.engaged}건
                  {row.engagementRate !== null && ` (${row.engagementRate}%)`}
                  {(row.visits > 0 || row.diagnoses > 0) && (
                    <span className="note"> · 조회 {row.visits} / 진단완료 {row.diagnoses}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </article>

        <article className="card">
          <h3>상담을 만든 글·소재 (utm_content 상위 10개)</h3>
          {report.byContent.length === 0 ? (
            <p className="note">글 식별값(utm_content)이 붙은 문의가 아직 없습니다.</p>
          ) : (
            <ul className="admin-stat-list">
              {report.byContent.map((row) => (
                <li key={`${row.source}::${row.content.toLowerCase()}`}>
                  <strong>{row.content}</strong> ({row.sourceLabel} · {row.topics.join(', ')}): 문의 {row.inquiries}건 · 수임 {row.engaged}건
                </li>
              ))}
            </ul>
          )}
        </article>

        <article className="card">
          <h3>캠페인별 실적 (utm_campaign 상위 10개)</h3>
          {report.byCampaign.length === 0 ? (
            <p className="note">캠페인 값이 붙은 문의가 아직 없습니다. 광고나 기획 시리즈 운영 시 자동으로 잡힙니다.</p>
          ) : (
            <ul className="admin-stat-list">
              {report.byCampaign.map((row) => (
                <li key={`${row.source}::${row.campaign.toLowerCase()}`}>
                  <strong>{row.campaign}</strong> ({row.sourceLabel}): 문의 {row.inquiries}건 · 수임 {row.engaged}건
                </li>
              ))}
            </ul>
          )}
        </article>

        <article className="card">
          <h3>분야별 문의·수임</h3>
          {report.byTopic.length === 0 ? (
            <p className="note">이 기간 접수된 문의가 없습니다.</p>
          ) : (
            <ul className="admin-stat-list">
              {report.byTopic.map((row) => (
                <li key={row.topic}>
                  <strong>{row.topic}</strong>: 문의 {row.inquiries}건 · 수임 {row.engaged}건
                </li>
              ))}
            </ul>
          )}
        </article>
      </div>
    </section>
  );
}
