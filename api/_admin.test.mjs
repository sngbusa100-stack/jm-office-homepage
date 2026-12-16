import { scryptSync } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import connector from './connector.js';
import handler, { isAuthorized } from './admin.js';
import { buildInquiryRecord } from './_store.mjs';

describe('관리자 인증', () => {
  it('올바른 Bearer 토큰만 통과시킨다', () => {
    expect(isAuthorized('Bearer secret-token', 'secret-token')).toBe(true);
    expect(isAuthorized('Bearer wrong', 'secret-token')).toBe(false);
    expect(isAuthorized('secret-token', 'secret-token')).toBe(false); // Bearer 없음
    expect(isAuthorized(undefined, 'secret-token')).toBe(false);
  });

  it('서버에 토큰이 설정되지 않으면 항상 거부한다', () => {
    expect(isAuthorized('Bearer anything', undefined)).toBe(false);
    expect(isAuthorized('Bearer anything', '')).toBe(false);
  });
});

function mockRes() {
  const res = {
    headers: {},
    statusCode: null,
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    end() {
      return this;
    },
  };
  return res;
}

/** Redis REST 흉내: 명령을 해석해 메모리 Map에 반영한다. */
function stubRedis(data = new Map(), index = []) {
  function apply(cmd) {
    if (cmd[0] === 'EVAL') {
      const [, , , key, expected, next] = cmd;
      if (data.get(key) !== expected) return 0;
      data.set(key, next);
      return 1;
    }
    let result = null;
    if (cmd[0] === 'GET') result = data.get(cmd[1]) ?? null;
    if (cmd[0] === 'SET') {
      data.set(cmd[1], cmd[2]);
      result = 'OK';
    }
    if (cmd[0] === 'ZADD') {
      if (!index.includes(cmd[3])) index.push(cmd[3]);
      result = 1;
    }
    if (cmd[0] === 'ZRANGE') result = [...index].reverse();
    if (cmd[0] === 'MGET') result = cmd.slice(1).map((k) => data.get(k) ?? null);
    if (cmd[0] === 'INCR') {
      result = Number(data.get(cmd[1]) ?? 0) + 1;
      data.set(cmd[1], String(result));
    }
    if (cmd[0] === 'EXPIRE') result = 1;
    if (cmd[0] === 'DEL') result = cmd.slice(1).filter((k) => data.delete(k)).length;
    if (cmd[0] === 'ZREM') {
      const at = index.indexOf(cmd[2]);
      if (at >= 0) index.splice(at, 1);
      result = at >= 0 ? 1 : 0;
    }
    return result;
  }

  const fetchMock = vi.fn().mockImplementation(async (url, options) => {
    const body = JSON.parse(options.body);
    // multi-exec 트랜잭션: 명령 배열을 순서대로 반영하고 결과 배열을 돌려준다.
    if (String(url).endsWith('/multi-exec') || String(url).endsWith('/pipeline')) {
      const results = body.map((cmd) => ({ result: apply(cmd) }));
      return { ok: true, json: async () => results };
    }
    return { ok: true, json: async () => ({ result: apply(body) }) };
  });
  vi.stubGlobal('fetch', fetchMock);
  return { data, index, fetchMock };
}

const AUTH = { authorization: 'Bearer test-admin-token', origin: 'http://localhost:5173' };

