// 로컬 연동기(행정심판 시스템) 전용 API — CONNECTOR_TOKEN Bearer 인증 (ADMIN_TOKEN과 별도)
// GET: 아직 pull되지 않은 접수 목록 + 회신 초안 replyDraft·상담 준비 메모 consultBrief(성공 시 연동기 마지막 접속 시각 기록) / PATCH: ACK(pulledAt·localCaseId 기록, 멱등)
// GET view=consultation-outcomes / PATCH action=ack_outcome: 초기 접수 수집 이후 확정 문서·근거를 개정 번호별로 수집·확인.
// PATCH action=status: 로컬 처리 결과(종결·사건 전환·수임)를 접수 상태에 반영(멱등, docs/2026-10-19-pipeline-link-plan.md)
// DELETE: 수임 확정·이관 완료 후 클라우드 레코드 파기 (통계 필드만 보존, 멱등)
// 브라우저가 아닌 로컬 스크립트 전용이므로 CORS를 적용하지 않는다.

import { isAuthorized } from './admin.js';
import { buildReplyDraft } from './_reply-draft.mjs';
import { buildConsultBrief } from './_consult-brief.mjs';
import { urgentReasons } from './_urgency.mjs';
import {
  applyConnectorAck,
  applyConnectorStatus,
  createInquiryStore,
  isRetentionExpired,
  purgeInquiryRecord,
  redisConfig,
} from './_store.mjs';

/** 초안·메모 계산 오류가 접수 수집(GET) 전체를 막지 않게 한다. 로컬 화면은 '초안 없음'으로 표시한다. */
function safely(build, item) {
  try {
    return build(item);
  } catch {
    return null;
  }
}

function connectorRecord({ notification, consultationOutcome, connectorOutcomeAck, ...record }) {
  return record;
}

function transferableOutcomes(record) {
  return (record.consultationOutcome?.confirmed ?? []).filter((entry) =>
    entry.confirmedAt && entry.facts?.length && entry.documents?.length);
}

function pendingOutcomes(record) {
  return transferableOutcomes(record).filter((entry) => entry.revision > (record.connectorOutcomeAck ?? 0));
}

function outcomeEvent(record, entry) {
  const { revision, confirmedAt, facts, documents, nextAction, followUpDate = null } = entry;
  return {
    inquiryId: record.id, localCaseId: record.localCaseId, revision, confirmedAt,
    facts: facts.map(({ kind, text, source }) => ({ kind, text, source })),
    documents, nextAction, followUpDate,
  };
}

function outcomeBatch(records) {
  const events = [];
  const seen = new Set();
  let bytes = 0;
  for (const record of records) {
    if (seen.has(record.id)) continue;
    seen.add(record.id);
    if (!record.pulledAt || !record.localCaseId || record.purged || isRetentionExpired(record)) continue;
    for (const entry of pendingOutcomes(record)) {
      const event = outcomeEvent(record, entry);
      bytes += Buffer.byteLength(JSON.stringify(event));
      if (events.length >= 100 || (events.length && bytes > 2 * 1024 * 1024)) return events;
      events.push(event);
    }
  }
  return events;
}

