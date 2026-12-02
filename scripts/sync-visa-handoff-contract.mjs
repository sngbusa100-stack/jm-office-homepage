import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const SOURCE = resolve(here, '../api/_visa-handoff-contract.json');
export const DEFAULT_TARGET = resolve(here, '../../행정사 비자진단 홈페이지/src/data/visa-handoff-contract.json');

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_TARGET;
  await mkdir(dirname(target), { recursive: true });
  await copyFile(SOURCE, target);
  process.stdout.write(`비자 handoff 계약을 동기화했습니다: ${target}\n`);
}
