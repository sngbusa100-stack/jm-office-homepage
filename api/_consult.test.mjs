import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import handler from './consult.js';

// BotID 판정은 Vercel 서비스가 하므로 시험에서는 흉내 낸다(기본은 사람).
const botid = vi.hoisted(() => ({ verdict: { isBot: false }, error: null, calls: [] }));
vi.mock('botid/server', () => ({
  checkBotId: async (options) => {
    botid.calls.push(options);
    if (botid.error) throw botid.error;
    return botid.verdict;
  },
}));

const validBody = {
  name: '홍길동',
  phone: '010-1234-5678',
  topic: '음주운전 면허 구제',
  message: '상담을 요청합니다.',
  consent: true,
  company: '',
  submissionId: 'submission-12345678',
};

function responseRecorder() {
  return {
    statusCode: 0,
    body: null,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader(name, value) { this.headers[name] = value; },
    end() {},
  };
}

function createBackend() {
  const values = new Map();
  const index = new Map();
  const telegramTexts = [];
  const state = { telegramOk: true, partialSave: false, failEnsure: false };

  function execute(command) {
    const [name, ...args] = command;
    if (name === 'INCR') {
      const value = Number(values.get(args[0]) ?? 0) + 1;
      values.set(args[0], String(value));
      return value;
    }
    if (name === 'EXPIRE') return 1;
    if (name === 'SET') {
      const [key, value] = args;
      if (args.includes('NX') && values.has(key)) return null;
      values.set(key, value);
      return 'OK';
    }
    if (name === 'EVAL') {
      const [, , key, previous, next] = args;
      if (values.get(key) !== previous) return 0;
      values.set(key, next);
      return 1;
    }
    if (name === 'GET') return values.get(args[0]) ?? null;
    if (name === 'ZADD') {
      const added = index.has(args[2]) ? 0 : 1;
      index.set(args[2], Number(args[1]));
      return added;
    }
    throw new Error(`unsupported:${name}`);
  }

  const fetch = vi.fn(async (url, init = {}) => {
    if (String(url).startsWith('https://api.telegram.org/')) {
      telegramTexts.push(JSON.parse(init.body).text);
      return { ok: state.telegramOk, status: state.telegramOk ? 200 : 429, json: async () => ({ ok: state.telegramOk }) };
    }
    const command = JSON.parse(init.body);
    if (String(url).endsWith('/multi-exec')) {
      if (state.saveUnavailable) return { ok: false, status: 503 };
      if (state.partialSave && command[0]?.[0] === 'SET' && String(command[0]?.[1]).startsWith('inquiry:')) {
        execute(command[0]);
        return { ok: true, json: async () => [{ result: 'OK' }, { error: 'ERR index' }] };
      }
      return { ok: true, json: async () => command.map((item) => ({ result: execute(item) })) };
    }
    if (state.failEnsure && command[0] === 'ZADD') {
      return { ok: false, status: 503, json: async () => ({}) };
    }
    return { ok: true, json: async () => ({ result: execute(command) }) };
  });

  return { fetch, values, index, telegramTexts, state };
}

async function invoke(body = validBody, headers = {}) {
  const req = { method: 'POST', body, headers: { origin: 'https://example.test', ...headers } };
  const res = responseRecorder();
  await handler(req, res);
  return res;
}

beforeEach(() => {
  vi.stubEnv('CONSULT_OPEN', 'true');
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'token');
  vi.stubEnv('TELEGRAM_CHAT_ID', 'chat');
  vi.stubEnv('KV_REST_API_URL', 'https://redis.test');
  vi.stubEnv('KV_REST_API_TOKEN', 'redis-token');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  botid.verdict = { isBot: false };
  botid.error = null;
  botid.calls.length = 0;
});

