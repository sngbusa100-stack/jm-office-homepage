import { initBotId } from 'botid/client/core';

/**
 * 상담 접수 봇 차단(Vercel BotID 기본 단계, 무료 — 2026-12-16).
 * 브라우저가 아래 경로로 보내는 요청에 보이지 않는 확인값을 붙이고, 서버(api/consult.js)가 Vercel에 판정을 묻는다.
 * 우리 화면을 거치지 않은 요청(스크립트·curl 등)은 봇으로 판정돼 접수되지 않는다.
 * 경로를 바꾸면 서버의 checkBotId 위치와 consultSubmit.ts의 같은 출처 경로도 함께 본다.
 */
export function startBotProtection() {
  initBotId({ protect: [{ path: '/api/consult', method: 'POST' }] });
}
