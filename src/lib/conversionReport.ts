// 관리 화면 주간·기간별 채널·글(utm_content)·캠페인(utm_campaign) 전환 성과 집계
// 개인 이름·연락처·이메일·사건 원문은 읽지도 출력하지도 않는다(비식별 통계).
import type { FunnelSummary, InquiryRecord } from './adminApi';
import { funnelSourceOf } from './funnel';
import {
  SOURCE_LABEL,
  buildFunnelView,
  conversionRate,
  periodDates,
} from './funnelStats';
import type { FunnelPeriod } from './funnelStats';

export interface SourceConversionRow {
  source: string;
  label: string;
  visits: number;
  diagnoses: number;
  inquiries: number;
  engaged: number;
  engagementRate: number | null;
}

export interface ContentConversionRow {
  content: string;
  source: string;
  sourceLabel: string;
  topics: string[];
  inquiries: number;
  engaged: number;
}

export interface CampaignConversionRow {
  campaign: string;
  source: string;
  sourceLabel: string;
  inquiries: number;
  engaged: number;
}

export interface TopicConversionRow {
  topic: string;
  inquiries: number;
  engaged: number;
}

export interface ConversionReport {
  days: FunnelPeriod;
  startDate: string;
  endDate: string;
  totalInquiries: number;
  totalEngaged: number;
  engagementRate: number | null;
  bySource: SourceConversionRow[];
  byContent: ContentConversionRow[];
  byCampaign: CampaignConversionRow[];
  byTopic: TopicConversionRow[];
}