export default async function handler(req, res) {
  if (!isAuthorized(req.headers.authorization, process.env.CONNECTOR_TOKEN)) {
    res.status(401).json({ ok: false, error: 'unauthorized' });
    return;
  }

  const cfg = redisConfig();
  if (!cfg) {
    res.status(500).json({ ok: false, error: 'storage_not_configured' });
    return;
  }
  const store = createInquiryStore(cfg);

  try {
    if (req.method === 'GET') {
      if (req.query?.view === 'consultation-outcomes') {
        res.setHeader?.('Cache-Control', 'private, no-store');
        const id = req.query.id;
        if (id !== undefined && (typeof id !== 'string' || !id || id.length > 100)) {
          res.status(400).json({ ok: false, error: 'invalid_id' });
          return;
        }
        const records = id ? [await store.get(id)].filter((record) => record?.id === id) : await store.listAll();
        const events = outcomeBatch(records.reverse());
        res.status(200).json({ ok: true, events });
        return;
      }
      const items = (await store.list()).filter((r) => !r.purged && !r.pulledAt);
      // 생존 신호 기록 실패가 접수 수집을 막지 않게 한다.
      try {
        await store.markConnectorSeen(new Date());
      } catch {
        // 아침 운영 요약에서 '연동기 접속' 경고로 드러난다.
      }
      // 회신 초안·긴급 근거·상담 준비 메모는 저장하지 않고 응답에서만 계산한다(클라우드에 개인정보 사본을 늘리지 않음).
      res.status(200).json({
        ok: true,
        items: items.map((item) => ({
          ...connectorRecord(item),
          replyDraft: safely(buildReplyDraft, item),
          urgentReasons: urgentReasons(item),
          consultBrief: safely(buildConsultBrief, item),
        })),
      });
      return;
    }

    if (req.method === 'PATCH' || req.method === 'DELETE') {
      const body = typeof req.body === 'object' && req.body !== null ? req.body : {};
      const id = typeof body.id === 'string' ? body.id : '';
      if (!id) {
        res.status(400).json({ ok: false, error: 'id_required' });
        return;
      }
      const record = await store.get(id);
      if (!record) {
        res.status(404).json({ ok: false, error: 'not_found' });
        return;
      }

      if (req.method === 'PATCH') {
        // action이 없으면 예전 연동기와 같은 ACK로 처리한다(하위 호환).
        const action = body.action ?? 'ack';
        if (action === 'ack_outcome') {
          const revision = body.revision;
          if (!Number.isSafeInteger(revision) || revision < 1) {
            res.status(400).json({ ok: false, error: 'invalid_revision' });
          } else if (record.purged || isRetentionExpired(record) || !record.pulledAt || !record.localCaseId) {
            res.status(409).json({ ok: false, error: 'outcome_unavailable' });
          } else if (revision <= (record.connectorOutcomeAck ?? 0)
              && transferableOutcomes(record).some((entry) => entry.revision === revision)) {
            res.status(200).json({ ok: true, already: true });
          } else if (pendingOutcomes(record)[0]?.revision !== revision) {
            res.status(409).json({ ok: false, error: 'outcome_not_next' });
          } else if (!await store.replaceIfCurrent(record, { ...record, connectorOutcomeAck: revision })) {
            res.status(409).json({ ok: false, error: 'write_conflict' });
          } else {
            res.status(200).json({ ok: true, already: false });
          }
          return;
        }
        if (action !== 'ack' && action !== 'status') {
          res.status(400).json({ ok: false, error: 'unknown_action' });
          return;
        }
        const result = action === 'status'
          ? applyConnectorStatus(record, body)
          : applyConnectorAck(record, body.localCaseId);
        if (!result.ok) {
          res
            .status(result.errors.includes('purged') || result.errors.includes('not_pulled') ? 409 : 400)
            .json({ ok: false, errors: result.errors });
          return;
        }
        if (!result.already && !await store.replaceIfCurrent(record, result.value)) {
          res.status(409).json({ ok: false, error: 'write_conflict' });
          return;
        }
        res.status(200).json({ ok: true, item: connectorRecord(result.value), already: Boolean(result.already) });
        return;
      }

      // DELETE — 이미 파기됐으면 멱등 성공
      if (record.purged) {
        res.status(200).json({ ok: true, item: connectorRecord(record), already: true });
        return;
      }
      const purged = purgeInquiryRecord(record);
      if (body.action !== 'erase' && !isRetentionExpired(record) && pendingOutcomes(record).length) {
        res.status(409).json({ ok: false, error: 'outcomes_pending' });
        return;
      }
      if (!await store.replaceIfCurrent(record, purged)) {
        res.status(409).json({ ok: false, error: 'write_conflict' });
        return;
      }
      res.status(200).json({ ok: true, item: purged });
      return;
    }

    res.status(405).json({ ok: false, error: 'method_not_allowed' });
  } catch {
    res.status(502).json({ ok: false, error: 'storage_error' });
  }
}
