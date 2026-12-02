import { existsSync, readFileSync } from 'node:fs';
// 이 저장소의 계약·템플릿을 복사해 간 이웃 저장소(행정심판 PC, 비자진단 홈페이지)의 사본이 낡지 않았는지 본다.
// 이웃 저장소가 없는 PC(예: Vercel)에서는 해당 케이스를 건너뛴다.
// @ts-expect-error — 스크립트(.mjs)
import { SOURCE as INQUIRY_SOURCE, DEFAULT_TARGET as INQUIRY_TARGET, directTemplatesPath, buildDirectTemplates } from '../../scripts/sync-inquiry-contract.mjs';
// @ts-expect-error — 스크립트(.mjs)
import { SOURCE as VISA_SOURCE, DEFAULT_TARGET as VISA_TARGET } from '../../scripts/sync-visa-handoff-contract.mjs';

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const DIRECT_TARGET: string = directTemplatesPath(INQUIRY_TARGET);

describe('이웃 저장소 사본 동기화', () => {
  it.skipIf(!existsSync(INQUIRY_TARGET))('PC 접수 계약 사본이 api/_inquiry-contract.json과 같다(다르면 npm run sync:inquiry-contract 후 PC 저장소 커밋)', () => {
    expect(readJson(INQUIRY_TARGET)).toEqual(readJson(INQUIRY_SOURCE));
  });

  it.skipIf(!existsSync(DIRECT_TARGET))('PC 직접 등록 답변 템플릿 사본이 현재 코드의 결과와 같다(다르면 npm run sync:inquiry-contract 후 PC 저장소 커밋)', () => {
    expect(readJson(DIRECT_TARGET)).toEqual(buildDirectTemplates());
  });

  it.skipIf(!existsSync(VISA_TARGET))('비자진단 홈페이지의 handoff 계약 사본이 api/_visa-handoff-contract.json과 같다(다르면 npm run sync:visa-contract 후 비자 저장소 커밋)', () => {
    expect(readJson(VISA_TARGET)).toEqual(readJson(VISA_SOURCE));
  });
});