/** ISO 시각을 한국 날짜(YYYY-MM-DD)로 바꾼다. 잘못된 값이면 null. */
export function kstDateOf(iso: string | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** 수임 또는 사건 전환 완료 여부를 판정한다. 로컬에서 '수임 안 됨'으로 종결된 건은 제외한다. */
export function isEngagedInquiry(item: InquiryRecord): boolean {
  if (
    item.localStatus === 'closed'
    && item.localCloseReason === 'not_engaged'
    && item.pipelineStage !== 'work_completed'
  ) {
    return false;
  }
  return (
    item.pipelineStage === 'retained'
    || item.pipelineStage === 'work_completed'
    || item.localStatus === 'engaged'
    || item.localStatus === 'case_created'
  );
}

function sourceBucketOf(item: InquiryRecord): string {
  return funnelSourceOf({
    source: item.attribution?.source ?? item.utmSource,
    medium: item.attribution?.medium,
  });
}

function cleanTag(value: string | undefined): string {
  return typeof value === 'string'
    ? value.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
    : '';
}

export function buildConversionReport(
  items: InquiryRecord[],
  funnel: FunnelSummary | null,
  days: FunnelPeriod,
  until: string,
): ConversionReport {
  const dates = periodDates(until, days);
  const dateSet = new Set(dates);
  const startDate = dates[0] ?? until;
  const endDate = dates[dates.length - 1] ?? until;

  // 문의 목록과 퍼널 조회·진단이 항상 같은 기준일(until) 창을 쓰도록 맞춘다.
  const funnelView = funnel ? buildFunnelView({ ...funnel, until }, days) : null;
  const visitsBySource = new Map<string, number>(funnelView?.bySource.landing_view ?? []);
  const diagnosesBySource = new Map<string, number>(funnelView?.bySource.diagnosis_complete ?? []);

  const sourceMap = new Map<string, { inquiries: number; engaged: number }>();
  const contentMap = new Map<string, {
    content: string;
    source: string;
    topics: Set<string>;
    inquiries: number;
    engaged: number;
  }>();
  const campaignMap = new Map<string, {
    campaign: string;
    source: string;
    inquiries: number;
    engaged: number;
  }>();
  const topicMap = new Map<string, { inquiries: number; engaged: number }>();

  let totalInquiries = 0;
  let totalEngaged = 0;

  for (const item of items) {
    const kstDate = kstDateOf(item.receivedAt);
    if (!kstDate || !dateSet.has(kstDate)) continue;

    const engaged = isEngagedInquiry(item) ? 1 : 0;
    totalInquiries += 1;
    totalEngaged += engaged;

    const source = sourceBucketOf(item);
    const src = sourceMap.get(source) ?? { inquiries: 0, engaged: 0 };
    src.inquiries += 1;
    src.engaged += engaged;
    sourceMap.set(source, src);

    const topic = cleanTag(item.topic) || '미분류';
    const top = topicMap.get(topic) ?? { inquiries: 0, engaged: 0 };
    top.inquiries += 1;
    top.engaged += engaged;
    topicMap.set(topic, top);

    const content = cleanTag(item.attribution?.content);
    if (content) {
      const key = `${source}::${content.toLowerCase()}`;
      const row = contentMap.get(key) ?? {
        content,
        source,
        topics: new Set<string>(),
        inquiries: 0,
        engaged: 0,
      };
      row.topics.add(topic);
      row.inquiries += 1;
      row.engaged += engaged;
      contentMap.set(key, row);
    }

    const campaign = cleanTag(item.attribution?.campaign);
    if (campaign) {
      const key = `${source}::${campaign.toLowerCase()}`;
      const row = campaignMap.get(key) ?? {
        campaign,
        source,
        inquiries: 0,
        engaged: 0,
      };
      row.inquiries += 1;
      row.engaged += engaged;
      campaignMap.set(key, row);
    }
  }

  // 퍼널에 방문·진단만 있고 아직 문의가 0건인 출처도 함께 보여 비교할 수 있게 한다.
  const allSources = new Set<string>([
    ...sourceMap.keys(),
    ...visitsBySource.keys(),
    ...diagnosesBySource.keys(),
  ]);

  const bySource: SourceConversionRow[] = [...allSources]
    .map((source) => {
      const counts = sourceMap.get(source) ?? { inquiries: 0, engaged: 0 };
      const visits = visitsBySource.get(source) ?? 0;
      const diagnoses = diagnosesBySource.get(source) ?? 0;
      return {
        source,
        label: SOURCE_LABEL[source] ?? source,
        visits,
        diagnoses,
        inquiries: counts.inquiries,
        engaged: counts.engaged,
        engagementRate: conversionRate(counts.inquiries, counts.engaged),
      };
    })
    .filter((row) => row.inquiries > 0 || row.diagnoses > 0 || row.visits > 0)
    .sort(
      (a, b) =>
        b.inquiries - a.inquiries
        || b.engaged - a.engaged
        || b.diagnoses - a.diagnoses
        || b.visits - a.visits
        || a.source.localeCompare(b.source),
    );

  const byContent: ContentConversionRow[] = [...contentMap.values()]
    .map((row) => ({
      content: row.content,
      source: row.source,
      sourceLabel: SOURCE_LABEL[row.source] ?? row.source,
      topics: [...row.topics].sort((a, b) => a.localeCompare(b)),
      inquiries: row.inquiries,
      engaged: row.engaged,
    }))
    .sort(
      (a, b) =>
        b.engaged - a.engaged
        || b.inquiries - a.inquiries
        || a.content.localeCompare(b.content),
    )
    .slice(0, 10);

  const byCampaign: CampaignConversionRow[] = [...campaignMap.values()]
    .map((row) => ({
      campaign: row.campaign,
      source: row.source,
      sourceLabel: SOURCE_LABEL[row.source] ?? row.source,
      inquiries: row.inquiries,
      engaged: row.engaged,
    }))
    .sort(
      (a, b) =>
        b.engaged - a.engaged
        || b.inquiries - a.inquiries
        || a.campaign.localeCompare(b.campaign),
    )
    .slice(0, 10);

  const byTopic: TopicConversionRow[] = [...topicMap.entries()]
    .map(([topic, counts]) => ({
      topic,
      inquiries: counts.inquiries,
      engaged: counts.engaged,
    }))
    .sort((a, b) => b.inquiries - a.inquiries || b.engaged - a.engaged || a.topic.localeCompare(b.topic));

  return {
    days,
    startDate,
    endDate,
    totalInquiries,
    totalEngaged,
    engagementRate: conversionRate(totalInquiries, totalEngaged),
    bySource,
    byContent,
    byCampaign,
    byTopic,
  };
}

/** 다음 주 블로그 소재 기획·광고 예산 점검용 비식별 요약 텍스트를 만든다. */
export function formatWeeklyFeedbackText(report: ConversionReport): string {
  const lines: string[] = [
    `[정명 행정사사무소 최근 ${report.days}일 전환·콘텐츠 점검] (${report.startDate} ~ ${report.endDate})`,
    `전체 문의 ${report.totalInquiries}건 · 수임 ${report.totalEngaged}건${report.engagementRate === null ? '' : ` (${report.engagementRate}%)`}`,
    '',
    '■ 유입 채널별 현황',
  ];

  if (report.bySource.length === 0) {
    lines.push('- 기록 없음');
  } else {
    for (const row of report.bySource) {
      const rate = row.engagementRate === null ? '' : `, 수임률 ${row.engagementRate}%`;
      lines.push(`- ${row.label}: 문의 ${row.inquiries}건 · 수임 ${row.engaged}건${rate} (설명 조회 ${row.visits} · 진단 완료 ${row.diagnoses})`);
    }
  }

  lines.push('', '■ 상담을 만든 글·소재 (utm_content TOP)');
  if (report.byContent.length === 0) {
    lines.push('- 아직 글 식별값(utm_content)이 붙은 문의가 없습니다.');
  } else {
    for (const row of report.byContent) {
      lines.push(`- ${row.content} [${row.sourceLabel} / ${row.topics.join(', ')}]: 문의 ${row.inquiries}건 · 수임 ${row.engaged}건`);
    }
  }

  if (report.byCampaign.length > 0) {
    lines.push('', '■ 캠페인별 현황 (utm_campaign)');
    for (const row of report.byCampaign) {
      lines.push(`- ${row.campaign} [${row.sourceLabel}]: 문의 ${row.inquiries}건 · 수임 ${row.engaged}건`);
    }
  }

  lines.push('', '■ 분야별 현황');
  if (report.byTopic.length === 0) {
    lines.push('- 기록 없음');
  } else {
    for (const row of report.byTopic) {
      lines.push(`- ${row.topic}: 문의 ${row.inquiries}건 · 수임 ${row.engaged}건`);
    }
  }

  lines.push('', '※ 개인 식별정보를 제외한 통계 요약입니다. 문의가 발생한 글 주제와 캠페인을 다음 주 블로그 기획·광고 점검에 반영하세요.');
  return lines.join('\n');
}
