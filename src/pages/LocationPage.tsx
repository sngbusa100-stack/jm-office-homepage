import { IntakeLinks } from '../components/IntakeLinks';
import { office } from '../data/office';
import { OfficeVisitFacts } from '../components/OfficeVisitFacts';
import { OfficeLocation } from '../components/OfficeLocation';
import { OfficeStructuredData } from '../components/OfficeStructuredData';
import { trackContactClick } from '../lib/funnel';
import { mapEmbedUrl } from '../lib/officeContact';

export function LocationPage() {
  return (
    <div className="location-page">
      <OfficeStructuredData />
      <header className="location-hero-head page-shell">
        <p className="location-hero-head__en" lang="en" aria-hidden="true">LOCATIONS</p>
        <h1>오시는 길</h1>
      </header>

      <div className="location-banner" role="presentation">
        <img
          src="/images/location-panorama.jpg"
          alt=""
          width={1344}
          height={756}
          decoding="async"
        />
        <div className="location-banner__caption">
          <strong>광명역(KTX)</strong>
          <span lang="en">Gwangmyeong KTX Station</span>
        </div>
      </div>

      <div className="page-shell">
        <section className="location-split" aria-labelledby="location-address">
          <div className="location-split__map">
            {office.mapQuery && (
              <iframe
                className="location-map"
                title="정명 행정사사무소 위치 지도"
                src={mapEmbedUrl(office.mapQuery)}
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
              />
            )}
          </div>
          <div className="location-split__info">
            <h2 id="location-address">광명역자이타워</h2>
            <OfficeLocation />
            <div className="location-contact-lines">
              {office.fax && <p><span className="location-meta-key">F.</span> 팩스 {office.fax}</p>}
              {office.email && (
                <p>
                  <span className="location-meta-key">E.</span> 이메일{' '}
                  <a href={`mailto:${office.email}`} onClick={() => trackContactClick('email')}>{office.email}</a>
                </p>
              )}
            </div>
            <div className="button-row location-intake-row"><IntakeLinks /></div>
            {office.isOpen && (
              <p className="note consult-channel-note">
                전화 문의는 별도로 받지 않으며,{' '}
                {(() => {
                  const channels = ['온라인 상담', office.kakaoChannelUrl ? '카카오톡' : '', office.email ? '이메일' : ''].filter(Boolean).join('·');
                  return `${channels}${channels.endsWith('이메일') ? '로' : '으로'}`;
                })()} 문의해 주세요.
              </p>
            )}
          </div>
        </section>

        <div className="location-rows">
          <div className="location-row">
            <strong className="location-row__label">상세위치</strong>
            <div className="location-row__body">
              <p>{[office.addressNote, office.address].filter(Boolean).join(' · ')}</p>
            </div>
          </div>

          <div className="location-row">
            <strong className="location-row__label">사무실 입구</strong>
            <div className="location-row__body location-photos">
              <figure>
                <img src="/images/location-signboard.jpg" alt="B1305호 입구의 변호사 이동호(DHL 법률사무소)·행정사 정재훈(정명 행정사사무소) 간판" width={750} height={1000} loading="lazy" decoding="async" />
                <figcaption>B1305호 입구 간판</figcaption>
              </figure>
              <figure>
                <img src="/images/location-office-door.jpg" alt="안쪽의 '행정사실' 문" width={750} height={1000} loading="lazy" decoding="async" />
                <figcaption>안쪽 행정사실</figcaption>
              </figure>
            </div>
          </div>

          <div className="location-row">
            <strong className="location-row__label">KTX · 전철</strong>
            <div className="location-row__body">
              <ul className="transit-list">
                <li><span className="transit-badge transit-badge--ktx">KTX</span> 광명역 5번 출구 바로 앞 (서울·지방에서 KTX로 직결)</li>
                <li><span className="transit-badge transit-badge--line1">1호선</span> 영등포·광명 셔틀전철 광명역 5번 출구 앞</li>
              </ul>
            </div>
          </div>

          {(office.consultHours || office.parking) && (
            <section className="location-row" aria-labelledby="location-visit">
              <h2 id="location-visit" className="location-row__label">상담 시간·주차</h2>
              <div className="location-row__body">
                <OfficeVisitFacts />
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
