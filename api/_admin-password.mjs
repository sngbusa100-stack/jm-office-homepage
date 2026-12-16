import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { checkRateLimit, clientIp, rateLimitKey, redisConfig } from './_store.mjs';
import { sendTelegram } from './_telegram.mjs';

const derive = promisify(scrypt);
const PASSWORD_HASH = /^scrypt\$([a-f0-9]{32})\$([a-f0-9]{128})$/;
const SESSION = /^Bearer (jm1\.(\d{10})\.[a-f0-9]{32})\.([a-f0-9]{64})$/;
const SESSION_SECONDS = 30 * 24 * 60 * 60;
// 기억한 기기 키(2026-12-16): '이 기기에서 로그인 유지'로 로그인한 기기에 준다. 관리자 권한은 없고,
// 전체 시도 제한(시간당 10회)에 걸려도 그 기기는 자기 몫의 제한(시간당 10회)으로 로그인할 수 있게 해 준다.
// 남이 전체 제한을 일부러 채워 대표님 로그인을 막는 것을 피하려는 것이다. 비밀번호·서버 키를 바꾸면 함께 무효가 된다.
const DEVICE = /^(jmd1\.(\d{10})\.[a-f0-9]{32})\.([a-f0-9]{64})$/;
const DEVICE_SECONDS = 365 * 24 * 60 * 60;
const LOCKOUT_ALERT = [
  '⚠️ 관리자 로그인 잠금',
  '최근 관리자 비밀번호 시도가 시간당 10회를 넘어, 기억하지 않은 기기의 로그인을 최대 1시간 막았습니다.',
  "'이 기기에서 로그인 유지'로 로그인했던 기기에서는 그대로 로그인할 수 있습니다.",
  '직접 시도하신 것이 아니라면 비밀번호 변경을 검토해 주세요.',
].join('\n');

function signature(payload) {
  // 회전된 서버 키와 변경된 비밀번호 모두 기존 기기의 인증을 무효로 만든다.
  return createHmac('sha256', process.env.ADMIN_TOKEN)
    .update('admin-session\0').update(process.env.ADMIN_PASSWORD_HASH).update('\0').update(payload).digest();
}

export function validAdminSession(header) {
  if (typeof header !== 'string' || !process.env.ADMIN_TOKEN || !PASSWORD_HASH.test(process.env.ADMIN_PASSWORD_HASH ?? '')) return false;
  const match = SESSION.exec(header);
  if (!match || Number(match[2]) <= Math.floor(Date.now() / 1000)) return false;
  return timingSafeEqual(signature(match[1]), Buffer.from(match[3], 'hex'));
}

function issue(prefix, seconds) {
  const expires = Math.floor(Date.now() / 1000) + seconds;
  const payload = [prefix, expires, randomBytes(16).toString('hex')].join('.');
  return payload + '.' + signature(payload).toString('hex');
}

/** 기억한 기기 키가 맞으면 그 기기 몫의 제한에 쓸 이름을, 아니면 null을 돌려준다. */
function trustedDevice(value) {
  if (typeof value !== 'string') return null;
  const match = DEVICE.exec(value);
  if (!match || Number(match[2]) <= Math.floor(Date.now() / 1000)) return null;
  return timingSafeEqual(signature(match[1]), Buffer.from(match[3], 'hex')) ? match[1] : null;
}

/** 전체 제한에 처음 걸린 때에만(시간당 한 번) 사무소 텔레그램으로 알린다. 알림 실패는 로그인 응답과 무관하다. */
async function alertLockout(cfg) {
  try {
    if (await checkRateLimit(cfg, rateLimitKey('adminpassword-alert', 'office'), { limit: 1, windowSec: 3600 })) {
      await sendTelegram(LOCKOUT_ALERT);
    }
  } catch {
    // 알림 제한기 장애는 무시한다.
  }
}

export async function loginWithPassword(req, res) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return res.status(415).json({ ok: false, error: 'json_required' });
  }
  const cfg = redisConfig();
  const hash = PASSWORD_HASH.exec(process.env.ADMIN_PASSWORD_HASH ?? '');
  if (!hash || !process.env.ADMIN_TOKEN || !cfg) {
    return res.status(503).json({ ok: false, error: 'login_unavailable' });
  }
  try {
    // 비싼 비밀번호 파생 연산 전에 모든 로그인 시도를 센다. 제한기 장애 때는 잠시 닫는다.
    // 비밀번호가 숫자 6자리라서 IP별 제한과 함께 전체 시도도 시간당 10회로 묶는다(여러 IP로 나눠 맞히기 방지).
    // 기억한 기기는 전체 제한 대신 그 기기 몫의 시간당 10회만 센다(위 DEVICE 설명).
    const device = trustedDevice(req.body?.deviceKey);
    if (device) {
      if (!await checkRateLimit(cfg, rateLimitKey('adminpassword-device', device), { limit: 10, windowSec: 3600 })) {
        return res.status(429).json({ ok: false, error: 'rate_limited' });
      }
    } else {
      if (!await checkRateLimit(cfg, rateLimitKey('adminpassword', clientIp(req)), { limit: 10, windowSec: 300 })) {
        return res.status(429).json({ ok: false, error: 'rate_limited' });
      }
      if (!await checkRateLimit(cfg, rateLimitKey('adminpassword-all', 'office'), { limit: 10, windowSec: 3600 })) {
        await alertLockout(cfg);
        return res.status(429).json({ ok: false, error: 'rate_limited' });
      }
    }
    const password = req.body?.password;
    if (typeof password !== 'string' || !password.length || Buffer.byteLength(password, 'utf8') > 1024) {
      return res.status(401).json({ ok: false, error: 'unauthorized' });
    }
    const derived = await derive(password, Buffer.from(hash[1], 'hex'), 64, { N: 16384, r: 8, p: 1 });
    if (!timingSafeEqual(derived, Buffer.from(hash[2], 'hex'))) {
      return res.status(401).json({ ok: false, error: 'unauthorized' });
    }
    return res.status(200).json({
      ok: true,
      sessionToken: issue('jm1', SESSION_SECONDS),
      // 화면은 '이 기기에서 로그인 유지'를 골랐을 때만 저장한다.
      deviceKey: issue('jmd1', DEVICE_SECONDS),
    });
  } catch {
    return res.status(503).json({ ok: false, error: 'login_unavailable' });
  }
}
