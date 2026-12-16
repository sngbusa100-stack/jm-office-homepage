import { Link } from 'react-router-dom';
import { checks } from '../data/checks';
import { serviceAreas } from '../data/serviceAreas';
import { VisaCheckCard } from './VisaCheckCard';

/**
 * 셀프 진단 카드 묶음. 홈은 asLinks로 큰 버튼 대신 글자 링크(→)를 쓴다(2026-12-16 재점검 지시서 2: 홈 본문 큰 버튼 줄이기).
 * /check 화면은 진단을 고르는 곳이라 버튼을 그대로 둔다.
 */
export function CheckCards({ headingLevel, asLinks = false }: { headingLevel: 'h2' | 'h3'; asLinks?: boolean }) {
  const Heading = headingLevel;
  return (
    <div className="grid-3 check-directory">
      {serviceAreas.map((area) => {
        if (area.id === 'visa') return <VisaCheckCard key={area.id} headingLevel={headingLevel} asLink={asLinks} />;
        if (area.id === 'remedy') {
          return (
            <article className="card action-card" key={area.id}>
              <Heading>{area.name}</Heading>
              <p>받은 통지가 있다면 받은 날짜를 확인하고, 아래에서 해당하는 일을 고르세요.</p>
              <ul className="check-links">
                {([['suspension', '영업정지·과징금'], ['dui', '음주운전으로 인한 면허 취소·정지'], ['veterans', '국가보훈 등록·결정'], ['appeal', '그 밖의 행정기관 결정·통지']] as const).map(([domain, label]) => (
                  <li key={domain}><Link to={`/check/${domain}`}>{label}</Link></li>
                ))}
              </ul>
              <p className="note">벌점 등 음주운전이 아닌 사유의 면허 처분은 “그 밖의 행정기관 결정·통지”로 들어가세요.</p>
            </article>
          );
        }
        const def = checks[area.id];
        return (
          <article className="card action-card" key={def.domain}>
            <Heading>{area.name}</Heading>
            <p>{def.summary}</p>
            <Link className={asLinks ? 'text-link text-link--go' : 'button button--primary'} to={`/check/${def.domain}`} aria-label={`${area.name} 질문 시작`}>
              질문 시작
            </Link>
          </article>
        );
      })}
    </div>
  );
}
