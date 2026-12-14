import { describe, expect, it } from 'vitest';
import type { FunnelSummary, InquiryRecord } from '../lib/adminApi';
import {
  buildConversionReport,
  formatWeeklyFeedbackText,
  isEngagedInquiry,
  kstDateOf,
} from '../lib/conversionReport';

function makeItem(overrides: Partial<InquiryRecord>): InquiryRecord {
  return {
    id: 'JM-20261214-AA01',
    receivedAt: '2026-12-14T02:00:00.000Z', // 2026-12-14 11:00 KST
    topic: '토지개발·보상',
    status: 'new',
    name: '김민수',
    phone: '010-1234-5678',
    email: 'secret@example.com',
    message: '개인 사건 원문 내용',
    ...overrides,
  };
}

describe('conversionReport — 채널·글·캠페인 전환 피드백 집계', () => {
  it('UTC 시각을 한국 날짜(KST)로 정확히 변환한다', () => {
    // 2026-12-13T16:00:00Z = 2026-12-14 01:00 KST
    expect(kstDateOf('2026-12-13T16:00:00.000Z')).toBe('2026-12-14');
    expect(kstDateOf('not-a-date')).toBeNull();
    expect(kstDateOf(undefined)).toBeNull();
  });

  it('수임 여부를 pipelineStage와 localStatus 양쪽 기준으로 판정하되 수임 안 됨 종결은 제외한다', () => {
    expect(isEngagedInquiry(makeItem({ pipelineStage: 'retained' }))).toBe(true);
    expect(isEngagedInquiry(makeItem({ pipelineStage: 'work_completed' }))).toBe(true);
    expect(isEngagedInquiry(makeItem({ localStatus: 'engaged' }))).toBe(true);
    expect(isEngagedInquiry(makeItem({ localStatus: 'case_created' }))).toBe(true);
    expect(isEngagedInquiry(makeItem({ pipelineStage: 'qualified', localStatus: 'replied' }))).toBe(false);
    expect(isEngagedInquiry(makeItem({
      pipelineStage: 'retained',
      localStatus: 'closed',
      localCloseReason: 'not_engaged',
    }))).toBe(false);
  });

  it('funnel.until이 달라도 until 기준일로 통일하고, 대소문자·개행 UTM과 파기(purged) 건을 안전하게 집계한다', () => {
    const items: InquiryRecord[] = [
      makeItem({
        id: 'JM-20261214-0010',
        receivedAt: '2026-12-14T01:00:00.000Z',
        attribution: { source: 'instagram', campaign: 'Meta_Visa_EN\r\n', content: 'En_Visa_V1\nLine2' },
      }),
      makeItem({
        id: 'JM-20261214-0011',
        receivedAt: '2026-12-14T02:00:00.000Z',
        pipelineStage: 'retained',
        attribution: { source: 'instagram', campaign: 'meta_visa_en', content: 'en_visa_v1 line2' },
      }),
      makeItem({
        id: 'JM-20261214-0012',
        receivedAt: '2026-12-14T03:00:00.000Z',
        purged: true,
        name: undefined,
        phone: undefined,
        attribution: undefined,
        utmSource: undefined,
      }),
    ];
    const mismatchedFunnel: FunnelSummary = {
      days: 90,
      until: '2026-12-01', // 의도적으로 다른 기준일
      rows: [
        { date: '2026-12-14', event: 'landing_view', domain: 'visa', source: 'instagram', count: 5 },
        { date: '2026-12-01', event: 'landing_view', domain: 'visa', source: 'instagram', count: 99 },
      ],
    };
    const report = buildConversionReport(items, mismatchedFunnel, 7, '2026-12-14');
    expect(report.totalInquiries).toBe(3);
    expect(report.bySource.find((r) => r.source === 'instagram')?.visits).toBe(5);
    expect(report.bySource.find((r) => r.source === 'direct')?.inquiries).toBe(1);
    expect(report.byCampaign).toHaveLength(1);
    expect(report.byCampaign[0]).toMatchObject({ inquiries: 2, engaged: 1 });
    expect(report.byContent).toHaveLength(1);
    expect(report.byContent[0].content).not.toMatch(/[\r\n]/);
    expect(report.byContent[0]).toMatchObject({ inquiries: 2, engaged: 1 });
  });

  it('최근 7일 기간 필터·채널별(지도 place 포함)·글별(utm_content)·캠페인별 집계를 정확히 계산한다', () => {
    const items: InquiryRecord[] = [
      makeItem({
        id: 'JM-20261214-0001',
        receivedAt: '2026-12-13T16:30:00.000Z', // KST 2026-12-14 (포함)
        topic: '토지개발·보상',
        pipelineStage: 'retained',
        attribution: {
          source: 'blogspot',
          medium: 'post',
          campaign: 'land_series',
          content: 'gwangmyeong-land-202612',
        },
      }),
      makeItem({
        id: 'JM-20261210-0002',
        receivedAt: '2026-12-10T01:00:00.000Z', // KST 2026-12-10 (포함)
        topic: '출입국·비자',
        attribution: {
          source: 'instagram',
          medium: 'paid',
          campaign: 'meta_visa_vi',
          content: 'vi_e7_check_v1',
        },
      }),
      makeItem({
        id: 'JM-20261209-0003',
        receivedAt: '2026-12-09T02:00:00.000Z', // KST 2026-12-09 (포함)
        topic: '영업정지·행정심판',
        localStatus: 'engaged',
        attribution: {
          source: 'naver',
          medium: 'place',
        },
      }),
      makeItem({
        id: 'JM-20261101-0004',
        receivedAt: '2026-11-01T02:00:00.000Z', // 7일 밖 (제외)
        topic: '음주운전 면허 구제',
        pipelineStage: 'retained',
        attribution: { source: 'blog', content: 'old-post' },
      }),
    ];

    const funnel: FunnelSummary = {
      days: 90,
      until: '2026-12-14',
      rows: [
        { date: '2026-12-14', event: 'landing_view', domain: 'land', source: 'blogspot', count: 12 },
        { date: '2026-12-14', event: 'diagnosis_complete', domain: 'land', source: 'blogspot', count: 4 },
        { date: '2026-12-14', event: 'landing_view', domain: 'visa', source: 'tistory', count: 8 },
      ],
    };

    const report = buildConversionReport(items, funnel, 7, '2026-12-14');
    expect(report.startDate).toBe('2026-12-08');
    expect(report.endDate).toBe('2026-12-14');
    expect(report.totalInquiries).toBe(3);
    expect(report.totalEngaged).toBe(2);
    expect(report.engagementRate).toBe(66.7);

    const blogspot = report.bySource.find((r) => r.source === 'blogspot')!;
    expect(blogspot).toMatchObject({
      label: '블로그스팟',
      inquiries: 1,
      engaged: 1,
      engagementRate: 100,
      visits: 12,
      diagnoses: 4,
    });
    expect(report.bySource.find((r) => r.source === 'naver_place')?.label).toBe('네이버 지도(플레이스)');
    expect(report.bySource.find((r) => r.source === 'tistory')).toMatchObject({
      inquiries: 0,
      visits: 8,
    });

    expect(report.byContent[0]).toMatchObject({
      content: 'gwangmyeong-land-202612',
      sourceLabel: '블로그스팟',
      inquiries: 1,
      engaged: 1,
    });
    expect(report.byCampaign.map((c) => c.campaign)).toEqual(['land_series', 'meta_visa_vi']);
  });

  it('주간 기획 복사 요약에는 고객 이름·연락처·이메일·사건 원문이 절대 들어가지 않는다', () => {
    const items = [
      makeItem({
        name: '홍길동비밀',
        phone: '010-9999-8888',
        email: 'hong-private@naver.com',
        message: '민감한 사건 내역 123456-1234567',
        pipelineStage: 'retained',
        attribution: {
          source: 'tistory',
          campaign: 'visa_e7',
          content: 'e7-software-requirements',
        },
      }),
    ];
    const report = buildConversionReport(items, null, 30, '2026-12-14');
    const text = formatWeeklyFeedbackText(report);

    expect(text).toContain('티스토리');
    expect(text).toContain('e7-software-requirements');
    expect(text).toContain('visa_e7');
    expect(text).not.toContain('홍길동비밀');
    expect(text).not.toContain('010-9999-8888');
    expect(text).not.toContain('hong-private@naver.com');
    expect(text).not.toContain('민감한 사건 내역');
    expect(text).not.toContain('JM-20261214-AA01');
  });
});
