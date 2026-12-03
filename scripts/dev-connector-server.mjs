// 개발용 왕복 실측 서버 — 운영 Upstash·운영 접수를 건드리지 않고 로컬 연동기를 시험한다.
// 실제 api/connector.js 핸들러를 메모리 저장소(Upstash REST 흉내)에 붙여 띄운다.
// 관리자 쪽 동작(상담 메모·상담 확정본)은 실제 api/admin.js 핸들러를 같은 프로세스 안에서 가짜 req/res로 불러 만든다(ADMIN_TOKEN=dev-admin).
//   node scripts/dev-connector-server.mjs [포트=3399]
// 로컬 행정심판 시스템에서: CONNECTOR_BASE_URL=http://127.0.0.1:3399/api/connector CONNECTOR_TOKEN=dev-connector
//   python -m admin_appeal.connector.pull_inquiries --db <임시 DB 경로>
//   ⚠ --db를 빼면 운영 DB(data/admin_appeal.db)에 시험 접수가 들어가고 91일 건은 자동 종결된다. 반드시 임시 DB를 쓴다.
// 시험용 접수 6건(비자·음주운전·91일 지난 인허가·기한 자가 응답 영업정지·실제 visa-handoff→consult 경로로 만든 비자 진단 첨부 JM-DEV-HANDOFF·
//   상담 메모가 붙은 음주운전 JM-DEV-OUTCOME)을 미리 넣는다.
// 마지막에 저장되는 접수는 JM-DEV-OUTCOME(상담 메모 붙임까지 끝나야 준비 완료 — 나머지 5건은 그 앞에 모두 저장된다).
// 외부 발송 금지: 시작할 때 텔레그램·AI·Turnstile·운영 Redis 환경변수를 지우고, 127.0.0.1이 아닌 주소로 나가는 fetch는 막는다(준비 완료 로그에 차단 건수).
// CONSULT_OPEN='true'는 이 프로세스 안에서만 켠다(consult·visa-handoff 핸들러를 쓰기 위함). GET /__dump?id=… 로 저장 상태를 본다.
// POST /__confirm-outcome?id=… : 그 접수의 다음 상담 확정본 개정을 실제 admin 핸들러(PATCH consultationOutcome, confirm)로 확정하고
//   {ok, revision}을 돌려준다. 호출할 때마다 문구가 달라져 새 개정이 된다. connector는 접수가 pull(ACK)된 뒤에야 확정본을 내보내므로 시작 때는 만들지 않는다.
// PC 저장소 tests/test_homepage_roundtrip.py가 이 서버와 시험 접수 6건으로 실제 왕복(수집·ACK·상태·확정본·사건 전환·파기)을 시험한다 — connector·admin이나 이 파일을 바꾸면 그 시험도 돌린다.
import http from 'node:http';

const port = Number(process.argv[2] ?? 3399);
const data = new Map();
const index = new Map(); // id → score

function apply(cmd) {
  const [name, ...args] = cmd;
  switch (name) {
    case 'EVAL': {
      const [, , key, expected, next] = args;
      if (data.get(key) !== expected) return 0;
      data.set(key, next);
      return 1;
    }
    case 'GET': return data.get(args[0]) ?? null;
    case 'SET': { // SET key value [NX] [EX n] — 만료(EX)는 시험 시간 안이라 무시한다
      if (args.includes('NX') && data.has(args[0])) return null;
      data.set(args[0], args[1]);
      return 'OK';
    }
    case 'GETDEL': { const value = data.get(args[0]) ?? null; data.delete(args[0]); return value; }
    case 'DEL': return data.delete(args[0]) ? 1 : 0;
    case 'ZREM': return index.delete(args[1]) ? 1 : 0; // [key, member]
    case 'MGET': return args.map((key) => data.get(key) ?? null);
    case 'ZADD': index.set(args[2], Number(args[1])); return 1; // [key, score, member]
    case 'ZRANGE': {
      const ids = [...index.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
      return ids.slice(Number(args[1]), Number(args[2]) + 1); // [key, start, stop, REV]
    }
    case 'INCR': { const n = Number(data.get(args[0]) ?? 0) + 1; data.set(args[0], String(n)); return n; }
    case 'EXPIRE': return 1;
    default: throw new Error(`unsupported ${name}`);
  }
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => resolve(raw));
  });
}

