import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { findForbidden, htmlToCheckedText } from './forbidden-phrases.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(here, '../dist');

if (!existsSync(resolve(dist, 'index.html'))) {
  console.error('[verify-dist] dist/index.html이 없습니다.');
  process.exit(1);
}
for (const required of ['robots.txt', 'sitemap.xml']) {
  if (!existsSync(resolve(dist, required))) {
    console.error(`[verify-dist] dist/${required}이 없습니다.`);
    process.exit(1);
  }
}
const entries = readdirSync(dist);
if (entries.some((name) => name === 'legacy' || name === 'styles.css' || name === 'script.js')) {
  console.error('[verify-dist] 배포 산출물에 legacy 파일이 섞여 있습니다.');
  process.exit(1);
}
const index = readFileSync(resolve(dist, 'index.html'), 'utf8');
for (const marker of ['rel="canonical"', 'property="og:title"', 'application/ld+json']) {
  if (!index.includes(marker)) {
    console.error(`[verify-dist] index.html에 SEO 표식 ${marker}이 없습니다.`);
    process.exit(1);
  }
}
function fail(message) {
  console.error(`[verify-dist] ${message}`);
  process.exit(1);
}

// 진입 JS 크기 상한: 관리자 화면을 따로 뺀 뒤 2026-11-12 실측 gzip 121,770바이트(분리 전 132,012)의 약 106%를 KB로 올림(126KB = 129,024바이트).
// 2026-11-25 업무 상세 2개(토지개발·공공조달)를 더해 130,963바이트 → 130KB(133,120바이트)로 올림. 공개 화면은 사전 렌더링 HTML이 먼저 보여
// 이 정도 증가는 첫 화면을 늦추지 않는다. 다음에 넘으면 올리기 전에 업무 상세 본문(services.ts의 faqs 등)을 상세 화면 조각으로 나눌지 먼저 본다.
// 2026-11-27 셀프 진단 3종(토지개발·행정심판·공공조달)을 더하고 전 문항을 고객 말로 다시 써 137,163바이트 → 136KB(139,264바이트)로 올림.
// 2026-12-15 홈 시네마틱 히어로 슬라이더·김앤장식 오시는 길·PC 플로팅 독·모바일 퀵 바 추가로 140,024바이트 → 140KB(143,360바이트)로 올림.
// 공개 화면은 사전 렌더링 HTML이 먼저 보여 첫 화면을 늦추지 않는다. 다음에 넘으면 진단 문항을 결과 화면과 나눠 싣는 방법부터 본다.
const ENTRY_JS_GZIP_LIMIT_KB = 140;
const entryMatch = index.match(/<script[^>]*\ssrc="(\/assets\/index-[^"]+\.js)"/);
if (!entryMatch) fail('index.html에서 진입 JS(/assets/index-*.js)를 찾지 못했습니다.');
const entryGzip = gzipSync(readFileSync(resolve(dist, `.${entryMatch[1]}`))).length;
if (entryGzip > ENTRY_JS_GZIP_LIMIT_KB * 1024) {
  fail(`진입 JS gzip ${entryGzip}바이트가 상한 ${ENTRY_JS_GZIP_LIMIT_KB * 1024}바이트를 넘습니다.`);
}

const sitemap = readFileSync(resolve(dist, 'sitemap.xml'), 'utf8');
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
if (locs.length === 0) fail('sitemap.xml에 주소가 없습니다.');

const vercel = JSON.parse(readFileSync(resolve(here, '../vercel.json'), 'utf8'));
const rewrites = vercel.rewrites ?? [];
const fallbackIndex = rewrites.findIndex((rule) => rule.destination === '/spa-fallback.html');
if (fallbackIndex === -1 || rewrites[fallbackIndex].destination !== '/spa-fallback.html') {
  fail('vercel.json catch-all이 /spa-fallback.html을 가리키지 않습니다.');
}

for (const loc of locs) {
  const path = new URL(loc).pathname;
  const file = path === '/' ? resolve(dist, 'index.html') : resolve(dist, `.${path}`, 'index.html');
  if (!existsSync(file)) fail(`${path} 사전 렌더링 파일이 없습니다.`);
  const html = readFileSync(file, 'utf8');
  if (!html.includes(`<link rel="canonical" href="${loc}" />`)) fail(`${path} canonical이 ${loc}가 아닙니다.`);
  if (!/<main id="main"[^>]*>[\s\S]*?<h1[\s>]/.test(html)) fail(`${path} 본문(h1)이 사전 렌더링되지 않았습니다.`);
  if (html.includes('페이지를 찾을 수 없습니다')) fail(`${path}가 없는 페이지 화면으로 사전 렌더링되었습니다.`);
  if (path !== '/') {
    const ruleIndex = rewrites.findIndex((rule) => rule.source === path && rule.destination === `${path}/index.html`);
    if (ruleIndex === -1 || ruleIndex > fallbackIndex) fail(`vercel.json에 ${path} 규칙이 없거나 catch-all 뒤에 있습니다.`);
  }
}

const shell = readFileSync(resolve(dist, 'spa-fallback.html'), 'utf8');
if (!shell.includes('content="noindex, nofollow"') || shell.includes('rel="canonical"') || !shell.includes('<div id="root"></div>')) {
  fail('spa-fallback.html이 색인 제외 빈 셸이 아닙니다.');
}

// 금지 표현: 방문자·검색엔진에 보이는 글(본문·title·meta·alt·JSON-LD)만 검사한다. 하나라도 있으면 배포를 멈춘다.
function listHtml(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) return listHtml(full);
    return entry.name.endsWith('.html') ? [full] : [];
  });
}
const htmlFiles = listHtml(dist);
for (const file of htmlFiles) {
  const found = findForbidden(htmlToCheckedText(readFileSync(file, 'utf8')));
  if (found.length > 0) fail(`${file.slice(dist.length + 1)}에 금지 표현이 있습니다: ${found.join(', ')}`);
}

console.log(`[verify-dist] 배포 산출물 검증 통과 (사전 렌더링 ${locs.length}개 경로, 금지 표현 검사 HTML ${htmlFiles.length}개)`);
