import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Navbar } from './Navbar';
import { Footer } from './Footer';
import { ErrorBoundary } from './ErrorBoundary';
import { PreOpeningNotice } from './PreOpeningNotice';
import { getPageMeta } from '../lib/pageMeta';
import { captureAttribution } from '../lib/funnel';
import { office } from '../data/office';

function setMeta(selector: string, attribute: 'name' | 'property', key: string, content: string) {
  let element = document.head.querySelector<HTMLMetaElement>(selector);
  if (!element) {
    element = document.createElement('meta');
    element.setAttribute(attribute, key);
    document.head.appendChild(element);
  }
  element.setAttribute('content', content);
}

function setCanonical(href: string) {
  let element = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!element) {
    element = document.createElement('link');
    element.rel = 'canonical';
    document.head.appendChild(element);
  }
  element.href = href;
}

function shouldShowMobileQuickBar(pathname: string): boolean {
  if (pathname.startsWith('/admin')) return false;
  if (pathname.startsWith('/consult')) return false;
  if (pathname.startsWith('/check')) return false;
  // 업무 상세(/services/:slug)는 이미 문맥형 하단 바(.next-step-bar)를 사용한다.
  if (pathname.startsWith('/services/')) return false;
  return true;
}

export function Layout({ children }: { children: ReactNode }) {
  const { pathname, hash } = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const isFirstRender = useRef(true);
  const [scrolled, setScrolled] = useState(false);
  const progressRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 12);
      if (progressRef.current) {
        const doc = document.documentElement;
        const max = doc.scrollHeight - window.innerHeight;
        const pct = max > 0 ? Math.min(100, Math.max(0, (window.scrollY / max) * 100)) : 0;
        progressRef.current.style.transform = `scaleX(${pct / 100})`;
      }
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [pathname]);

  useEffect(() => {
    // 개인정보 없는 유입 식별자 4종을 상담과 전환 측정에 공통 사용한다.
    captureAttribution(window.location.search);
    const meta = getPageMeta(pathname);
    document.title = meta.title;
    setMeta('meta[name="description"]', 'name', 'description', meta.description);
    setMeta('meta[name="robots"]', 'name', 'robots', meta.robots);
    setMeta('meta[property="og:title"]', 'property', 'og:title', meta.title);
    setMeta('meta[property="og:description"]', 'property', 'og:description', meta.description);
    setMeta('meta[property="og:url"]', 'property', 'og:url', meta.canonical);
    setCanonical(meta.canonical);
    // 첫 마운트(주소를 직접 연 경우)는 브라우저가 정한 스크롤과 초점을 그대로 둔다.
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    mainRef.current?.focus({ preventScroll: true });
    let id = hash.slice(1);
    try { id = decodeURIComponent(id); } catch { /* 잘못된 인코딩은 그대로 찾는다 */ }
    const target = id ? document.getElementById(id) : null;
    if (target) {
      target.scrollIntoView();
    } else {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
    // hash만 바뀐 이동은 브라우저 기본 동작에 맡기므로 pathname만 본다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const nodes = mainRef.current?.querySelectorAll<HTMLElement>('[data-reveal]');
    if (!nodes || nodes.length === 0) return;

    const limit = (window.innerHeight || 900) + 160;
    const pending: HTMLElement[] = [];
    nodes.forEach((node) => {
      if (node.getBoundingClientRect().top > limit) {
        node.setAttribute('data-reveal', 'pending');
        pending.push(node);
      } else {
        node.setAttribute('data-reveal', 'visible');
      }
    });
    if (pending.length === 0) return;

    const revealVisible = () => {
      const curLimit = (window.innerHeight || 900) + 160;
      for (const node of pending) {
        if (node.getAttribute('data-reveal') === 'pending' && node.getBoundingClientRect().top <= curLimit) {
          node.setAttribute('data-reveal', 'visible');
        }
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.setAttribute('data-reveal', 'visible');
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0, rootMargin: '160px 0px 160px 0px' },
    );

    pending.forEach((node) => observer.observe(node));
    window.addEventListener('scroll', revealVisible, { passive: true });

    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', revealVisible);
    };
  }, [pathname]);

  const showQuickBar = shouldShowMobileQuickBar(pathname);
  const showFloatingDock = !pathname.startsWith('/admin');
  const isHomeOverlay = pathname === '/' && office.isOpen;

  return (
    <div className={`site-frame${scrolled ? ' is-scrolled' : ''}${isHomeOverlay ? ' is-home-overlay' : ''}${showQuickBar ? ' has-mobile-bar' : ''}`}>
      <div className="scroll-progress no-print" ref={progressRef} aria-hidden="true" />
      <a className="skip-link" href="#main">본문으로 건너뛰기</a>
      <PreOpeningNotice />
      <Navbar />
      <main id="main" ref={mainRef} tabIndex={-1}>
        <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>
      </main>
      <Footer />
      {showFloatingDock && (
        <aside className="floating-dock no-print" aria-label="바로가기 메뉴">
          <Link to="/consult" aria-label={office.isOpen ? '빠른 상담 신청' : '상담 안내 바로가기'}>
            <span aria-hidden="true">✎</span>
            <small>상담</small>
          </Link>
          {office.isOpen && office.kakaoChannelUrl && (
            <a href={office.kakaoChannelUrl} target="_blank" rel="noopener noreferrer" aria-label="카카오톡 채널 문의">
              <span aria-hidden="true">💬</span>
              <small>카톡</small>
            </a>
          )}
          <Link to="/check" aria-label="셀프 진단 바로가기">
            <span aria-hidden="true">✓</span>
            <small>진단</small>
          </Link>
          <Link to="/location" aria-label="오시는 길 안내">
            <span aria-hidden="true">⌖</span>
            <small>위치</small>
          </Link>
          <button
            type="button"
            className="floating-dock__top"
            aria-label="맨 위로 이동"
            onClick={() => window.scrollTo({
              top: 0,
              behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
            })}
          >
            <span aria-hidden="true">↑</span>
            <small>TOP</small>
          </button>
        </aside>
      )}
      {showQuickBar && (
        <aside className="mobile-quick-bar no-print" aria-label="빠른 문의">
          {office.isOpen ? (
            <>
              <Link className="button button--accent" to="/consult">상담 신청</Link>
              {office.kakaoChannelUrl && (
                <a className="button button--ghost" href={office.kakaoChannelUrl} target="_blank" rel="noopener noreferrer">카카오톡</a>
              )}
            </>
          ) : (
            <>
              <Link className="button button--accent" to="/check">셀프 진단</Link>
              <Link className="button button--ghost" to="/consult">상담 안내</Link>
            </>
          )}
        </aside>
      )}
    </div>
  );
}