/** 실제 핸들러를 프로세스 안 가짜 req/res로 불러 {status, payload}를 받는다. */
function callHandler(fn, req) {
  return new Promise((resolve, reject) => {
    const headers = {};
    const fake = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      setHeader(name, value) { headers[name.toLowerCase()] = value; },
      getHeader(name) { return headers[name.toLowerCase()]; },
      json(payload) { resolve({ status: this.statusCode, payload }); return this; },
      end() { resolve({ status: this.statusCode, payload: null }); return this; },
    };
    Promise.resolve(fn(req, fake)).catch(reject);
  });
}

const callAdmin = (method, body) => callHandler(adminHandler, {
  method, headers: { authorization: `Bearer ${process.env.ADMIN_TOKEN}` }, query: {}, body,
});

/** 다음 개정을 확정한다. 사실은 메모 문장에서 고르고 개정마다 내용이 달라진다(같은 내용은 write_conflict). */
async function confirmNextOutcome(id) {
  const record = await store.get(id);
  if (!record) return { status: 404, payload: { ok: false, error: 'not_found' } };
  const revision = (record.consultationOutcome?.revision ?? 0) + 1;
  const sentences = (record.memos ?? []).flatMap((memo, memoIndex) =>
    memoSentences(memo.text).map((text, sentenceIndex) => ({ text, source: { memoIndex, sentenceIndex } })));
  if (sentences.length < 5) return { status: 409, payload: { ok: false, error: 'memo_sentences_needed' } };
  // 개정 1은 사실 3개(진술·확인·약속), 개정이 올라갈 때마다 약속을 하나씩 더해 5개까지 늘린다(원문과 다른 편집은 공개 선택 충돌이라 쓰지 않는다).
  const kinds = ['customer_statement', 'document_verified', 'commitment', 'commitment', 'commitment'];
  const facts = sentences.slice(0, Math.min(2 + revision, 5)).map(({ text, source }, index) =>
    ({ kind: kinds[index], text, source, forCustomer: true }));
  const documents = [
    { kind: 'customer_reply', text: buildOutcomeDocument('customer_reply', facts) },
    { kind: 'document_request', text: buildOutcomeDocument('document_request', facts) },
    { kind: 'fact_summary', text: buildOutcomeDocument('fact_summary', facts) },
  ];
  const result = await callAdmin('PATCH', {
    id,
    consultationOutcome: {
      expectedRevision: revision - 1, reviewedMemoCount: record.memos.length, confirm: true, reviewedDocuments: true,
      customerText: '', internalPlan: '', evidence: '', nextAction: `자료 확인 (개정 ${revision})`, facts, documents,
    },
  });
  return result.status === 200
    ? { status: 200, payload: { ok: true, revision: result.payload.item.consultationOutcome.revision } }
    : result;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  const raw = await readBody(req);
  const send = (code, payload) => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
  };
  if (url.pathname === '/redis/multi-exec') {
    send(200, JSON.parse(raw).map((cmd) => ({ result: apply(cmd) })));
    return;
  }
  if (url.pathname === '/redis') {
    send(200, { result: apply(JSON.parse(raw)) });
    return;
  }
  if (url.pathname === '/__dump') {
    const value = data.get(`inquiry:${url.searchParams.get('id')}`);
    send(value ? 200 : 404, value ? JSON.parse(value) : { error: 'not_found' });
    return;
  }
  if (url.pathname === '/__confirm-outcome' && req.method === 'POST') {
    const result = await confirmNextOutcome(url.searchParams.get('id') ?? '');
    send(result.status, result.payload);
    return;
  }
  if (url.pathname === '/api/connector') {
    const result = await callHandler(connectorHandler, {
      method: req.method, headers: req.headers, query: Object.fromEntries(url.searchParams),
      body: raw ? JSON.parse(raw) : undefined,
    });
    send(result.status, result.payload);
    return;
  }
  send(404, { error: 'not_found' });
});

