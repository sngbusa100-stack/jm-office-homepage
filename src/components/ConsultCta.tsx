import { IntakeLinks } from './IntakeLinks';
import { Link } from 'react-router-dom';

/**
 * 페이지 맨 아래 상담 안내 칸.
 * 홈(onlyIntake)은 셀프 진단 버튼 없이 상담 신청(금색)·카카오톡 두 개만 둔다 — 셀프 진단은 첫 화면에 있다(2026-12-16 재점검 지시서 2).
 */
export function ConsultCta({
  message = '법정 기한이 지나면 불복 절차가 제한될 수 있습니다. 내 상황부터 확인해 보세요.',
  onlyIntake = false,
}: {
  message?: string;
  onlyIntake?: boolean;
}) {
  return (
    <aside className="consult-cta card">
      <p>{message}</p>
      <div className="button-row">
        {!onlyIntake && <Link className="button button--primary" to="/check">셀프 진단 시작</Link>}
        <IntakeLinks gold={onlyIntake} />
      </div>
    </aside>
  );
}
