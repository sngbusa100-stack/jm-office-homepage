import { setTimeout as delay } from 'node:timers/promises';
import { isRetentionExpired } from './_store.mjs';
import { sendTelegramResult } from './_telegram.mjs';
import { urgentReasons } from './_urgency.mjs';
import { formatTelegramMessage } from './_validate.mjs';

const IN_FLIGHT_MS = 60_000;
const RETRY_DELAY_MS = 60 * 60_000;
const MAX_AUTOMATIC_ATTEMPTS = 3;

export function canAutomaticallyNotify(record, { now = Date.now(), retry = false } = {}) {
  const state = record.notification;
  return !record.purged && !isRetentionExpired(record, new Date(now)) && (
    state?.status === 'pending' || (retry && state?.status === 'failed'
      && (!state.retryAt || Date.parse(state.retryAt) <= now)
      && state.attempts < MAX_AUTOMATIC_ATTEMPTS && Date.parse(state.attemptedAt) + RETRY_DELAY_MS <= now
      && /^telegram_(not_configured|http_(429|5\d\d))$/.test(state.error))
  );
}

function canManuallyNotify(record, now) {
  if (record.purged || isRetentionExpired(record, new Date(now))) return false;
  const state = record.notification;
  if (state?.retryAt && Date.parse(state.retryAt) > now) return false;
  return ['pending', 'failed', 'uncertain'].includes(state?.status)
    || (state?.status === 'sending' && Date.parse(state.attemptedAt) + IN_FLIGHT_MS <= now);
}

/** Redis CAS로 발송권을 얻는다. 성공 여부를 확인할 수 없는 요청은 관리자가 대화방을 확인한다. */
export async function notifyInquiry(store, id, { mode = 'initial', now = Date.now() } = {}) {
  const record = await store.get(id);
  if (!record) return null;
  const eligible = mode === 'manual' ? canManuallyNotify(record, now)
    : canAutomaticallyNotify(record, { now, retry: mode === 'retry' });
  if (!eligible) return null;

  const notification = {
    status: 'sending',
    attempts: record.notification.attempts + 1,
    attemptedAt: new Date(now).toISOString(),
  };
  if (!await store.replaceIfCurrent(record, { ...record, notification })) return null;

  const text = formatTelegramMessage(null, { inquiryId: id, urgentReasons: urgentReasons(record) });
  const deadline = Date.now() + 12_000;
  let { error, retryAfter } = await sendTelegramResult(text);
  let attempts = notification.attempts;
  if (mode === 'initial' && Number.isInteger(retryAfter) && retryAfter >= 0 && retryAfter <= 2
    && deadline - Date.now() > retryAfter * 1000 + 1000) {
    await delay(retryAfter * 1000);
    const latest = await store.get(id);
    if (!latest || latest.purged || isRetentionExpired(latest) || latest.notification?.status !== 'sending'
      || latest.notification.attempts !== notification.attempts) return null;
    const timeout = Math.min(10_000, deadline - Date.now());
    if (timeout > 0) {
      ({ error, retryAfter } = await sendTelegramResult(text, timeout));
      attempts += 1;
    }
  }
  const status = !error ? 'sent' : ['telegram_network', 'telegram_response_unconfirmed'].includes(error) ? 'uncertain' : 'failed';
  const recordedAt = Date.now();
  const retryAt = Number.isSafeInteger(retryAfter) && retryAfter > 0
    ? new Date(recordedAt + retryAfter * 1000).toJSON() : null;
  const result = {
    ...notification, attempts, status,
    ...(error ? { error } : { sentAt: new Date(recordedAt).toISOString() }),
    ...(retryAt ? { retryAt } : {}),
  };
  // 대기 중 관리자 메모나 연동 상태가 바뀌었으면 최신 본문 위에 결과만 다시 적용한다.
  for (let i = 0; i < 3; i += 1) {
    const latest = await store.get(id);
    if (!latest || latest.purged || latest.notification?.status !== 'sending'
      || latest.notification.attempts !== notification.attempts) return null;
    const next = { ...latest, notification: result };
    if (await store.replaceIfCurrent(latest, next)) return next;
  }
  throw new Error('notification_write_conflict');
}