describe('상담 접수 봇 차단(BotID, 2026-12-16)', () => {
  it('봇으로 판정되면 저장·알림 없이 403을 돌려준다', async () => {
    botid.verdict = { isBot: true };
    const backend = createBackend();
    vi.stubGlobal('fetch', backend.fetch);
    const res = await invoke();
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ ok: false, error: 'bot_detected' });
    expect(backend.fetch).not.toHaveBeenCalled();
  });

  it('요청 헤더를 넘겨 판정을 받는다(Vercel 함수는 Next.js 요청 문맥이 없을 수 있음)', async () => {
    vi.stubGlobal('fetch', createBackend().fetch);
    await invoke(validBody, { 'x-test': '1' });
    expect(botid.calls[0].advancedOptions.headers['x-test']).toBe('1');
  });

  it('접수가 닫혀 있어도 봇 판정을 먼저 한다(미리보기에서 판정을 시험할 수 있게)', async () => {
    vi.stubEnv('CONSULT_OPEN', 'false');
    botid.verdict = { isBot: true };
    expect((await invoke()).statusCode).toBe(403);
  });

  it('판정 서비스 장애 때는 접수를 막지 않는다(IP 제한·허니팟은 그대로)', async () => {
    botid.error = new Error('botid offline');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', createBackend().fetch);
    expect((await invoke()).statusCode).toBe(200);
  });
});

