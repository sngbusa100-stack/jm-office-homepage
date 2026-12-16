import { Link } from 'react-router-dom';
import { processGuide } from '../data/process';

/**
 * '의뢰 절차와 보수' 화면(/process)으로 가는 안내 상자.
 * 위쪽 메뉴에 없는 화면이라 이 상자가 들어가는 곳(홈 진행 절차, 업무 상세 진행 절차 아래)이 입구다.
 * 2026-11-26 푸터 링크를 빼면서 작은 글자 링크 대신 이 상자로 바꿨다.
 * 홈은 asLink로 큰 버튼 대신 글자 링크(→)를 쓴다(2026-12-16 재점검 지시서 2).
 */
export function ProcessFeeCard({ asLink = false }: { asLink?: boolean }) {
  return (
    <div className="card process-fee-card">
      <div>
        <h3>{processGuide.headline}</h3>
        <p>{processGuide.summary}</p>
      </div>
      <Link className={asLink ? 'text-link text-link--go' : 'button button--primary'} to="/process">
        의뢰 절차와 보수 보기
      </Link>
    </div>
  );
}
