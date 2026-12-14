import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { services } from '../data/services';
import { PAGE_UPDATED_AT, buildSitemapXml, DEFAULT_DESCRIPTION, getIndexablePaths, getPageMeta } from '../lib/pageMeta';

describe('검색 노출 기반', () => {
  it('업무 상세 경로에 고유 제목·설명·canonical을 제공한다', () => {
    const meta = getPageMeta('/services/dui');
    expect(meta.title).toContain('음주운전 면허 취소·정지');
    expect(meta.description).toContain('면허 취소·정지');
    expect(meta.canonical).toBe('https://jungmyungoffice.com/services/dui');
    expect(meta.robots).toBe('index, follow');
  });

  it('진단 결과와 없는 경로는 검색 색인에서 제외한다', () => {
    expect(getPageMeta('/check/dui/result').robots).toBe('noindex, nofollow');
    expect(getPageMeta('/no-such-page').robots).toBe('noindex, nofollow');
  });

  it('색인 경로 목록이 정적 페이지·업무분야·진단을 모두 포함한다', () => {
    const paths = getIndexablePaths();
    expect(paths).toEqual([
      '/', '/about', '/why', '/process', '/services', '/check', '/consult', '/privacy', '/disclaimer', '/location',
      '/services/license', '/services/immigration', '/services/land-development', '/services/documents',
      '/services/suspension', '/services/dui', '/services/veterans', '/services/procurement',
      '/check/permit', '/check/suspension', '/check/dui', '/check/veterans', '/check/land', '/check/appeal', '/check/procurement',
    ]);
    for (const path of paths) expect(getPageMeta(path).robots).toBe('index, follow');
    expect(new Set(paths.map((path) => getPageMeta(path).canonical)).size).toBe(paths.length);
  });

  it('robots와 생성 sitemap이 실제 공개 경로를 안내한다', () => {
    const robots = readFileSync(join(__dirname, '../../public/robots.txt'), 'utf8');
    const sitemap = buildSitemapXml();
    expect(robots).toContain('Sitemap: https://jungmyungoffice.com/sitemap.xml');
    expect(robots).not.toContain('Disallow: /check');
    expect(sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(sitemap).toContain('<loc>https://jungmyungoffice.com</loc>');
    expect(sitemap).toContain('<loc>https://jungmyungoffice.com/services/immigration</loc>');
    expect(sitemap).toContain('<loc>https://jungmyungoffice.com/check/permit</loc>');
    expect(sitemap).not.toContain('/result</loc>');
    expect(sitemap.match(/<loc>/g)).toHaveLength(25);
  });

  it('sitemap 색인 경로 25개 모두에 사람이 적은 lastmod 날짜가 있다', () => {
    const paths = getIndexablePaths();
    expect(paths).toHaveLength(25);
    for (const path of paths) {
      expect(PAGE_UPDATED_AT[path], path).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    const sitemap = buildSitemapXml();
    expect(sitemap.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g)).toHaveLength(25);
    expect(sitemap).toContain(`<url><loc>https://jungmyungoffice.com/about</loc><lastmod>${PAGE_UPDATED_AT['/about']}</lastmod></url>`);
  });

  it('날짜가 없는 경로가 있으면 sitemap 생성이 실패한다', () => {
    expect(() => buildSitemapXml(['/services/dui', '/no-date-path'])).toThrow(/lastmod/);
  });

  it('셸 index.html의 설명·공유 설명·JSON-LD 설명이 현재 업무 5개 문구와 같다', () => {
    const html = readFileSync(join(__dirname, '../../index.html'), 'utf8');
    expect(html).toContain(`<meta name="description" content="${DEFAULT_DESCRIPTION}" />`);
    expect(html).toContain(`<meta property="og:description" content="${DEFAULT_DESCRIPTION}" />`);
    expect(html).toContain(`"description": "${DEFAULT_DESCRIPTION}"`);
    for (const area of ['인허가·등록·변경', '출입국·비자', '토지개발·보상', '행정심판·권리구제', '공공조달·기업인증']) {
      expect(DEFAULT_DESCRIPTION).toContain(area);
    }
  });

  it('/check 설명에 진단 4종이 모두 들어 있다', () => {
    const description = getPageMeta('/check').description;
    for (const word of ['인허가', '영업정지', '음주운전', '국가유공자']) expect(description).toContain(word);
  });

  it('알 수 없는 진단 도메인은 색인하지 않고 안전한 설명을 반환한다', () => {
    const meta = getPageMeta('/check/toString');
    expect(meta.robots).toBe('noindex, nofollow');
    expect(meta.title).toContain('페이지를 찾을 수 없습니다');
    expect(meta.description).toBeTruthy();
    expect(getPageMeta('/check/toString/result').title).toContain('페이지를 찾을 수 없습니다');
  });

  it('네이버·구글 사이트 소유 확인 태그가 초기 HTML에 있다', () => {
    const html = readFileSync(join(__dirname, '../../index.html'), 'utf8');
    expect(html).toContain('<meta name="naver-site-verification" content="f706bc559c2f4abed58ebe1b52f736a997433212" />');
    expect(html).toContain('<meta name="google-site-verification" content="EBoxaJEjGF9rPMjkKaW71qmUR4IjKOTyv5VGXTC6mJ4" />');
  });

  it('공유 미리보기 이미지는 JUNGMYUNG 표기 새 파일(og-image-v2)을 가리킨다', () => {
    const html = readFileSync(join(__dirname, '../../index.html'), 'utf8');
    expect(html).toContain('<meta property="og:image" content="https://jungmyungoffice.com/images/og-image-v2.png" />');
    expect(html).toContain('<meta property="og:image:alt" content="정명 행정사사무소" />');
    expect(existsSync(join(__dirname, '../../public/images/og-image-v2.png'))).toBe(true);
    expect(existsSync(join(__dirname, '../../public/images/og-image.png'))).toBe(false);
  });

  it('초기 HTML에 canonical·Open Graph·구조화 데이터가 있다', () => {
    const html = readFileSync(join(__dirname, '../../index.html'), 'utf8');
    expect(html).toContain('rel="canonical"');
    expect(html).toContain('property="og:title"');
    expect(html).toContain('property="og:description"');
    expect(html).toContain('application/ld+json');
  });

  it('진단 결과는 응답 헤더에서도 색인을 차단한다', () => {
    const config = JSON.parse(
      readFileSync(join(__dirname, '../../vercel.json'), 'utf8'),
    ) as { headers?: Array<{ source: string; headers: Array<{ key: string; value: string }> }> };
    const resultHeader = config.headers?.find(
      (entry) => entry.source === '/check/:domain/result',
    );
    expect(resultHeader?.headers).toContainEqual({
      key: 'X-Robots-Tag',
      value: 'noindex, nofollow',
    });
  });

  it('업무 8개 모두 검색용 제목·설명이 있고 길이·중복 기준을 지킨다', () => {
    expect(services).toHaveLength(8);
    const titles: string[] = [];
    const descriptions: string[] = [];
    for (const service of services) {
      expect(service.seoTitle, service.slug).toBeTruthy();
      expect(service.metaDescription, service.slug).toBeTruthy();
      const meta = getPageMeta(`/services/${service.slug}`);
      expect(meta.title, service.slug).toBe(`${service.seoTitle} | 정명 행정사사무소`);
      expect(meta.description, service.slug).toBe(service.metaDescription);
      expect(meta.title.length, `${service.slug} title ${meta.title.length}자`).toBeLessThanOrEqual(60);
      expect(meta.description.length, `${service.slug} description ${meta.description.length}자`).toBeGreaterThanOrEqual(60);
      expect(meta.description.length, `${service.slug} description ${meta.description.length}자`).toBeLessThanOrEqual(110);
      titles.push(meta.title);
      descriptions.push(meta.description);
    }
    expect(new Set(titles).size).toBe(titles.length);
    expect(new Set(descriptions).size).toBe(descriptions.length);
  });

  it('진단 페이지 제목은 업무 상세 제목과 다르고 3분 자가 점검 표기가 붙는다', () => {
    expect(getPageMeta('/check/dui').title).toMatch(/ (3분 자가 점검) | 정명 행정사사무소$/);
    expect(getPageMeta('/check/dui').title).not.toBe(getPageMeta('/services/dui').title);
    expect(getPageMeta('/check/dui/result').title).toMatch(/ 결과 | 정명 행정사사무소$/);
    for (const domain of ['permit', 'suspension', 'dui', 'veterans']) {
      const service = services.find((s) => s.checkDomain === domain)!;
      expect(getPageMeta(`/check/${domain}`).title).not.toBe(getPageMeta(`/services/${service.slug}`).title);
    }
  });

  it('출입국 업무 상세에 외국인종합안내센터 1345 안내와 공식 출처가 있다', () => {
    const immigration = services.find((s) => s.slug === 'immigration')!;
    expect(immigration.faqs[0].a).toContain('1345');
    const urls = immigration.officialSources.map((source) => source.url);
    expect(urls).toContain('https://www.immigration.go.kr/immigration/1530/subview.do');
    expect(urls).toContain('https://www.immigration.go.kr/immigration/2057/subview.do');
  });
});
