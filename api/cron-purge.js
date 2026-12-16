// Vercel Cron이 매일 아침(한국 08시대) 호출한다 — 관리자 접속과 무관하게 실행된다.
// 1) 완료(done) 후 120일이 지난 접수를 전량 스캔해 파기한다 (개인정보처리방침 §보관·파기).
// 2) 이어서 접수·연동기·파기 상태를 Telegram 운영 요약으로 보낸다 (docs/2026-10-19-daily-ops-summary-plan.md).
//    파기·집계·발송은 서로 감싸서 하나가 실패해도 나머지는 진행한다.
// 인증: Vercel Cron이 CRON_SECRET 환경변수를 Authorization: Bearer로 자동 첨부한다.

import { setTimeout as delay } from 'node:timers/promises';
import { isAuthorized } from './admin.js';
import {
  formatDailySummary,
  formatStorageFailureSummary,
  summarizeInquiries,
} from './_daily-summary.mjs';
import {
  createInquiryStore,
  isRetentionExpired,
  purgeInquiryRecord,
  redisConfig,
} from './_store.mjs';
import { sendTelegram } from './_telegram.mjs';
import { canAutomaticallyNotify, notifyInquiry } from './_inquiry-notification.mjs';

function summaryFields(error) {
  return error ? { summarySent: false, summaryError: error } : { summarySent: true };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'method_not_allowed' });
    return;
  }
  // 관리자·연동기 키와 같은 상수 시간 비교(비밀값이 비어 있으면 거절).
  if (!isAuthorized(req.headers.authorization, process.env.CRON_SECRET)) {
    res.status(401).json({ ok: false, error: 'unauthorized' });
    return;
  }

  const consultOpen = process.env.CONSULT_OPEN === 'true';
  const cfg = redisConfig();
  if (!cfg) {
    const summaryError = await sendTelegram(formatStorageFailureSummary({ now: new Date(), consultOpen }));
    res.status(500).json({ ok: false, error: 'storage_not_configured', ...summaryFields(summaryError) });
    return;
  }
  const store = createInquiryStore(cfg);

  const now = new Date();
  let items;
  try {
    items = await store.listAll(100);
  } catch {
    const summaryError = await sendTelegram(formatStorageFailureSummary({ now, consultOpen }));
    res.status(502).json({ ok: false, error: 'storage_error', ...summaryFields(summaryError) });
    return;
  }

  let purged = 0;
  const failed = [];
  const current = [];
  for (const item of items) {
    if (!isRetentionExpired(item, now)) {
      current.push(item);
      continue;
    }
    const purgedRecord = purgeInquiryRecord(item, now);
    try {
      await store.save(purgedRecord);
      purged += 1;
      current.push(purgedRecord);
    } catch {
      failed.push(item.id); // 실패 건은 다음 날 재시도된다
      current.push(item);
    }
  }

  let connectorLastSeen = null;
  let connectorReadError = false;
  try {
    connectorLastSeen = await store.getConnectorLastSeen();
  } catch {
    connectorReadError = true; // 요약에 '조회 실패(저장소)'로 드러난다.
  }

  // Hobby 일정에서 미발송 중 오래된 건부터 복구한다. 한 대화방에는 초당 1건으로 보낸다.
  const due = current.filter((item) => canAutomaticallyNotify(item, { now: now.getTime(), retry: true }))
    .sort((a, b) => (a.notification.attemptedAt ?? a.receivedAt).localeCompare(b.notification.attemptedAt ?? b.receivedAt));
  let notificationAttempts = 0;
  let notificationSent = 0;
  let notificationErrors = 0;
  for (const { id } of due.slice(0, 4)) {
    // 최대 실행시간 중 운영 요약 발송 여유를 남긴다.
    if (Date.now() - now.getTime() >= 35_000) break;
    notificationAttempts += 1;
    try {
      const result = await notifyInquiry(store, id, { mode: 'retry' });
      if (result?.notification.status === 'sent') notificationSent += 1;
    } catch {
      notificationErrors += 1;
    }
    await delay(1000);
  }

  let summaryError;
  try {
    const text = formatDailySummary(summarizeInquiries(current, { now }), {
      now,
      connectorLastSeen,
      connectorReadError,
      purge: { purged, failed },
      consultOpen,
    });
    const retrySummary = notificationAttempts ? `\n접수 알림 복구 발송 ${notificationSent}건 / 시도 대상 ${notificationAttempts}건` : '';
    summaryError = await sendTelegram(text + retrySummary);
  } catch {
    summaryError = 'summary_error';
  }

  const ok = failed.length === 0 && notificationErrors === 0 && !summaryError;
  res.status(ok ? 200 : 502).json({
    ok,
    scanned: items.length,
    purged,
    failed,
    ...(notificationAttempts ? { notificationSent, notificationErrors } : {}),
    ...summaryFields(summaryError),
  });
}
