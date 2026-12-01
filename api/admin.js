// 접수 관리 API — 사무소 관리자 전용 (ADMIN_TOKEN Bearer 인증)
// GET: 접수 목록(최신순) / PATCH: 상태 변경·메모 추가(파기된 접수는 상태만)
// DELETE: 개인정보 파기(통계 필드만 보존) · permanent면 접수 완전 삭제 · action=reset_funnel이면 전환 퍼널 초기화

import { createHash, timingSafeEqual } from 'node:crypto';
import { loginWithPassword, validAdminSession } from './_admin-password.mjs';
import { AI_CONTEXT_LIMIT } from './_ai-consult-context.mjs';
import { fallbackConsultDraft, generateAiConsultDraft } from './_ai-consult.mjs';
import { generateOutcomeAiDraft, outcomeAiFallback, publicOutcomeQuestion } from './_outcome-ai.mjs';
import { applyCors } from './_cors.mjs';
import {
  applyInquiryPatch,
  applyPurgedStatus,
  checkRateLimit,
  clientIp,
  createInquiryStore,
  isRetentionExpired,
  purgeInquiryRecord,
  rateLimitKey,
  redisConfig,
} from './_store.mjs';
import { createFunnelStore, emptyFunnelSummary } from './_funnel.mjs';
import { urgentReasons } from './_urgency.mjs';
import { notifyInquiry } from './_inquiry-notification.mjs';
import { applyConsultationOutcome } from './_consultation-outcome.mjs';

/** Bearer 토큰을 상수 시간 비교로 검증한다 (길이 차이 노출 방지 위해 해시 후 비교). */
export function isAuthorized(authHeader, adminToken) {
  if (!adminToken || typeof authHeader !== 'string') return false;
  const match = /^Bearer\s+(.+)$/.exec(authHeader.trim());
  if (!match) return false;
  const given = createHash('sha256').update(match[1]).digest();
  const expected = createHash('sha256').update(adminToken).digest();
  return timingSafeEqual(given, expected);
}

/** 응답에만 긴급 근거를 붙인다(저장하지 않음 — 화면에서 판정식을 다시 만들지 않게). */
function withUrgency(item) {
  return { ...item, urgentReasons: urgentReasons(item) };
}

