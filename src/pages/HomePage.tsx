import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { homeFaqs } from '../data/faq';
import { CheckCards } from '../components/CheckCards';
import { office } from '../data/office';
import { profile } from '../data/profile';
import { ConsultCta } from '../components/ConsultCta';
import { OfficeStructuredData } from '../components/OfficeStructuredData';
import { ProfileCard } from '../components/ProfileCard';
import { RepresentativeBadge } from '../components/RepresentativeBadge';
import { PromiseList } from '../components/PromiseList';
import { ProcessFeeCard } from '../components/ProcessFeeCard';
import { ServiceAreaGrid } from '../components/ServiceAreaGrid';
import { HANDOFF_BENEFIT, HERO_FLOWS, HERO_FLOW_TAIL, exampleCases, handoffFlows } from '../data/handoff';

// 비용을 시작 전에 글로 안내하는 단계는 FAQ "비용은 어떻게 되나요?"·/process 페이지의 견적서 안내와 같은 약속이다.
const processSteps = [
  { title: '이야기 듣기', detail: '상황과 기한부터 확인합니다.' },
  { title: '방법과 비용 안내', detail: '할 일과 비용을 시작 전에 글로 알려 드립니다.' },
  { title: '서류 준비·작성', detail: '요건에 맞는 증빙을 모으고 서류를 작성합니다.' },
  { title: '제출과 결과 확인', detail: '제출을 대행하고 보완 요구와 결과까지 챙깁니다.' },
];

