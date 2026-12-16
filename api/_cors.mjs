// 공용 CORS 처리 (_접두사라 엔드포인트로 노출되지 않음)
// 로컬 시험(vite 5173)은 vite 프록시로 같은 출처에서 /api를 부르므로 여기에 넣지 않는다(2026-12-16).
// 다른 로컬 출처가 꼭 필요하면 ALLOWED_ORIGINS 환경변수에만 넣는다.

const DEFAULT_ALLOWED_ORIGINS = [
  'https://jungmyungoffice.com',
  'https://visa.jungmyungoffice.com',
  'https://jm-office-homepage.vercel.app',
  'https://jm-visa-precheck.vercel.app',
];

export function allowedOrigins(env = process.env) {
  const extra = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return [...DEFAULT_ALLOWED_ORIGINS, ...extra];
}

/** CORS 헤더를 설정하고, OPTIONS 프리플라이트면 204로 종료하고 true를 돌려준다. */
export function applyCors(req, res, { methods }) {
  const origin = req.headers.origin ?? '';
  const allowed = allowedOrigins();
  res.setHeader('Access-Control-Allow-Origin', allowed.includes(origin) ? origin : allowed[0]);
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Vary', 'Origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // 핸들러가 먼저 정한 Cache-Control(예: no-store, private)은 덮어쓰지 않는다.
  if (!res.getHeader?.('Cache-Control')) res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return true;
  }
  return false;
}