// 외부 서비스 환경변수를 모두 지운다(빈 값이 아니라 삭제). 셸에 운영 값이 남아 있어도 텔레그램·AI·운영 Redis로 가지 않게 한다.
for (const name of Object.keys(process.env)) {
  if (/TELEGRAM|GEMINI|OPENAI|ANTHROPIC|TURNSTILE|CAPTCHA|UPSTASH|^KV_|^VERCEL|CONSULT_AI|CONSULT_OUTCOME|CRON_SECRET|RATE_LIMIT_SECRET|ALLOWED_ORIGINS/i.test(name)) delete process.env[name];
}
// 그래도 새는 길이 있을까 봐 마지막 방어선: 127.0.0.1이 아닌 주소로 나가는 fetch는 오류로 막고 센다(핸들러는 오류를 삼키므로 건수로 확인한다).
const realFetch = globalThis.fetch;
const blockedFetches = [];
globalThis.fetch = (input, init) => {
  const target = String(input?.url ?? input);
  if (new URL(target).hostname !== '127.0.0.1') {
    blockedFetches.push(target);
    console.error(`[dev-connector] 외부 fetch 차단: ${target}`);
    return Promise.reject(new Error(`dev 서버는 외부 주소로 나가지 않는다: ${target}`));
  }
  return realFetch(input, init);
};
process.env.KV_REST_API_URL = `http://127.0.0.1:${port}/redis`;
process.env.KV_REST_API_TOKEN = 'dev-redis';
process.env.CONNECTOR_TOKEN = 'dev-connector';
process.env.ADMIN_TOKEN = 'dev-admin';
process.env.CONSULT_OPEN = 'true'; // consult·visa-handoff는 개업 전이면 503이라 이 프로세스 안에서만 연다
const { default: connectorHandler } = await import('../api/connector.js');
const { default: adminHandler } = await import('../api/admin.js');
const { default: consultHandler } = await import('../api/consult.js');
const { default: visaHandoffHandler } = await import('../api/visa-handoff.js');
const { buildOutcomeDocument, memoSentences } = await import('../api/_outcome-facts.mjs');
const { buildInquiryRecord, createInquiryStore, redisConfig } = await import('../api/_store.mjs');

