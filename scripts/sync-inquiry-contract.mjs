// 연동 계약 파일을 로컬 행정심판 시스템으로 복사한다.
// 로컬 연동기(admin_appeal/connector)가 이 사본으로 비자 라벨·미처리 기준을 읽고, tests/test_connector.py가 저장 필드를 대조한다.
// src/test/localCopies.test.ts가 이 파일의 경로·buildDirectTemplates를 가져다 사본이 낡았는지 검사한다.
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { buildConsultBrief } from '../api/_consult-brief.mjs';
import { buildDirectReplyDraft, TOPIC_ROUTES } from '../api/_reply-draft.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const SOURCE = resolve(here, '../api/_inquiry-contract.json');
export const DEFAULT_TARGET = resolve(here, '../../../행정사/1-행정심판/admin_appeal/connector/homepage_inquiry_contract.json');
export const directTemplatesPath = (contractTarget) => resolve(dirname(contractTarget), 'direct_reply_templates.json');

// 직접 등록 문의는 고객 자료를 주고받지 않고 분야별 공개 안내만 PC에서 사용한다.
export function buildDirectTemplates() {
  return Object.fromEntries(Object.keys(TOPIC_ROUTES).map((topic) => [
    topic, { ...buildDirectReplyDraft({ topic }), brief: buildConsultBrief({ topic }) },
  ]));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_TARGET;
  await mkdir(dirname(target), { recursive: true });
  await copyFile(SOURCE, target);
  await writeFile(directTemplatesPath(target), JSON.stringify(buildDirectTemplates(), null, 2) + '\n');
  console.log(`[sync-inquiry-contract] ${SOURCE} → ${target}`);
}
