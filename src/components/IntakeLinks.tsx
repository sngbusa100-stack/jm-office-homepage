import { Link } from 'react-router-dom';
import { office } from '../data/office';

/** 상담 신청·카카오톡 버튼. gold는 홈 맨 아래 상담 칸에서 상담 신청을 금색으로 보일 때 쓴다(2026-12-16 재점검 지시서 2). */
export function IntakeLinks({ errorFallback = false, gold = false }: { errorFallback?: boolean; gold?: boolean }) {
  const label = office.isOpen ? '온라인 상담 신청' : '상담 안내 보기';
  const mainClass = gold ? 'button button--gold' : 'button button--accent';
  return (
    <>
      {errorFallback
        ? <a className={mainClass} href="/consult">{label}</a>
        : <Link className={mainClass} to="/consult">{label}</Link>}
      {office.isOpen && office.kakaoChannelUrl && (
        <a className="button button--ghost" href={office.kakaoChannelUrl} target="_blank" rel="noopener noreferrer">카카오톡으로 문의</a>
      )}
    </>
  );
}