await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
const store = createInquiryStore(redisConfig());
const day = 24 * 60 * 60 * 1000;
await store.save(buildInquiryRecord({
  name: '응우옌(시험)', phone: '010-0000-0001', topic: '출입국 · 비자', message: '체류기간 연장 보완요청 마감이 다가옵니다.',
  visaIntake: { requester: 'self', stayStatus: 'near-expiry', currentStatus: 'work', goal: 'extend', stage: 'supplement',
    receivedDate: '2026-10-10', deadlineDate: '2026-10-24', language: 'vi', deadlineFirst: true },
  attribution: { source: 'jm_visa_precheck' },
}, { origin: 'http://localhost' }, { id: 'JM-DEV-VISA', now: new Date(Date.now() - 2 * 60 * 60 * 1000) }));
await store.save(buildInquiryRecord({
  name: '홍길동(시험)', phone: '010-0000-0002', topic: '음주운전 면허 구제', message: '면허 취소 통지',
}, {}, { id: 'JM-DEV-DUI', now: new Date(Date.now() - 60 * 60 * 1000) }));
await store.save(buildInquiryRecord({
  name: '김오래(시험)', phone: '010-0000-0003', topic: '인허가', message: '91일 전 문의',
}, {}, { id: 'JM-DEV-OLD', now: new Date(Date.now() - 91 * day) }));
// 기한 자가 응답(docs/2026-10-21-deadline-signal-plan.md): GET에 urgentReasons ['selfReported']가 붙는다.
await store.save(buildInquiryRecord({
  name: '이급함(시험)', phone: '010-0000-0004', topic: '영업정지 · 행정심판', message: '사전통지 받음', deadlineReport: 'unknown',
}, {}, { id: 'JM-DEV-DEADLINE', now: new Date(Date.now() - 30 * 60 * 60 * 1000) }));
// 비자 진단 전달 시험: 고객 경로 그대로 실제 핸들러만 쓴다.
//   visa-handoff(진단 답 → 토큰) → visa-handoff action:'consume'(상담 신청서가 토큰으로 진단을 받음) → consult(진단을 붙인 접수).
// consult는 접수번호를 무작위로 만들고 외부에서 정할 길이 없어, 저장된 뒤 같은 내용을 JM-DEV-HANDOFF로 옮긴다(핸들러를 안 고치는 가장 간단한 방법).
const customerRequest = (body) => ({
  method: 'POST', headers: { origin: 'https://visa.jungmyungoffice.com', 'x-forwarded-for': '127.0.0.1' }, query: {}, body,
});
const handoff = await callHandler(visaHandoffHandler, customerRequest({
  schemaVersion: 1, visaSlug: 'e7', language: 'vi', consent: true,
  answers: { stayStatus: 'near-expiry', stayHistory: 'none', e7Occupation: 'confirmed', e7Contract: 'partial', e7Wage: 'meets' },
}));
if (handoff.status !== 201) throw new Error(`시험 비자 진단 전달 실패: ${JSON.stringify(handoff.payload)}`);
const consumed = await callHandler(visaHandoffHandler, customerRequest({ action: 'consume', token: handoff.payload.token }));
if (consumed.status !== 200) throw new Error(`시험 비자 진단 토큰 사용 실패: ${JSON.stringify(consumed.payload)}`);
const consult = await callHandler(consultHandler, customerRequest({
  name: '쩐(시험)', phone: '010-0000-0006', topic: '출입국 · 비자', message: '근로계약 갱신 때문에 체류기간 연장이 궁금합니다.', consent: true,
  visaDiagnosis: consumed.payload.visaDiagnosis, sourcePath: '/result?visa=e7', attribution: { source: 'jm_visa_precheck' },
  visaIntake: { requester: 'self', currentStatus: 'work', goal: 'extend', stage: 'not-applied', language: 'vi' },
}));
if (consult.status !== 200 || !consult.payload.ok) throw new Error(`시험 비자 상담 접수 실패: ${JSON.stringify(consult.payload)}`);
const handoffRecord = await store.get(consult.payload.id);
await store.remove(consult.payload.id);
await store.save({ ...handoffRecord, id: 'JM-DEV-HANDOFF' });
// 상담 확정본 시험용: 문장 5개인 상담 메모를(개정마다 사실을 하나씩 더 고른다) 실제 admin 핸들러로 붙인다(맨 마지막 저장).
await store.save(buildInquiryRecord({
  name: '박확정(시험)', phone: '010-0000-0005', topic: '음주운전 면허 구제', message: '면허 취소 통지를 받았고 상담을 마쳤습니다.',
}, {}, { id: 'JM-DEV-OUTCOME', now: new Date(Date.now() - 15 * 60 * 1000) }));
const memoResult = await callAdmin('PATCH', {
  id: 'JM-DEV-OUTCOME',
  memo: [
    '고객은 혈중알코올농도 0.08로 면허취소 통지를 받았다고 진술했다.', '통지서 사본을 보고 취소일을 확인했다.',
    '다음 주까지 재직증명서를 보내 주기로 했다.', '사무소는 이번 주 안에 처분 근거를 검토해 알려 주기로 했다.',
    '이의신청 기한 전에 한 번 더 통화하기로 했다.',
  ].join('\n'),
});
if (memoResult.status !== 200) throw new Error(`시험 상담 메모 저장 실패: ${JSON.stringify(memoResult.payload)}`);
console.log(`[dev-connector] http://127.0.0.1:${port}/api/connector (token dev-connector) — 시험 접수 6건 준비, 외부 fetch 차단 ${blockedFetches.length}건`);