describe('상담 API 핸들러', () => {
  it('개업 게이트가 닫히면 저장·알림 없이 503을 반환한다', async () => {
    vi.stubEnv('CONSULT_OPEN', 'false');
    const backend = createBackend();
    vi.stubGlobal('fetch', backend.fetch);
    const res = await invoke();
    expect(res.statusCode).toBe(503);
    expect(backend.fetch).not.toHaveBeenCalled();
  });

  it('응답에 no-store·Vary: Origin·nosniff를 붙이고 github.io 출처는 허용하지 않는다', async () => {
    const backend = createBackend();
    vi.stubGlobal('fetch', backend.fetch);
    const res = await invoke(validBody, { origin: 'https://sngbusa100-stack.github.io' });
    expect(res.headers['Cache-Control']).toBe('no-store');
    expect(res.headers['Vary']).toBe('Origin');
    expect(res.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(res.headers['Access-Control-Allow-Origin']).toBe('https://jungmyungoffice.com');
  });

  it('정상 접수는 저장하고 개인정보 없는 알림을 보낸다', async () => {
    const backend = createBackend();
    vi.stubGlobal('fetch', backend.fetch);
    const res = await invoke();
    expect(res.statusCode).toBe(200);
    expect(res.body.id).toMatch(/^JM-/);
    expect(backend.values.has(`inquiry:${res.body.id}`)).toBe(true);
    expect(JSON.parse(backend.values.get(`inquiry:${res.body.id}`)).notification).toMatchObject({ status: 'sent', attempts: 1 });
    expect(backend.telegramTexts[0]).toContain(`접수번호: ${res.body.id}`);
    expect(backend.telegramTexts[0]).not.toContain('홍길동');
    expect(backend.telegramTexts[0]).not.toContain('010-1234-5678');
    expect(backend.telegramTexts[0]).not.toContain('⏰');
  });

  it('Telegram 요청에는 제한시간을 걸고, 응답 없이 끊겨도 접수는 성공한다', async () => {
    const backend = createBackend();
    const signals = [];
    vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
      if (String(url).startsWith('https://api.telegram.org/')) {
        signals.push(init.signal);
        throw new DOMException('The operation timed out.', 'TimeoutError');
      }
      return backend.fetch(url, init);
    }));
    const res = await invoke();
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(backend.values.get(`inquiry:${res.body.id}`)).notification).toMatchObject({ status: 'uncertain', attempts: 1 });
    expect(res.statusCode).toBe(200);
    expect(backend.values.has(`inquiry:${res.body.id}`)).toBe(true);
  });

  it('기한 자가 응답을 저장하고 알림에 기한 우선 줄을 넣는다', async () => {
    const backend = createBackend();
    vi.stubGlobal('fetch', backend.fetch);
    const res = await invoke({ ...validBody, deadlineReport: 'unknown' });
    expect(res.statusCode).toBe(200);
    const saved = JSON.parse(backend.values.get(`inquiry:${res.body.id}`));
    expect(saved.deadlineReport).toBe('unknown');
    expect(saved).not.toHaveProperty('urgentReasons');
    expect(backend.telegramTexts[0]).toContain('⏰ 기한 우선 확인');
    expect(backend.telegramTexts[0]).not.toContain('직접 선택');
  });

  it('저장된 동일 제출은 새 알림 없이 기존 접수번호를 돌려준다', async () => {
    const backend = createBackend();
    vi.stubGlobal('fetch', backend.fetch);
    const first = await invoke();
    const second = await invoke();
    expect(second.statusCode).toBe(200);
    expect(second.body).toEqual({ ok: true, id: first.body.id, duplicate: true });
    expect(backend.telegramTexts).toHaveLength(1);
    expect(backend.index.has(first.body.id)).toBe(true);
  });

  it('선점 키만 남고 본문이 없으면 허위 성공하지 않고 같은 접수번호로 복구한다', async () => {
    const backend = createBackend();
    backend.values.set('dedup:submission:submission-12345678', 'JM-20260719-ABCD');
    vi.stubGlobal('fetch', backend.fetch);
    const res = await invoke();
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true, id: 'JM-20260719-ABCD' });
    expect(backend.values.has('inquiry:JM-20260719-ABCD')).toBe(true);
  });

  it('기존 접수번호 조회 장애는 새 ID로 갈라놓지 않고 재시도를 요청한다', async () => {
    const backend = createBackend();
    backend.values.set('dedup:submission:submission-12345678', 'JM-20260719-ABCD');
    backend.fetch.mockImplementationOnce(backend.fetch.getMockImplementation())
      .mockImplementationOnce(async () => ({ ok: true, json: async () => ({ result: null }) }))
      .mockImplementationOnce(async () => ({ ok: false, status: 503, json: async () => ({}) }));
    vi.stubGlobal('fetch', backend.fetch);
    const res = await invoke();
    expect(res.statusCode).toBe(503);
    expect(res.body.error).toBe('inquiry_storage_unavailable');
    expect(backend.telegramTexts[0]).toContain('저장 확인 필요');
  });

  it('선점과 조회 사이에 기존 키가 만료되면 새 번호를 저장하지 않는다', async () => {
    const backend = createBackend();
    backend.fetch.mockImplementationOnce(backend.fetch.getMockImplementation())
      .mockImplementationOnce(async () => ({ ok: true, json: async () => ({ result: null }) }))
      .mockImplementationOnce(async () => ({ ok: true, json: async () => ({ result: null }) }));
    vi.stubGlobal('fetch', backend.fetch);
    const res = await invoke();
    expect(res.statusCode).toBe(503);
    expect(backend.index.size).toBe(0);
  });

  it('첫 요청이 아직 저장 중이면 두 번째 동시 요청은 알림 없이 pending을 반환한다', async () => {
    const backend = createBackend();
    backend.values.set('dedup:submission:submission-12345678', 'JM-20260719-ABCD');
    backend.values.set('dedup:processing:submission-12345678', '1');
    vi.stubGlobal('fetch', backend.fetch);
    const res = await invoke();
    expect(res.statusCode).toBe(409);
    expect(res.body.error).toBe('submission_pending');
    expect(backend.telegramTexts).toHaveLength(0);
    expect(backend.values.has('inquiry:JM-20260719-ABCD')).toBe(false);
  });

  it('기존 본문 인덱스 복구가 실패하면 duplicate 성공으로 숨기지 않는다', async () => {
    const backend = createBackend();
    backend.values.set('dedup:submission:submission-12345678', 'JM-20260719-ABCD');
    backend.values.set('inquiry:JM-20260719-ABCD', JSON.stringify({
      id: 'JM-20260719-ABCD', receivedAt: '2026-07-19T00:00:00.000Z',
    }));
    backend.state.failEnsure = true;
    vi.stubGlobal('fetch', backend.fetch);
    const res = await invoke();
    expect(res.statusCode).toBe(503);
    expect(res.body.error).toBe('inquiry_storage_unavailable');
  });

  it('SET 뒤 인덱스 오류가 나면 read-back 후 인덱스를 복구한다', async () => {
    const backend = createBackend();
    backend.state.partialSave = true;
    vi.stubGlobal('fetch', backend.fetch);
    const res = await invoke();
    expect(res.statusCode).toBe(200);
    expect(backend.values.has(`inquiry:${res.body.id}`)).toBe(true);
    expect(backend.index.has(res.body.id)).toBe(true);
    expect(backend.telegramTexts[0]).not.toContain('저장 실패');
  });

  it('본문은 있으나 인덱스 복구도 실패하면 개인정보 없이 운영 경고를 보낸다', async () => {
    const backend = createBackend();
    backend.state.partialSave = true;
    backend.state.failEnsure = true;
    vi.stubGlobal('fetch', backend.fetch);
    const res = await invoke();
    expect(res.statusCode).toBe(503);
    expect(backend.telegramTexts[0]).toContain('저장 확인 필요');
    expect(backend.telegramTexts[0]).not.toContain('홍길동');
  });

  it('부분 저장 후 재시도가 대기함을 복구하면 정상 접수 알림을 한 번 보낸다', async () => {
    const backend = createBackend();
    backend.state.partialSave = true;
    backend.state.failEnsure = true;
    vi.stubGlobal('fetch', backend.fetch);
    expect((await invoke()).statusCode).toBe(503);
    backend.state.failEnsure = false;
    const retry = await invoke();
    expect(retry.statusCode).toBe(200);
    expect(backend.index.has(retry.body.id)).toBe(true);
    expect(backend.telegramTexts[1]).toContain(`접수번호: ${retry.body.id}`);
    expect((await invoke()).body.duplicate).toBe(true);
    expect(backend.telegramTexts).toHaveLength(2);
  });

  it('저장 성공 뒤 텔레그램 실패는 중복 유발 없이 성공 응답한다', async () => {
    const backend = createBackend();
    backend.state.telegramOk = false;
    vi.stubGlobal('fetch', backend.fetch);
    const res = await invoke();
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(backend.values.get(`inquiry:${res.body.id}`)).notification).toMatchObject({ status: 'failed', attempts: 1, error: 'telegram_http_429' });
    expect((await invoke()).body.duplicate).toBe(true);
    expect(backend.telegramTexts).toHaveLength(1);
  });

  it('Telegram이 즉시 다시 시도할 수 있는 429를 반환하면 같은 접수 기록에서 한 번만 더 발송한다', async () => {
    const backend = createBackend();
    const telegram = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({ ok: false, error_code: 429, parameters: { retry_after: 0 } }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true }) });
    vi.stubGlobal('fetch', (url, init) => String(url).startsWith('https://api.telegram.org/')
      ? telegram(url, init) : backend.fetch(url, init));
    const res = await invoke();
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(backend.values.get(`inquiry:${res.body.id}`)).notification).toMatchObject({ status: 'sent', attempts: 2 });
    expect(telegram).toHaveBeenCalledTimes(2);
  });

  it('저장소가 없으면 접수 완료를 표시하지 않고 장애만 알린다', async () => {
    vi.stubEnv('KV_REST_API_URL', '');
    vi.stubEnv('KV_REST_API_TOKEN', '');
    const backend = createBackend();
    vi.stubGlobal('fetch', backend.fetch);
    const res = await invoke();
    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({ ok: false, error: 'inquiry_storage_unavailable' });
    expect(backend.telegramTexts[0]).toMatch(/^⚠ 홈페이지 접수 저장 확인 필요\n확인번호: JM-/);
    expect(backend.telegramTexts[0]).not.toContain(validBody.name);
  });

  it('저장 장애 뒤 같은 제출을 재시도하면 예약된 접수번호로 한 번만 저장한다', async () => {
    const backend = createBackend();
    vi.stubGlobal('fetch', backend.fetch);
    backend.state.saveUnavailable = true;
    const failed = await invoke();
    expect(failed.statusCode).toBe(503);
    expect(backend.index.size).toBe(0);
    backend.state.saveUnavailable = false;
    backend.values.delete('dedup:processing:submission-12345678'); // 처리 잠금 만료
    const retry = await invoke();
    expect(retry.statusCode).toBe(200);
    expect(backend.telegramTexts[0]).toContain(retry.body.id);
    expect(backend.index.size).toBe(1);
    expect((await invoke()).body).toEqual({ ok: true, id: retry.body.id, duplicate: true });
    expect(backend.telegramTexts).toHaveLength(2);
  });

  it('저장소와 텔레그램이 모두 없으면 성공으로 위장하지 않는다', async () => {
    vi.stubEnv('KV_REST_API_URL', '');
    vi.stubEnv('KV_REST_API_TOKEN', '');
    const backend = createBackend();
    backend.state.telegramOk = false;
    vi.stubGlobal('fetch', backend.fetch);
    const res = await invoke();
    expect(res.statusCode).toBe(503);
  });
});