describe('관리자 API 핸들러', () => {
  beforeEach(() => {
    vi.stubEnv('ADMIN_TOKEN', 'test-admin-token');
    vi.stubEnv('KV_REST_API_URL', 'https://redis.test');
    vi.stubEnv('KV_REST_API_TOKEN', 'redis-token');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('접수 완전 삭제는 본문과 목록에서 모두 지우고, 퍼널 초기화는 날짜별 집계를 지운다', async () => {
    const id = 'JM-20261130-DEL1';
    const item = { id, status: 'done', topic: '기타', receivedAt: '2026-11-30T00:00:00.000Z', memos: [] };
    const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    const { data, index } = stubRedis(new Map([
      ['inquiry:' + id, JSON.stringify(item)],
      ['funnel:daily:' + today, 'x'],
      ['inquiry:JM-20261130-KEEP', JSON.stringify({ ...item, id: 'JM-20261130-KEEP' })],
    ]), [id, 'JM-20261130-KEEP']);
    const call = async (body) => {
      const res = mockRes();
      await handler({ method: 'DELETE', headers: AUTH, body }, res);
      return res;
    };
    expect((await call({ id: 'bad id', permanent: true })).statusCode).toBe(400);
    expect((await call({ id, permanent: true })).statusCode).toBe(200);
    expect(data.has('inquiry:' + id)).toBe(false);
    expect(index).toEqual(['JM-20261130-KEEP']);
    expect((await call({ action: 'reset_funnel' })).statusCode).toBe(200);
    expect(data.has('funnel:daily:' + today)).toBe(false);
    expect(data.has('inquiry:JM-20261130-KEEP')).toBe(true);
  });

  it('상담 결과를 초안과 확정 이력으로 저장하고 새 메모와 동시 수정 및 파기를 구분한다', async () => {
    const id = 'JM-20261130-OUT2';
    const item = { id, status: 'new', topic: '기타', receivedAt: '2026-11-30T00:00:00.000Z', memos: [] };
    stubRedis(new Map([['inquiry:' + id, JSON.stringify(item)]]), [id]);
    const request = async (method, body) => {
      const res = mockRes();
      await handler({ method, headers: AUTH, body: { id, ...body } }, res);
      return res;
    };
    const fields = {
      customerText: '고객에게 확인을 마친 내용을 안내합니다.',
      internalPlan: '내부에서 자료를 대조합니다.',
      evidence: '2026년 11월 30일 기관 안내 확인',
      nextAction: '다음 자료 확인 후 전화',
    };
    function outcome(expectedRevision, reviewedMemoCount, confirm, values = fields) {
      return { consultationOutcome: { expectedRevision, reviewedMemoCount, confirm, ...values } };
    }
    const invalid = await request('PATCH', outcome(0, 0, true, { ...fields, evidence: '' }));
    expect(invalid.statusCode).toBe(400);
    const draft = await request('PATCH', outcome(0, 0, false));
    expect(draft.statusCode).toBe(200);
    expect(draft.body.item.consultationOutcome.confirmed).toEqual([]);
    const confirm = { ...outcome(1, 0, true, { ...fields, expectedFollowUpDate: null }), followUpDate: '2026-12-01' };
    const results = await Promise.all([request('PATCH', confirm), request('PATCH', confirm)]);
    expect(results.some((result) => result.statusCode === 200)).toBe(true);
    expect((await request('PATCH', confirm)).statusCode).toBe(409);
    const newMemo = await request('PATCH', { memo: '고객이 추가 자료를 보냄' });
    const original = newMemo.body.item.consultationOutcome;
    expect(original.current.reviewedMemoCount).toBe(0);
    expect(original.confirmed).toHaveLength(1);
    expect(original.confirmed[0].followUpDate).toBe('2026-12-01');
    expect(newMemo.body.item.followUpDate).toBe('2026-12-01');
    expect((await request('PATCH', outcome(2, 0, true))).statusCode).toBe(409);
    expect((await request('PATCH', {
      ...outcome(2, 1, true, { ...fields, expectedFollowUpDate: null }),
      followUpDate: '2026-12-02',
    })).statusCode).toBe(409);
    const revised = await request('PATCH', outcome(2, 1, false, { ...fields, customerText: '새 버전' }));
    expect(revised.body.item.consultationOutcome.confirmed[0]).toEqual(original.confirmed[0]);
    const finalized = await request('PATCH', outcome(3, 1, true, { ...fields, customerText: '새 버전' }));
    expect(finalized.body.item.consultationOutcome.confirmed.map((entry) => entry.customerText)).toEqual([
      fields.customerText, '새 버전',
    ]);
    const reopened = await request('GET');
    expect(reopened.headers['Cache-Control']).toBe('no-store');
    expect(reopened.body.items[0].consultationOutcome.current.customerText).toBe('새 버전');
    vi.stubEnv('CONNECTOR_TOKEN', 'connector-secret');
    const connectorResponse = mockRes();
    await connector({ method: 'GET', headers: { authorization: 'Bearer connector-secret' } }, connectorResponse);
    expect(connectorResponse.body.items[0]).not.toHaveProperty('consultationOutcome');
    const purged = await request('DELETE');
    expect(purged.body.item).not.toHaveProperty('consultationOutcome');
    expect(purged.body.item).not.toHaveProperty('followUpDate');
    expect((await request('PATCH', { ...outcome(4, 1, true), status: 'done' })).statusCode).toBe(409);
  });

  it('결과 AI에는 전용 키만 쓰고 429에서 기본 작성으로 돌아간다', async () => {
    const id = 'JM-20261130-TST1';
    const message = '실제 사건 가정용 비공개 계약 내용입니다.';
    const item = { id, status: 'new', topic: '기타', message };
    const { fetchMock } = stubRedis(new Map([['inquiry:' + id, JSON.stringify(item)]]));
    const redis = fetchMock.getMockImplementation();
    const google = vi.fn().mockResolvedValue({ ok: false, status: 429 });
    fetchMock.mockImplementation((url, options) => String(url).startsWith('https://generativelanguage.googleapis.com/')
      ? google(url, options) : redis(url, options));
    vi.stubEnv('CONSULT_OUTCOME_GEMINI_FREE_ENABLED', '1');
    vi.stubEnv('GEMINI_API_KEY', 'generic-key');
    vi.stubEnv('CONSULT_OUTCOME_GEMINI_FREE_API_KEY', '');
    const request = async (fields = {}, headers = AUTH) => {
      const res = mockRes();
      await handler({ method: 'POST', headers, body: {
        action: 'outcome_draft', id, publicQuestion: '일반적인 시설 이용 절차는 어떻게 확인하나요?', confirmedPublic: true, ...fields,
      } }, res);
      return res;
    };
    expect((await request({}, {})).statusCode).toBe(401);
    expect((await request()).body).toMatchObject({ source: 'fallback', reason: 'not_configured' });
    vi.stubEnv('CONSULT_OUTCOME_GEMINI_FREE_API_KEY', 'dedicated-synthetic-key');
    expect((await request({ confirmedPublic: false })).body).toMatchObject({ reason: 'invalid_question' });
    expect((await request({ publicQuestion: message })).body).toMatchObject({ reason: 'invalid_question' });
    expect(google).not.toHaveBeenCalled();
    const limited = await request();
    expect(limited.headers['Cache-Control']).toBe('no-store');
    expect(limited.body).toMatchObject({ source: 'fallback', reason: 'rate_limited' });
    expect(google).toHaveBeenCalledTimes(1);
    const [, options] = google.mock.calls[0];
    expect(options.headers['x-goog-api-key']).toBe('dedicated-synthetic-key');
    expect(options.body).not.toContain(message);
    expect(options.body).not.toContain(id);
  });

  it('AI 초안은 인증과 전송 승인된 문단을 요구하고 연결이 꺼져 있으면 외부 호출하지 않는다', async () => {
    const id = 'JM-20261130-TST1';
    const item = { id, status: 'new', topic: '기타', receivedAt: '2026-11-30T00:00:00.000Z' };
    const { fetchMock } = stubRedis(new Map([['inquiry:' + id, JSON.stringify(item)]]));
    vi.stubEnv('CONSULT_AI_ENABLED', '');
    vi.stubEnv('VERCEL_OIDC_TOKEN', 'synthetic-token');
    const request = { method: 'POST', headers: AUTH, body: { action: 'draft', id, context: '합성 문의' } };
    const denied = mockRes();
    await handler({ ...request, headers: {} }, denied);
    expect(denied.statusCode).toBe(401);
    const noContext = mockRes();
    await handler({ ...request, body: { action: 'draft', id } }, noContext);
    expect(noContext.statusCode).toBe(400);
    const result = mockRes();
    await handler(request, result);
    expect(result.statusCode).toBe(200);
    expect(result.headers['Cache-Control']).toBe('no-store');
    expect(result.body).toMatchObject({ source: 'fallback', reason: 'not_configured' });
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith('https://redis.test'))).toBe(true);
  });

  it('파기된 접수와 사무소 한도 초과 요청은 모델에 전달하지 않는다', async () => {
    const id = 'JM-20261130-TST1';
    const purgedId = 'JM-20261130-TST2';
    const item = { id, status: 'new', topic: '기타', receivedAt: '2026-11-30T00:00:00.000Z' };
    const { fetchMock } = stubRedis(new Map([
      ['inquiry:' + id, JSON.stringify(item)],
      ['inquiry:' + purgedId, JSON.stringify({ ...item, id: purgedId, purged: true })],
      ['ratelimit:admin-consult-ai:office', '20'],
    ]));
    vi.stubEnv('RATE_LIMIT_SECRET', '');
    vi.stubEnv('CONSULT_AI_ENABLED', '1');
    vi.stubEnv('VERCEL_OIDC_TOKEN', 'synthetic-token');
    const request = { method: 'POST', headers: AUTH, body: { action: 'draft', id, context: '합성 문의' } };
    const purged = mockRes();
    await handler({ ...request, body: { ...request.body, id: purgedId } }, purged);
    expect(purged.statusCode).toBe(409);
    const limited = mockRes();
    await handler(request, limited);
    expect(limited.statusCode).toBe(200);
    expect(limited.body).toMatchObject({ source: 'fallback', reason: 'rate_limited' });
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith('https://redis.test'))).toBe(true);
  });

  it('인증된 관리자의 동시 재발송은 한 번만 전송하고 파기 뒤에는 막는다', async () => {
    const id = 'JM-20260719-ABCD';
    const item = { id, status: 'new', receivedAt: '2026-07-19T00:00:00.000Z', name: '고객', phone: '010-0000-0000',
      notification: { status: 'failed', attempts: 1, error: 'telegram_http_429' } };
    const { data, fetchMock } = stubRedis(new Map([[`inquiry:${id}`, JSON.stringify(item)]]), [id]);
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test-token');
    vi.stubEnv('TELEGRAM_CHAT_ID', 'test-chat');
    const redis = fetchMock.getMockImplementation();
    const sent = [];
    fetchMock.mockImplementation((url, options) => {
      if (!String(url).startsWith('https://api.telegram.org/')) return redis(url, options);
      sent.push(JSON.parse(options.body).text);
      return { ok: true, json: async () => ({ ok: true }) };
    });
    const request = { method: 'PATCH', headers: AUTH, body: { id, action: 'retry_notification' } };
    const denied = mockRes();
    await handler({ ...request, headers: {} }, denied);
    expect(denied.statusCode).toBe(401);
    expect(sent).toHaveLength(0);

    const first = mockRes();
    const second = mockRes();
    await Promise.all([handler(request, first), handler(request, second)]);
    expect([first.statusCode, second.statusCode].sort()).toEqual([200, 409]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toContain(item.phone);
    expect(JSON.parse(data.get(`inquiry:${id}`)).notification).toMatchObject({ status: 'sent', attempts: 2 });
    const purged = mockRes();
    await handler({ ...request, method: 'DELETE' }, purged);
    expect(purged.body.item).not.toHaveProperty('notification');
    const afterPurge = mockRes();
    await handler(request, afterPurge);
    expect(afterPurge.statusCode).toBe(409);
    expect(sent).toHaveLength(1);
  });

  it('모든 응답에 no-store·Vary: Origin·nosniff를 붙이고 github.io 출처는 허용하지 않는다', async () => {
    stubRedis();
    const res = mockRes();
    await handler({ method: 'GET', headers: { origin: 'https://sngbusa100-stack.github.io' } }, res);
    expect(res.headers['Cache-Control']).toBe('no-store');
    expect(res.headers['Vary']).toBe('Origin');
    expect(res.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(res.headers['Access-Control-Allow-Origin']).toBe('https://jungmyungoffice.com');
    const local = mockRes();
    await handler({ method: 'GET', headers: { origin: 'http://localhost:5173' } }, local);
    // 운영 허용 목록에 개발용 출처를 두지 않는다(로컬은 vite 프록시로 같은 출처).
    expect(local.headers['Access-Control-Allow-Origin']).toBe('https://jungmyungoffice.com');
  });

  it('토큰이 없거나 틀리면 401', async () => {
    stubRedis();
    const res = mockRes();
    await handler({ method: 'GET', headers: { origin: '' } }, res);
    expect(res.statusCode).toBe(401);

    const res2 = mockRes();
    await handler({ method: 'GET', headers: { authorization: 'Bearer nope', origin: '' } }, res2);
    expect(res2.statusCode).toBe(401);
  });

  it('같은 IP의 11번째 인증 실패는 429이고 정상 토큰은 제한 대상이 아니다', async () => {
    stubRedis();
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const res = mockRes();
      await handler(
        { method: 'GET', headers: { origin: '', authorization: 'Bearer wrong', 'x-forwarded-for': '1.2.3.4' } },
        res,
      );
      expect(res.statusCode).toBe(401);
    }
    const limited = mockRes();
    await handler(
      { method: 'GET', headers: { origin: '', authorization: 'Bearer wrong', 'x-forwarded-for': '1.2.3.4' } },
      limited,
    );
    expect(limited.statusCode).toBe(429);

    const authorized = mockRes();
    await handler({ method: 'GET', headers: { ...AUTH, 'x-forwarded-for': '1.2.3.4' } }, authorized);
    expect(authorized.statusCode).toBe(200);
  });

  it('인증 제한 저장소가 장애여도 틀린 토큰은 401로 거부한다', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));
    const res = mockRes();
    await handler({ method: 'GET', headers: { origin: '', authorization: 'Bearer wrong' } }, res);
    expect(res.statusCode).toBe(401);
  });

  it('저장소 미설정이면 500', async () => {
    vi.stubEnv('KV_REST_API_URL', '');
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    const res = mockRes();
    await handler({ method: 'GET', headers: AUTH }, res);
    expect(res.statusCode).toBe(500);
    expect(res.body.error).toBe('storage_not_configured');
  });

  it('GET은 완료 후 120일 지난 접수를 자동 파기해 돌려준다', async () => {
    const old = buildInquiryRecord(
      { name: '홍길동', phone: '010-1234-5678', topic: '인허가', message: '민감 내용' },
      {},
      { id: 'JM-20260101-OLDD', now: new Date('2026-01-01T03:00:00Z') },
    );
    old.status = 'done';
    old.doneAt = '2026-01-05T03:00:00.000Z'; // 오늘(7-18) 기준 120일 초과
    const recent = buildInquiryRecord(
      { name: '김최근', phone: '010-2222-3333', topic: '국가보훈', message: '최근 문의' },
      {},
      { id: 'JM-20260717-NEWW', now: new Date('2026-07-17T03:00:00Z') },
    );
    const { data, index } = stubRedis();
    data.set('inquiry:JM-20260101-OLDD', JSON.stringify(old));
    data.set('inquiry:JM-20260717-NEWW', JSON.stringify(recent));
    index.push('JM-20260101-OLDD', 'JM-20260717-NEWW');

    const res = mockRes();
    await handler({ method: 'GET', headers: AUTH }, res);
    expect(res.statusCode).toBe(200);

    const oldItem = res.body.items.find((i) => i.id === 'JM-20260101-OLDD');
    expect(oldItem.purged).toBe(true);
    expect(oldItem.name).toBeUndefined();
    const savedOld = JSON.parse(data.get('inquiry:JM-20260101-OLDD'));
    expect(savedOld.purged).toBe(true);
    expect(savedOld.phone).toBeUndefined();

    const newItem = res.body.items.find((i) => i.id === 'JM-20260717-NEWW');
    expect(newItem.purged).toBeUndefined();
    expect(newItem.name).toBe('김최근');
  });

  it('GET은 접수 목록을 돌려준다', async () => {
    const record = buildInquiryRecord(
      { name: '홍길동', phone: '010-1234-5678', topic: '인허가', message: 'm' },
      {},
      { id: 'JM-20260717-AAAA', now: new Date('2026-07-17T03:00:00Z') },
    );
    const { data, index } = stubRedis();
    data.set('inquiry:JM-20260717-AAAA', JSON.stringify(record));
    index.push('JM-20260717-AAAA');

    const res = mockRes();
    await handler({ method: 'GET', headers: AUTH }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].id).toBe('JM-20260717-AAAA');
    expect(res.body.items[0].urgentReasons).toEqual([]);
  });

  it('GET 목록 항목마다 긴급 근거를 붙이고, 파기된 접수는 빈 목록이며 저장하지 않는다', async () => {
    const urgent = buildInquiryRecord(
      { name: '홍길동', phone: '010-1234-5678', topic: '인허가', message: 'm', deadlineReport: 'soon' },
      {},
      { id: 'JM-20260717-URGT', now: new Date('2026-07-17T03:00:00Z') },
    );
    const purged = {
      id: 'JM-20260101-PRGD', schemaVersion: 6, receivedAt: '2026-01-01T03:00:00.000Z', topic: '인허가',
      status: 'done', pipelineStage: 'inquiry', memoCount: 0, purged: true, purgedAt: '2026-05-01T00:00:00.000Z',
    };
    const { data, index } = stubRedis();
    data.set(`inquiry:${urgent.id}`, JSON.stringify(urgent));
    data.set(`inquiry:${purged.id}`, JSON.stringify(purged));
    index.push(urgent.id, purged.id);

    const res = mockRes();
    await handler({ method: 'GET', headers: AUTH }, res);
    const byId = Object.fromEntries(res.body.items.map((i) => [i.id, i]));
    expect(byId[urgent.id].urgentReasons).toEqual(['selfReported']);
    expect(byId[purged.id].urgentReasons).toEqual([]);
    expect(JSON.parse(data.get(`inquiry:${urgent.id}`)).urgentReasons).toBeUndefined();
  });

  it.each([
    ['purge', 'schedule'], ['ack', 'schedule'], ['schedule', 'ack'],
    ['schedule', 'memo'], ['schedule', 'schedule'],
  ])('concurrent %s then %s preserves the winning write', async (first, second) => {
    const { data } = stubRedis();
    const id = 'JM-RACE';
    const key = 'inquiry:' + id;
    data.set(key, JSON.stringify({ id, name: 'private', status: 'new', memos: [] }));
    vi.stubEnv('CONNECTOR_TOKEN', 'connector-secret');
    const send = async (action, date) => {
      const res = mockRes();
      if (action === 'ack') {
        await connector({ method: 'PATCH', headers: { authorization: 'Bearer connector-secret' },
          body: { id, localCaseId: 'CASE-1' } }, res);
      } else {
        const body = action === 'schedule' ? { id, followUpDate: date } : { id, memo: 'memo' };
        await handler({ method: action === 'purge' ? 'DELETE' : 'PATCH', headers: AUTH, body }, res);
      }
      return res.statusCode;
    };
    expect(await Promise.all([send(first, '2028-02-28'), send(second, '2028-02-29')])).toEqual([200, 409]);
    const saved = JSON.parse(data.get(key));
    if (first === 'purge') {
      expect(saved.purged).toBe(true);
      expect(saved.name).toBeUndefined();
      expect(saved.followUpDate).toBeUndefined();
    } else if (first === 'ack') {
      expect(saved.localCaseId).toBe('CASE-1');
      expect(saved.pulledAt).toBeTruthy();
    } else {
      expect(saved.followUpDate).toBe('2028-02-28');
    }
  });

  it('rejects a date on a completed inquiry without saving any part of the patch', async () => {
    const { data } = stubRedis();
    const record = { id: 'JM-D', status: 'done', memos: [] };
    data.set('inquiry:JM-D', JSON.stringify(record));
    const res = mockRes();
    await handler({ method: 'PATCH', headers: AUTH,
      body: { id: record.id, memo: 'memo', followUpDate: '2028-02-29' } }, res);
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(data.get('inquiry:JM-D'))).toEqual(record);
  });

  it('followUpDate PATCH sets and clears the stored date independently of status', async () => {
    const { data } = stubRedis();
    const id = 'JM-F';
    data.set('inquiry:' + id, JSON.stringify({ id, status: 'on_hold' }));
    for (const followUpDate of ['2028-02-29', null]) {
      const res = mockRes();
      await handler({ method: 'PATCH', headers: AUTH, body: { id, followUpDate } }, res);
      expect(res.statusCode).toBe(200);
      const saved = JSON.parse(data.get('inquiry:' + id));
      expect(saved.status).toBe('on_hold');
      expect(saved.followUpDate ?? null).toBe(followUpDate);
    }
  });

  it('PATCH는 상태·메모를 반영해 저장한다', async () => {
    const record = buildInquiryRecord(
      { name: '홍길동', phone: '010-1234-5678', topic: '인허가', message: '' },
      {},
      { id: 'JM-20260717-BBBB', now: new Date('2026-07-17T03:00:00Z') },
    );
    const { data } = stubRedis();
    data.set('inquiry:JM-20260717-BBBB', JSON.stringify(record));

    const res = mockRes();
    await handler(
      {
        method: 'PATCH',
        headers: AUTH,
        body: { id: 'JM-20260717-BBBB', status: 'in_progress', memo: '1차 전화 완료' },
      },
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.item.status).toBe('in_progress');
    expect(res.body.item.memos).toHaveLength(1);

    const saved = JSON.parse(data.get('inquiry:JM-20260717-BBBB'));
    expect(saved.status).toBe('in_progress');
  });

  it('PATCH·DELETE 응답 항목에도 긴급 근거를 붙여 화면 배지가 유지되고, 저장하지는 않는다', async () => {
    const record = buildInquiryRecord(
      { name: '홍길동', phone: '010-1234-5678', topic: '인허가', message: '', deadlineReport: 'soon' },
      {},
      { id: 'JM-20260717-CCCC', now: new Date('2026-07-17T03:00:00Z') },
    );
    const { data } = stubRedis();
    data.set('inquiry:JM-20260717-CCCC', JSON.stringify(record));

    const patched = mockRes();
    await handler({ method: 'PATCH', headers: AUTH, body: { id: record.id, status: 'in_progress' } }, patched);
    expect(patched.body.item.urgentReasons).toEqual(['selfReported']);
    expect(JSON.parse(data.get(`inquiry:${record.id}`)).urgentReasons).toBeUndefined();

    const deleted = mockRes();
    await handler({ method: 'DELETE', headers: AUTH, body: { id: record.id } }, deleted);
    expect(deleted.body.item.purged).toBe(true);
    expect(deleted.body.item.urgentReasons).toEqual([]);
    expect(JSON.parse(data.get(`inquiry:${record.id}`)).urgentReasons).toBeUndefined();
  });

  it('없는 접수는 404, 잘못된 패치는 400', async () => {
    stubRedis();
    const res = mockRes();
    await handler({ method: 'PATCH', headers: AUTH, body: { id: 'JM-NOPE', status: 'done' } }, res);
    expect(res.statusCode).toBe(404);

    const record = buildInquiryRecord(
      { name: 'a', phone: '010-0000-0000', topic: '인허가', message: '' },
      {},
      { id: 'JM-X' },
    );
    const { data } = stubRedis();
    data.set('inquiry:JM-X', JSON.stringify(record));
    const res2 = mockRes();
    await handler({ method: 'PATCH', headers: AUTH, body: { id: 'JM-X', status: 'weird' } }, res2);
    expect(res2.statusCode).toBe(400);
  });

  it('DELETE는 개인정보를 파기하고 통계 필드만 남긴다', async () => {
    const record = buildInquiryRecord(
      { name: '홍길동', phone: '010-1234-5678', topic: '국가보훈', message: '비밀' },
      {},
      { id: 'JM-20260717-CCCC', now: new Date('2026-07-17T03:00:00Z') },
    );
    const { data } = stubRedis();
    data.set('inquiry:JM-20260717-CCCC', JSON.stringify(record));

    const res = mockRes();
    await handler({ method: 'DELETE', headers: AUTH, body: { id: 'JM-20260717-CCCC' } }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.item.purged).toBe(true);

    const saved = JSON.parse(data.get('inquiry:JM-20260717-CCCC'));
    expect(saved.name).toBeUndefined();
    expect(saved.phone).toBeUndefined();
    expect(saved.message).toBeUndefined();
    expect(saved.topic).toBe('국가보훈');

    // 파기된 건은 상태만 바꿀 수 있고, 개인정보 필드는 되살아나지 않는다
    const res2 = mockRes();
    await handler(
      { method: 'PATCH', headers: AUTH, body: { id: 'JM-20260717-CCCC', status: 'done' } },
      res2,
    );
    expect(res2.statusCode).toBe(200);
    expect(res2.body.item.status).toBe('done');
    const resaved = JSON.parse(data.get('inquiry:JM-20260717-CCCC'));
    expect(resaved).toMatchObject({ purged: true, status: 'done', topic: '국가보훈' });
    expect(resaved.name).toBeUndefined();
    expect(resaved.memos).toBeUndefined();
    expect(resaved.doneAt).toBeUndefined();
  });

  it('파기된 건의 메모·수임 단계 변경, 재파기, 잘못된 상태는 거절한다', async () => {
    const { data } = stubRedis();
    const purged = {
      id: 'JM-P', schemaVersion: 1, receivedAt: '2026-07-18T14:06:03.000Z', topic: '인허가',
      status: 'new', pipelineStage: 'inquiry', memoCount: 0, purged: true, purgedAt: '2026-07-20T00:00:00.000Z',
    };
    data.set('inquiry:JM-P', JSON.stringify(purged));
    const cases = [
      [{ method: 'PATCH', body: { id: 'JM-P', status: 'done', followUpDate: null } }, 409],
      [{ method: 'PATCH', body: { id: 'JM-P', memo: '메모' } }, 409],
      [{ method: 'PATCH', body: { id: 'JM-P', status: 'done', memo: '메모' } }, 409],
      [{ method: 'PATCH', body: { id: 'JM-P', pipelineStage: 'retained' } }, 409],
      [{ method: 'DELETE', body: { id: 'JM-P' } }, 409],
      [{ method: 'PATCH', body: { id: 'JM-P', status: 'weird' } }, 400],
    ];
    for (const [req, code] of cases) {
      const res = mockRes();
      await handler({ ...req, headers: AUTH }, res);
      expect(res.statusCode).toBe(code);
    }
    expect(JSON.parse(data.get('inquiry:JM-P'))).toEqual(purged);
  });
});