export default async function handler(req, res) {
  if (applyCors(req, res, { methods: 'GET, POST, PATCH, DELETE, OPTIONS' })) return;

  const draftAction = req.method === 'POST' && req.body?.action === 'draft';
  const outcomeDraftAction = req.method === 'POST' && req.body?.action === 'outcome_draft';
  if (req.method === 'POST' && !draftAction && !outcomeDraftAction) {
    return loginWithPassword(req, res);
  }

  if (!isAuthorized(req.headers.authorization, process.env.ADMIN_TOKEN) && !validAdminSession(req.headers.authorization)) {
    // 무차별 대입 방지: 인증 "실패"만 IP당 5분에 10회로 제한한다 (정상 사용은 계수 안 함).
    const limiterCfg = redisConfig();
    if (limiterCfg) {
      const limitKey = rateLimitKey('adminauth', clientIp(req));
      try {
        const allowed = await checkRateLimit(limiterCfg, limitKey, {
          limit: 10,
          windowSec: 300,
        });
        if (!allowed) {
          res.status(429).json({ ok: false, error: 'rate_limited' });
          return;
        }
      } catch {
        // 제한기 장애는 무시하고 401로 진행한다.
      }
    }
    res.status(401).json({ ok: false, error: 'unauthorized' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');

  const cfg = redisConfig();
  if (!cfg) {
    res.status(500).json({ ok: false, error: 'storage_not_configured' });
    return;
  }
  const store = createInquiryStore(cfg);

  try {
    if (draftAction || outcomeDraftAction) {
      res.setHeader('Cache-Control', 'no-store');
      const { id, context } = req.body;
      if (typeof id !== 'string' || !/^JM-\d{8}-[A-Z0-9]{4}$/.test(id)
          || (draftAction && (typeof context !== 'string' || !context.trim() || context.length > AI_CONTEXT_LIMIT))) {
        res.status(400).json({ ok: false, error: 'invalid_draft_request' });
        return;
      }
      const record = await store.get(id);
      if (!record) {
        res.status(404).json({ ok: false, error: 'not_found' });
        return;
      }
      if (record.purged || isRetentionExpired(record)) {
        res.status(409).json({ ok: false, error: 'already_purged' });
        return;
      }
      if (outcomeDraftAction) {
        const { publicQuestion, confirmedPublic } = req.body;
        if (!publicOutcomeQuestion(publicQuestion, confirmedPublic, record)) {
          res.status(200).json(outcomeAiFallback('invalid_question'));
          return;
        }
        const key = process.env.CONSULT_OUTCOME_GEMINI_FREE_API_KEY?.trim();
        if (process.env.CONSULT_OUTCOME_GEMINI_FREE_ENABLED !== '1' || !key) {
          res.status(200).json(outcomeAiFallback('not_configured'));
          return;
        }
        const allowed = await checkRateLimit(cfg, rateLimitKey('admin-outcome-ai', 'office'), { limit: 20, windowSec: 3600 })
          .catch(() => false);
        res.status(200).json(allowed
          ? await generateOutcomeAiDraft(record, publicQuestion, confirmedPublic, key)
          : outcomeAiFallback('rate_limited'));
        return;
      }
      const token = (process.env.VERCEL === '1' && req.headers['x-vercel-oidc-token'])
        || process.env.VERCEL_OIDC_TOKEN;
      if (process.env.CONSULT_AI_ENABLED !== '1' || typeof token !== 'string' || !token) {
        res.status(200).json(fallbackConsultDraft(record, 'not_configured'));
        return;
      }
      // 사무소 전체 사용량 제한. 제한 상태를 확인할 수 없을 때도 비용이 드는 호출은 하지 않는다.
      const allowed = await checkRateLimit(cfg, rateLimitKey('admin-consult-ai', 'office'), { limit: 20, windowSec: 3600 })
        .catch(() => false);
      const result = allowed
        ? await generateAiConsultDraft(record, context, token)
        : fallbackConsultDraft(record, 'rate_limited');
      res.status(200).json(result);
      return;
    }

    if (req.method === 'GET') {
      const items = await store.list();
      // 보존기간 자동 파기 스윕: 완료 후 120일이 지난 레코드는 목록 조회 시점에 파기한다.
      // 스윕 실패가 목록 조회를 막지 않도록 개별 try로 감싼다.
      const now = new Date();
      const swept = [];
      for (const item of items) {
        if (isRetentionExpired(item, now)) {
          try {
            const latest = await store.get(item.id);
            if (!latest) continue;
            if (!isRetentionExpired(latest, now)) {
              swept.push(latest);
              continue;
            }
            const purged = purgeInquiryRecord(latest, now);
            if (await store.replaceIfCurrent(latest, purged)) swept.push(purged);
          } catch {
            // 다음 조회에서 다시 시도한다. 파기 기한이 지난 개인정보는 응답에서 제외한다.
          }
          continue;
        }
        swept.push(item);
      }
      // 화면에서 7·30·90일을 고르므로 가장 긴 90일치를 한 번에 보낸다.
      let funnel = emptyFunnelSummary(90, now);
      try {
        funnel = await createFunnelStore(cfg).summary(90, now);
      } catch {
        // 전환 통계 장애가 개인정보 접수 목록 조회를 막지 않는다.
      }
      const listed = swept.map(withUrgency);
      res.status(200).json({ ok: true, items: listed, funnel });
      return;
    }

    if (req.method === 'PATCH' || req.method === 'DELETE') {
      const body = typeof req.body === 'object' && req.body !== null ? req.body : {};
      if (req.method === 'DELETE' && body.action === 'reset_funnel') {
        await createFunnelStore(cfg).reset();
        res.status(200).json({ ok: true });
        return;
      }
      const id = typeof body.id === 'string' ? body.id : String(req.query?.id ?? '');
      if (!id) {
        res.status(400).json({ ok: false, error: 'id_required' });
        return;
      }
      if (req.method === 'DELETE' && body.permanent === true) {
        if (!/^JM-\d{8}-[A-Z0-9]{4}$/.test(id)) {
          res.status(400).json({ ok: false, error: 'invalid_id' });
          return;
        }
        await store.remove(id);
        res.status(200).json({ ok: true });
        return;
      }
      if (req.method === 'PATCH' && body.action === 'retry_notification') {
        if (!/^JM-\d{8}-[A-Z2-9]{4}$/.test(id)) {
          res.status(400).json({ ok: false, error: 'invalid_id' });
          return;
        }
        const item = await notifyInquiry(store, id, { mode: 'manual' });
        if (!item) {
          res.status(409).json({ ok: false, error: 'notification_unavailable' });
          return;
        }
        res.status(200).json({ ok: true, item: withUrgency(item) });
        return;
      }
      const record = await store.get(id);
      if (!record) {
        res.status(404).json({ ok: false, error: 'not_found' });
        return;
      }
      if (record.purged) {
        // 파기된 접수는 통계용 상태만 바꿀 수 있다(메모·수임 단계·재파기는 거절).
        const statusOnly =
          req.method === 'PATCH' && body.memo === undefined && body.pipelineStage === undefined
          && body.followUpDate === undefined && body.consultationOutcome === undefined;
        if (!statusOnly || body.status === undefined) {
          res.status(409).json({ ok: false, error: 'already_purged' });
          return;
        }
        const result = applyPurgedStatus(record, body.status);
        if (!result.ok) {
          res.status(400).json({ ok: false, errors: result.errors });
          return;
        }
        if (!await store.replaceIfCurrent(record, result.value)) {
          res.status(409).json({ ok: false, error: 'write_conflict' });
          return;
        }
        res.status(200).json({ ok: true, item: withUrgency(result.value) });
        return;
      }

      if (req.method === 'PATCH' && body.consultationOutcome !== undefined) {
        if (isRetentionExpired(record)) {
          res.status(409).json({ ok: false, error: 'already_purged' });
          return;
        }
        if (body.status !== undefined || body.memo !== undefined || body.pipelineStage !== undefined
            || (body.followUpDate !== undefined && !body.consultationOutcome?.confirm)) {
          res.status(400).json({ ok: false, error: 'invalid_outcome' });
          return;
        }
        const now = new Date();
        const outcome = applyConsultationOutcome(record, body.consultationOutcome, body.followUpDate, now);
        if (!outcome.ok) {
          res.status(outcome.error === 'write_conflict' ? 409 : 400).json({ ok: false, error: outcome.error });
          return;
        }
        const next = {
          ...record,
          ...(record.status === 'done' && !record.doneAt ? { doneAt: record.updatedAt ?? record.receivedAt } : {}),
          consultationOutcome: outcome.value,
          updatedAt: now.toISOString(),
        };
        const result = body.followUpDate === undefined
          ? { ok: true, value: next }
          : applyInquiryPatch(next, { followUpDate: body.followUpDate }, now);
        if (!result.ok) {
          res.status(result.errors.includes('inquiry_done') ? 409 : 400).json({ ok: false, errors: result.errors });
          return;
        }
        if (!await store.replaceIfCurrent(record, result.value)) {
          res.status(409).json({ ok: false, error: 'write_conflict' });
          return;
        }
        res.status(200).json({ ok: true, item: withUrgency(result.value) });
        return;
      }

      if (req.method === 'PATCH') {
        const result = applyInquiryPatch(record, {
          status: body.status,
          memo: body.memo,
          pipelineStage: body.pipelineStage,
          followUpDate: body.followUpDate,
        });
        if (!result.ok) {
          res.status(result.errors.includes('inquiry_done') ? 409 : 400).json({ ok: false, errors: result.errors });
          return;
        }
        if (!await store.replaceIfCurrent(record, result.value)) {
          res.status(409).json({ ok: false, error: 'write_conflict' });
          return;
        }
        res.status(200).json({ ok: true, item: withUrgency(result.value) });
        return;
      }

      const purged = purgeInquiryRecord(record);
      await store.save(purged);
      res.status(200).json({ ok: true, item: withUrgency(purged) });
      return;
    }

    res.status(405).json({ ok: false, error: 'method_not_allowed' });
  } catch {
    res.status(502).json({ ok: false, error: 'storage_error' });
  }
}
