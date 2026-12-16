import { validateConsultPayload, formatTelegramMessage } from './_validate.mjs';
import {
  buildInquiryRecord,
  checkRateLimit,
  acquireSubmissionProcessing,
  claimSubmission,
  clientIp,
  createInquiryStore,
  rateLimitKey,
  redisConfig,
} from './_store.mjs';
import { checkBotId } from 'botid/server';
import { applyCors } from './_cors.mjs';
import { sendTelegram } from './_telegram.mjs';
import { notifyInquiry } from './_inquiry-notification.mjs';

export default async function handler(req, res) {
  const origin = req.headers.origin ?? '';
  if (applyCors(req, res, { methods: 'POST, OPTIONS' })) return;

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'method_not_allowed' });
    return;
  }

  // 봇 차단(Vercel BotID 기본 단계, 무료 — 2026-12-16). 우리 상담 화면을 거치지 않은 요청(스크립트·curl 등)을 막는다.
  // 접수 닫힘 확인보다 먼저 둬서 미리보기(접수 닫힘)에서도 판정을 시험할 수 있게 한다. 화면 쪽은 src/lib/botProtection.ts.
  if (await isBotRequest(req)) {
    res.status(403).json({ ok: false, error: 'bot_detected' });
    return;
  }

  // 개업 전에는 화면뿐 아니라 API 자체를 닫는다. 개업 시 Vercel 환경변수 CONSULT_OPEN=true.
  if (process.env.CONSULT_OPEN !== 'true') {
    res.status(503).json({ ok: false, error: 'not_accepting' });
    return;
  }

  // IP 단위 요청 제한 (분당 5회). 제한기 장애 시에는 접수를 막지 않는다(fail-open).
  const cfg = redisConfig();
  if (cfg) {
    const limitKey = rateLimitKey('consult', clientIp(req));
    try {
      const allowed = await checkRateLimit(cfg, limitKey);
      if (!allowed) {
        res.status(429).json({ ok: false, error: 'rate_limited' });
        return;
      }
    } catch {
      // 제한기 실패는 무시하고 접수를 계속 진행한다.
    }
  }

  const result = validateConsultPayload(req.body);
  if (!result.ok) {
    if (result.errors.includes('spam')) {
      // 허니팟에 걸린 요청은 조용히 성공으로 응답하고 폐기한다.
      res.status(200).json({ ok: true });
      return;
    }
    res.status(400).json({ ok: false, errors: result.errors });
    return;
  }

  // 멱등성: 같은 submissionId의 재제출은 기존 저장 본문을 확인한 뒤에만
  // 중복 성공으로 응답한다. 선점만 있고 본문이 없으면 같은 접수번호로 복구한다.
  let record = buildInquiryRecord(result.value, { origin });
  const store = cfg ? createInquiryStore(cfg) : null;
  if (cfg && result.value.submissionId) {
    try {
      const claim = await claimSubmission(cfg, result.value.submissionId, record.id);
      if (!claim.claimed) {
        if (!claim.existingId) {
          await reportStorageFailure(res, record.id);
          return;
        }
        record = buildInquiryRecord(result.value, { origin }, { id: claim.existingId });
        const existing = await store.get(record.id);
        if (existing) {
          await store.ensureIndexed(existing);
          await tryNotifyInquiry(store, existing.id);
          res.status(200).json({ ok: true, id: record.id, duplicate: true });
          return;
        }
      }
      const acquired = await acquireSubmissionProcessing(cfg, result.value.submissionId);
      if (!acquired) {
        res.status(409).json({ ok: false, error: 'submission_pending' });
        return;
      }
    } catch {
      // 기존 접수번호를 확인하지 못하면 새 레코드를 만들지 않는다.
      await reportStorageFailure(res, record.id);
      return;
    }
  }

  let stored = false;
  if (store) {
    try {
      await store.save({ ...record, notification: { status: 'pending', attempts: 0 } });
      stored = true;
    } catch {
      // 응답 유실로 실제로는 저장됐을 수 있으므로 read-back으로 재확인한다
      // 목록에 다시 표시할 수 있는지도 함께 확인한다.
      try {
        const saved = await store.get(record.id);
        stored = Boolean(saved);
        if (saved) {
          try {
            await store.ensureIndexed(saved);
          } catch {
            stored = false;
          }
        }
      } catch {
        stored = false;
      }
    }
  }

  if (!stored) {
    await reportStorageFailure(res, record.id);
    return;
  }
  await tryNotifyInquiry(store, record.id);
  res.status(200).json({ ok: true, id: record.id });
}

// BotID 판정을 받지 못하면(서비스 장애 등) 접수를 막지 않는다 — IP 제한·허니팟은 그대로 남는다.
async function isBotRequest(req) {
  try {
    const { isBot } = await checkBotId({ advancedOptions: { headers: req.headers } });
    return isBot;
  } catch {
    console.warn('[botid] 봇 판정을 받지 못해 일반 제한만으로 접수를 진행합니다.');
    return false;
  }
}

// 알림 실패는 무시한다. 고객에게 보내는 응답은 대기함에 저장된 상태로 결정한다.
async function tryNotifyInquiry(store, id) {
  try {
    await notifyInquiry(store, id);
  } catch {
    console.warn('[inquiry-notification] 저장된 접수의 알림 처리 상태를 확인하지 못했습니다.');
  }
}

async function reportStorageFailure(res, inquiryId) {
  await sendTelegram(formatTelegramMessage(null, { inquiryId, storeError: true }));
  res.status(503).json({ ok: false, error: 'inquiry_storage_unavailable' });
}
