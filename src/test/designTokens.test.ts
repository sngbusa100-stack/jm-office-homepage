import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

function luminance(hex: string): number {
  const channels = hex.match(/[0-9a-f]{2}/gi)!.map((channel) => parseInt(channel, 16) / 255);
  const [r, g, b] = channels.map((value) => (
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  ));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(first: string, second: string): number {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe('디자인 토큰 접근성', () => {
  it('강조색은 흰색 글자와 일반 텍스트 AA 대비를 충족한다', () => {
    const css = readFileSync(join(__dirname, '../styles/tokens.css'), 'utf8');
    const accent = css.match(/--accent:\s*(#[0-9a-f]{6})/i)?.[1];
    expect(accent).toBeDefined();
    expect(contrast(accent!, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(accent!, '#fafaf8')).toBeGreaterThanOrEqual(4.5);
  });

  it('타이포 토큰이 정의되어 있다', () => {
    const tokens = readFileSync(join(__dirname, '../styles/tokens.css'), 'utf8');
    for (const name of ['--fs-xs', '--fs-sm', '--fs-base', '--fs-lg', '--fs-xl', '--lh-tight', '--lh-snug', '--lh-body']) {
      expect(tokens, `${name} 없음`).toContain(`${name}:`);
    }
  });

  it('app.css에 하드코딩된 폰트 크기가 없다', () => {
    const css = readFileSync(join(__dirname, '../styles/app.css'), 'utf8');
    // clamp()는 뷰포트 연동 제목용이라 토큰화 대상이 아니다.
    const raw = css
      .split('\n')
      .map((line, i) => ({ line: line.trim(), no: i + 1 }))
      .filter(({ line }) => /font-size:\s*[0-9.]+rem/.test(line) && !line.includes('clamp('));
    expect(raw.map((r) => `${r.no}: ${r.line}`)).toEqual([]);
  });

  it('본문 기본 크기와 줄간격이 토큰을 쓴다', () => {
    const css = readFileSync(join(__dirname, '../styles/app.css'), 'utf8');
    expect(css).toMatch(/body\s*\{[^}]*font-size:\s*var\(--fs-base\)/);
    expect(css).toMatch(/body\s*\{[^}]*line-height:\s*var\(--lh-body\)/);
  });
});

function tsxSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsxSources(path);
    return /\.tsx$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
  });
}

describe('AI 티 방지 (docs/2026-12-04-ai-look-cleanup-plan.md)', () => {
  const files = ['../pages', '../components'].flatMap((dir) => tsxSources(join(__dirname, dir)));
  const sources = files.map((path) => readFileSync(path, 'utf8'));
  const css = readFileSync(join(__dirname, '../styles/app.css'), 'utf8');

  it('제목 위 작은 머리말(eyebrow)은 2곳까지만 쓴다', () => {
    const count = sources.reduce((sum, src) => sum + (src.match(/className="eyebrow"/g)?.length ?? 0), 0);
    expect(count, '머리말은 업무 상세·사무소 소개 2곳만').toBeLessThanOrEqual(2);
  });

  it('화면 글에 → 를 쓰지 않는다(주석 제외)', () => {
    const lines = sources.flatMap((src) => src.split('\n'))
      .filter((line) => line.includes('→') && !/^(\/\/|\*|\/\*|\{\/\*)/.test(line.trim()));
    expect(lines, '링크는 밑줄과 버튼 모양으로 알린다').toEqual([]);
  });

  it('CSS에 그라데이션이 없다', () => {
    expect(css).not.toContain('gradient(');
  });

  it('왼쪽 세로줄은 진단 단계(.level-*)에만 쓴다', () => {
    const lines = css.split('\n').filter((line) => /border-left:\s*[34]px/.test(line));
    for (const line of lines) expect(line.trim(), '의미 없는 세로줄').toMatch(/^\.level-/);
  });

  it('업무분야 카드 번호와 장식 원이 없다', () => {
    expect(css).not.toContain('service-card__number');
    expect(css).not.toContain('.service-card::after');
  });
});