export function HomePage() {
  const [activeFlow, setActiveFlow] = useState(0);
  const [activeStrength, setActiveStrength] = useState(0);
  const [stripHovered, setStripHovered] = useState(false);
  const [stripFocused, setStripFocused] = useState(false);
  const stripPaused = stripHovered || stripFocused;

  useEffect(() => {
    if (typeof window === 'undefined' || stripPaused) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setTimeout(() => {
      setActiveStrength((prev) => (prev + 1) % profile.strengths.length);
    }, 4200);
    return () => window.clearTimeout(timer);
  }, [activeStrength, stripPaused]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => {
      setActiveFlow((prev) => (prev + 1) % HERO_FLOWS.length);
    }, 3600);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <>
      <OfficeStructuredData />
      <section className="hero">
        <div className="hero__backdrop" aria-hidden="true" />
        <div className="hero__veil" aria-hidden="true" />
        <div className="hero__aurora" aria-hidden="true" />
        <div className="page-shell hero__grid">
          <div className="hero__content">
            <RepresentativeBadge className="hero__rep" profile={profile} />
            <h1 className="hero__slogan">
              <span className="hero__line hero__line--1">복잡한 행정절차를</span>{' '}<br />
              <span className="hero__line hero__line--2"><span className="slogan-mark">정</span>확하고 <span className="slogan-mark">명</span>쾌하게</span>
            </h1>
            <p className="hero__intro">{profile.intro}</p>
            <p className="hero__flow">
              <span className="sr-only">{HERO_FLOWS.join(', ')}: </span>
              <span className="hero__flow-pair" key={activeFlow} aria-hidden="true">{HERO_FLOWS[activeFlow]}</span>
              <span className="hero__flow-tail">{HERO_FLOW_TAIL}</span>
            </p>
            <div className="hero__action">
              <Link className="button button--gold hero__cta" to="/check">3분 셀프 진단 시작</Link>
              <Link className="text-link text-link--go hero__sublink" to="/consult">바로 상담 신청</Link>
            </div>
          </div>
          <ProfileCard profile={profile} />
        </div>
        <div
          className={`hero__strip${stripPaused ? ' is-paused' : ''}`}
          onMouseEnter={() => setStripHovered(true)}
          onMouseLeave={() => setStripHovered(false)}
          onFocusCapture={() => setStripFocused(true)}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setStripFocused(false);
            }
          }}
        >
          <div className="page-shell">
            <div className="hero__strengths-viewport">
              <ul
                className="hero__strengths"
                aria-label="정명 행정사사무소의 특징"
                style={{ '--active-strength': activeStrength } as CSSProperties}
              >
                {profile.strengths.map((strength, idx) => (
                  <li
                    key={strength.title}
                    className={idx === activeStrength ? 'is-active' : undefined}
                  >
                    <button
                      type="button"
                      className="hero__strength-btn"
                      aria-pressed={idx === activeStrength}
                      onClick={() => setActiveStrength(idx)}
                      onFocus={() => setActiveStrength(idx)}
                    >
                      <span className="hero__strength-num" aria-hidden="true">0{idx + 1}</span>
                      <strong>{strength.title}</strong>
                      <span>{strength.detail}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <div className="hero__strip-dots no-print" role="group" aria-label="사무소 특징 전환">
              {profile.strengths.map((strength, idx) => (
                <button
                  key={strength.title}
                  type="button"
                  className={`hero__strip-dot${idx === activeStrength ? ' is-active' : ''}`}
                  aria-label={`${idx + 1}. ${strength.title}`}
                  aria-pressed={idx === activeStrength}
                  onClick={() => setActiveStrength(idx)}
                >
                  0{idx + 1}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="section section--tinted greeting" id="greeting" aria-labelledby="greeting-heading" data-reveal>
        <div className="page-shell greeting__grid">
          <div className="greeting__letter">
            <h2 id="greeting-heading">{profile.greetingTitle}</h2>
            {profile.greetingSummary.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
            <Link className="text-link greeting__more" to="/about">인사말 전문 보기</Link>
          </div>
          <PromiseList promises={profile.promises} />
        </div>
      </section>

      <section className="section page-shell" id="services" aria-labelledby="services-heading" data-reveal>
        <div className="section-heading section-heading--row">
          <h2 id="services-heading">이런 일을 도와드립니다</h2>
          <Link className="text-link" to="/services">전체 업무 보기</Link>
        </div>
        <ServiceAreaGrid headingLevel="h3" />
      </section>

      <section className="section section--tinted" aria-labelledby="flow-heading" data-reveal>
        <div className="page-shell">
          <div className="section-heading section-heading--row">
            <h2 id="flow-heading">이렇게 이어집니다</h2>
            <Link className="text-link" to="/about#partners">함께하는 분들 보기</Link>
          </div>
          <div className="grid-2 flow-grid">
            {handoffFlows.map((flow) => (
              <article className="card flow-card" key={flow.title}>
                <h3>{flow.title}</h3>
                <ol className="flow-steps">
                  {flow.steps.map((step) => (
                    <li key={step.work}>{step.work} <span className="flow-steps__who">{step.who}</span></li>
                  ))}
                </ol>
                <p className="flow-card__benefit">{HANDOFF_BENEFIT}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section page-shell" aria-labelledby="examples-heading" data-reveal>
        <div className="section-heading">
          <h2 id="examples-heading">진행 예시</h2>
          <p className="note">아래는 진행 과정을 보여 드리려고 만든 예시이며, 실제 사건이 아닙니다. 결과는 사안마다 다릅니다.</p>
        </div>
        <div className="grid-3 example-grid">
          {exampleCases.map((example) => (
            <article className="card example-card" key={example.title}>
              <span className="example-card__tag">예시</span>
              <h3>{example.title}</h3>
              <p>{example.situation}</p>
              <ol className="example-card__steps">
                {example.steps.map((step) => <li key={step}>{step}</li>)}
              </ol>
            </article>
          ))}
        </div>
      </section>

      <section className="section section--hub check-hub" aria-labelledby="check-heading" data-reveal>
        <div className="page-shell">
          <div className="section-heading">
            <h2 id="check-heading">3분 셀프 진단</h2>
            <p>몇 가지 질문에 답하시면 지금 확인할 것과 준비할 서류가 정리됩니다.</p>
            <ul className="trust-list">
              <li>결과는 처분·인용 여부에 대한 판단이 아닌 일반 정보입니다</li>
              <li>답변은 브라우저에만 저장되며, 상담 신청 때 직접 선택하신 경우에만 함께 전송됩니다</li>
            </ul>
          </div>
          <CheckCards headingLevel="h3" asLinks />
        </div>
      </section>

      <section className="section section--editorial" aria-labelledby="why-heading" data-reveal>
        <div className="page-shell">
          <div className="feature-band">
            <div>
              <h2 id="why-heading">직접 하셔도 되는 일, 맡기시는 게 나은 일</h2>
              <p>
                간단한 민원은 직접 하시는 편이 낫습니다. 하지만 기한이 걸려 있거나 무엇을 증명해야 할지
                막막하다면 이야기가 다릅니다. 그 차이를 정리했습니다.
              </p>
            </div>
            <Link className="text-link text-link--go" to="/why">행정사가 필요한 이유 보기</Link>
          </div>
        </div>
      </section>

      <section className="section page-shell" aria-labelledby="process-heading" data-reveal>
        <div className="section-heading">
          <h2 id="process-heading">진행 절차</h2>
        </div>
        <ol className="process-grid">
          {processSteps.map((step) => (
            <li key={step.title}><h3>{step.title}</h3><p>{step.detail}</p></li>
          ))}
        </ol>
        <ProcessFeeCard asLink />
      </section>

      <section className="section section--tinted faq-band" aria-labelledby="faq-heading" data-reveal>
        <div className="page-shell faq-section">
          <div className="section-heading">
            <h2 id="faq-heading">자주 묻는 질문</h2>
          </div>
          <div className="faq-list">
            {homeFaqs.map((faq) => (
              <details key={faq.q}>
                <summary>{faq.q}</summary>
                <p>{faq.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="section page-shell" data-reveal>
        <ConsultCta
          onlyIntake
          message={office.isOpen
            ? '혼자 고민하지 마시고 편하게 연락 주세요. 이야기를 듣는 것부터 시작하겠습니다.'
            : '개업 전에도 셀프 진단으로 지금 확인할 것부터 정리해 보실 수 있습니다.'}
        />
      </section>
    </>
  );
}