describe('관리자 비밀번호 로그인', () => {
  const password = '가상 시험용 passphrase!';
  const salt = '11'.repeat(16);
  const digest = scryptSync(password, Buffer.from(salt, 'hex'), 64).toString('hex');
  const hash = ['scrypt', salt, digest].join('$');

  beforeEach(() => {
    vi.stubEnv('ADMIN_TOKEN', 'test-admin-key');
    vi.stubEnv('ADMIN_PASSWORD_HASH', hash);
    vi.stubEnv('KV_REST_API_URL', 'https://redis.test');
    vi.stubEnv('KV_REST_API_TOKEN', 'redis-token');
    stubRedis();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function login(value, headers = {}) {
    const res = mockRes();
    await handler({ method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: { password: value } }, res);
    return res;
  }

  async function dashboard(token) {
    const res = mockRes();
    await handler({ method: 'GET', headers: { authorization: 'Bearer ' + token } }, res);
    return res.statusCode;
  }

  it('비밀번호 확인 후 관리자 API에 쓸 30일 인증값을 발급한다', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const res = await login(password);
    expect(res.statusCode).toBe(200);
    const { sessionToken } = res.body;
    expect(sessionToken).toEqual(expect.any(String));
    expect(sessionToken).not.toBe(password);
    expect(sessionToken).not.toBe(process.env.ADMIN_TOKEN);
    expect(res.headers['Cache-Control']).toContain('no-store');
    expect(await dashboard(sessionToken)).toBe(200);
    vi.setSystemTime(Date.now() + 30 * 86400 * 1000);
    expect(await dashboard(sessionToken)).toBe(401);
  });

  it('비밀번호나 서버 인증 키 변경 시 이전 세션이 만료된다', async () => {
    const res = await login(password);
    expect(res.statusCode).toBe(200);
    vi.stubEnv('ADMIN_TOKEN', 'new-server-key');
    expect(await dashboard(res.body.sessionToken)).toBe(401);
    vi.stubEnv('ADMIN_TOKEN', 'test-admin-key');
    vi.stubEnv('ADMIN_PASSWORD_HASH', hash.replace(salt, '22'.repeat(16)));
    expect(await dashboard(res.body.sessionToken)).toBe(401);
  });

  it('잘못된 비밀번호·단순 폼 전송·설정 누락을 거부한다', async () => {
    expect((await login('틀린 비밀번호')).statusCode).toBe(401);
    expect((await login(password, { 'content-type': 'text/plain' })).statusCode).toBe(415);
    vi.stubEnv('ADMIN_PASSWORD_HASH', '');
    expect((await login(password)).statusCode).toBe(503);
  });

  it.each([null, 'NaN', 0, -1, 1.5, true])('제한기가 올바른 횟수를 돌려주지 않으면 로그인할 수 없다 (%s)', async (count) => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => [{ result: count }, { result: 1 }],
    })));
    expect((await login(password)).statusCode).toBe(503);
  });
  it('여러 IP로 나눠 시도해도 전체 시도는 시간당 10회까지만 받는다', async () => {
    for (let i = 0; i < 10; i++) await login('000000', { 'x-forwarded-for': `198.51.100.${i}` });
    expect((await login(password, { 'x-forwarded-for': '198.51.100.99' })).statusCode).toBe(429);
  });
  describe('기억한 기기 키(로그인 잠금 방해 막기, 2026-12-16)', () => {
    function lockAll() {
      return Promise.all(Array.from({ length: 10 }, (_, i) => login('000000', { 'x-forwarded-for': `198.51.100.${i}` })));
    }
    async function loginWithDevice(value, deviceKey, headers = {}) {
      const res = mockRes();
      await handler({ method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: { password: value, deviceKey } }, res);
      return res;
    }
    function telegramCalls() {
      return fetch.mock.calls.filter(([url]) => String(url).startsWith('https://api.telegram.org/'));
    }

    it('로그인하면 기억한 기기 키를 주고, 이 키로는 관리자 API를 쓸 수 없다', async () => {
      const { deviceKey, sessionToken } = (await login(password)).body;
      expect(deviceKey).toMatch(/^jmd1\.\d{10}\.[a-f0-9]{32}\.[a-f0-9]{64}$/);
      expect(deviceKey).not.toBe(sessionToken);
      expect(await dashboard(deviceKey)).toBe(401);
    });

    it('남이 전체 시도를 채워 잠가도 기억한 기기는 로그인한다', async () => {
      const { deviceKey } = (await login(password)).body;
      await lockAll();
      expect((await login(password, { 'x-forwarded-for': '203.0.113.7' })).statusCode).toBe(429);
      const res = await loginWithDevice(password, deviceKey, { 'x-forwarded-for': '203.0.113.7' });
      expect(res.statusCode).toBe(200);
      expect(res.body.sessionToken).toEqual(expect.any(String));
    });

    it('기억한 기기도 틀린 비밀번호는 거부하고, 그 기기 몫은 시간당 10회까지만 받는다', async () => {
      const { deviceKey } = (await login(password)).body;
      expect((await loginWithDevice('000000', deviceKey)).statusCode).toBe(401);
      for (let i = 0; i < 9; i++) await loginWithDevice('000000', deviceKey);
      expect((await loginWithDevice(password, deviceKey)).statusCode).toBe(429);
    });

    it('위조·만료·비밀번호 변경 뒤의 기기 키는 일반 제한을 받는다', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const { deviceKey } = (await login(password)).body;
      await lockAll();
      const forged = deviceKey.slice(0, -1) + (deviceKey.endsWith('0') ? '1' : '0');
      expect((await loginWithDevice(password, forged)).statusCode).toBe(429);
      expect((await loginWithDevice(password, 'jmd1.9999999999.' + 'a'.repeat(32) + '.' + 'b'.repeat(64))).statusCode).toBe(429);
      vi.setSystemTime(Date.now() + 366 * 86400 * 1000);
      expect((await loginWithDevice(password, deviceKey)).statusCode).toBe(429);
    });

    it('전체 잠금이 걸리면 사무소 텔레그램으로 한 번만 알린다', async () => {
      vi.stubEnv('TELEGRAM_BOT_TOKEN', 'bot-token');
      vi.stubEnv('TELEGRAM_CHAT_ID', 'chat');
      const base = fetch.getMockImplementation();
      fetch.mockImplementation(async (url, options) => (String(url).startsWith('https://api.telegram.org/')
        ? { ok: true, json: async () => ({ ok: true }) }
        : base(url, options)));
      await lockAll();
      expect(telegramCalls()).toHaveLength(0);
      for (let i = 0; i < 3; i++) await login('000000', { 'x-forwarded-for': `203.0.113.${i}` });
      expect(telegramCalls()).toHaveLength(1);
      const text = JSON.parse(telegramCalls()[0][1].body).text;
      expect(text).toContain('관리자 로그인 잠금');
      expect(text).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
    });
  });

  it('로그인 요청 제한과 제한기 장애 시 비밀번호를 검증하지 않는다', async () => {
    for (let i = 0; i < 10; i++) await login('틀린 비밀번호');
    expect((await login(password)).statusCode).toBe(429);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect((await login(password)).statusCode).toBe(503);
  });
});
