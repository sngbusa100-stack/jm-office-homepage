import { IntakeLinks } from '../components/IntakeLinks';
import { Link } from 'react-router-dom';
import { profile } from '../data/profile';
import { partners } from '../data/handoff';
import { OfficeLocation } from '../components/OfficeLocation';
import { OfficeVisitFacts } from '../components/OfficeVisitFacts';
import { ProfileCard } from '../components/ProfileCard';
import { PromiseList } from '../components/PromiseList';

/**
 * 사무소 소개: 대표 사진·인사말 전문·약속·찾아오시는 길. 홈 인사말은 이 글의 요약판이다.
 * 학력·경력·업무제휴 약력과 머리말 한 줄은 2026-11-06에 뺐다(약력은 주인님 지시, 머리말은 아래 내용과 겹침).
 * 함께하는 분들(이름·소속·맡는 일만, 사진 자리는 비움)은 2026-12-16 2차 보완 지시로 넣었다.
 */
export function AboutPage() {
  return (
    <div className="page-shell section about-page">
      <header className="page-header page-header--lead">
        <p className="eyebrow">정명(正明) 행정사사무소</p>
        <h1>사무소 소개</h1>
      </header>

      <div className="about__grid">
        <ProfileCard profile={profile} />
        <section className="greeting__letter" aria-labelledby="about-greeting">
          <h2 id="about-greeting">{profile.greetingTitle}</h2>
          {profile.greeting.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
          {profile.name && (
            <p className="greeting__sign">
              정명 행정사사무소 {profile.role} <strong>{profile.name}</strong>
            </p>
          )}
        </section>
      </div>

      <section className="about__section" aria-labelledby="about-promises">
        <h2 id="about-promises">두 가지 약속</h2>
        <PromiseList promises={profile.promises} />
      </section>

      <section className="about__section" id="partners" aria-labelledby="about-partners">
        <h2 id="about-partners">함께하는 분들</h2>
        <div className="grid-2 partner-grid">
          {partners.map((partner) => (
            <article className="card partner-card" key={partner.name}>
              {/* 사진 자리: 주인님 자료가 오면 넣는다(2026-12-16) */}
              <div className="partner-card__photo" aria-hidden="true" />
              <div>
                <h3>{partner.name} {partner.role}</h3>
                {partner.affiliation && <p className="partner-card__affiliation">{partner.affiliation}</p>}
                <p>{partner.work}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="card about__section" aria-labelledby="about-visit">
        <h2 id="about-visit">찾아오시는 길</h2>
        <OfficeLocation />
        <OfficeVisitFacts />
        <div className="button-row"><IntakeLinks /></div>
        <Link className="text-link" to="/location">오시는 길 자세히 보기</Link>
      </section>
    </div>
  );
}
