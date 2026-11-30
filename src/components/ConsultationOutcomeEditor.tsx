import { useState } from 'react';
import { OUTCOME_LIMITS } from '../../api/_consultation-outcome.mjs';
import type { AdminResult, InquiryRecord, OutcomeContent, OutcomePatch } from '../lib/adminApi';
import OutcomeAiDraft from './OutcomeAiDraft';

interface Props {
  item: InquiryRecord;
  token: string;
  save: (patch: { consultationOutcome: OutcomePatch; followUpDate?: string | null }) => Promise<AdminResult<InquiryRecord>>;
  refresh: () => Promise<boolean>;
  formatDateTime: (value: string) => string;
  copyText: (value: string) => Promise<boolean>;
}

const EMPTY: OutcomeContent = { customerText: '', internalPlan: '', evidence: '', nextAction: '' };
const BASIC = {
  customerText: '안녕하세요. 정명 행정사사무소입니다. 상담에서 말씀해 주신 내용은 확인할 자료와 함께 검토하겠습니다. 검토를 마치면 다음 절차와 준비하실 내용을 안내드리겠습니다.',
  internalPlan: '상담에서 확인한 사실과 아직 확인할 사항을 구분한다. 제출 자료와 기관 안내를 대조하고, 담당자가 다음에 할 행동과 연락일을 정한다.',
};

function editableFields(value: OutcomeContent = EMPTY): OutcomeContent {
  const { customerText, internalPlan, evidence, nextAction } = value;
  return { customerText, internalPlan, evidence, nextAction };
}

export function ConsultationOutcomeEditor({ item, token, save, refresh, formatDateTime, copyText }: Props) {
  const outcome = item.consultationOutcome;
  const current = outcome?.current;
  const revision = outcome?.revision ?? 0;
  const memos = item.memos ?? [];
  const reviewedCount = current?.reviewedMemoCount ?? 0;
  const newMemoCount = memos.length - reviewedCount;
  const confirmed = outcome?.confirmed.at(-1);
  const confirmedNewMemoCount = confirmed ? memos.length - confirmed.reviewedMemoCount : 0;
  const [fields, setFields] = useState(() => editableFields(current));
  const [baseRevision, setBaseRevision] = useState(revision);
  const [checkedMemoCount, setCheckedMemoCount] = useState(current ? reviewedCount : memos.length);
  const [date, setDate] = useState(item.followUpDate ?? '');
  const [baseDate, setBaseDate] = useState(item.followUpDate ?? '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [copyNotice, setCopyNotice] = useState('');
  const latestDate = item.followUpDate ?? '';
  const dateEdited = item.status !== 'done' && date !== baseDate;
  const selectedDate = dateEdited ? date : latestDate;
  const stale = baseRevision !== revision || (dateEdited && baseDate !== latestDate);
  const changed = Object.entries(EMPTY).some(([key]) => {
    const field = key as keyof OutcomeContent;
    return fields[field].trim() !== (current?.[field] ?? '');
  }) || checkedMemoCount !== reviewedCount;
  const ready = Boolean(fields.customerText.trim() && fields.internalPlan.trim() && fields.evidence.trim());
  const reviewed = checkedMemoCount === memos.length;

  function change(field: keyof OutcomeContent, value: string) {
    setFields((previous) => ({ ...previous, [field]: value }));
    setNotice('');
  }

  function putDraft(draft: Pick<OutcomeContent, 'customerText' | 'internalPlan'>) {
    setFields((previous) => ({
      ...previous,
      customerText: previous.customerText.trim() ? previous.customerText : draft.customerText,
      internalPlan: previous.internalPlan.trim() ? previous.internalPlan : draft.internalPlan,
    }));
    setNotice('');
  }

  function reloadFields() {
    setFields(editableFields(current));
    setBaseRevision(revision);
    setCheckedMemoCount(current ? reviewedCount : memos.length);
    setDate(latestDate);
    setBaseDate(latestDate);
    setNotice('');
  }

  async function submit(confirm: boolean) {
    setBusy(true);
    try {
      const updateDate = confirm && dateEdited;
      const result = await save({
        consultationOutcome: {
          ...fields,
          expectedRevision: baseRevision,
          reviewedMemoCount: checkedMemoCount,
          confirm,
          ...(updateDate ? { expectedFollowUpDate: baseDate || null } : {}),
        },
        ...(updateDate ? { followUpDate: date || null } : {}),
      });
      if (!result.ok) {
        if (result.error === 'conflict') {
          const refreshed = await refresh();
          setNotice(refreshed
            ? '접수가 변경됐습니다. 새 메모와 저장 내용을 확인한 뒤 다시 시도해 주세요.'
            : '접수 변경을 확인하지 못했습니다. 편집 내용은 화면에 남아 있습니다.');
        } else {
          setNotice('저장하지 못했습니다. 입력을 확인하고 다시 시도해 주세요.');
        }
        return;
      }
      const saved = result.value.consultationOutcome;
      if (!saved) return;
      setBaseRevision(saved.revision);
      setFields(editableFields(saved.current));
      setBaseDate(result.value.followUpDate ?? '');
      if (updateDate || !dateEdited) setDate(result.value.followUpDate ?? '');
      setNotice(confirm ? '상담 결과를 확정했습니다.' : '초안을 저장했습니다.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="admin-item admin-reply">
      <summary>상담 후 결과 작성{current && newMemoCount > 0 && <span className="note"> · 새 메모 {newMemoCount}건</span>}</summary>
      {newMemoCount > 0 && current && <p className="note" role="status">저장한 결과 이후 새 처리 메모 {newMemoCount}건이 있습니다.</p>}
      {confirmedNewMemoCount > 0 && confirmed?.revision !== current?.revision && (
        <p className="note">가장 최근 확정본 이후 처리 메모 {confirmedNewMemoCount}건이 추가됐습니다.</p>
      )}
      <fieldset disabled={busy}>
        <legend>편집</legend>
        <button className="button" type="button" onClick={() => putDraft(BASIC)}
          disabled={Boolean(fields.customerText.trim() && fields.internalPlan.trim())}>
          기본 초안 넣기
        </button>
        <OutcomeAiDraft item={item} token={token} onDraft={putDraft}
          disabled={stale || Boolean(fields.customerText.trim() && fields.internalPlan.trim())} />
        {memos.length > 0 && <details className="admin-item" open={!reviewed || newMemoCount > 0}>
          <summary>참고할 처리 메모 ({memos.length}건)</summary>
          <ul className="admin-stat-list">
            {memos.map((memo, index) => (
              <li key={`${memo.at}-${index}`}>
                <div>{index >= reviewedCount && current && '새 메모 · '}{formatDateTime(memo.at)} · {memo.text}</div>
                <button className="button" type="button"
                  disabled={fields.internalPlan.length + memo.text.length + 1 > OUTCOME_LIMITS.internalPlan}
                  onClick={() => change('internalPlan', [fields.internalPlan.trim(), memo.text].filter(Boolean).join('\n'))}>
                  이 메모를 내부 계획에 넣기
                </button>
              </li>
            ))}
          </ul>
          {!reviewed && <button className="button" type="button" onClick={() => setCheckedMemoCount(memos.length)}>
            새 메모 확인함
          </button>}
        </details>}
        <label>고객 안내문
          <textarea rows={5} maxLength={OUTCOME_LIMITS.customerText} value={fields.customerText}
            onChange={(event) => change('customerText', event.target.value)} />
        </label>
        <label>내부 처리계획
          <textarea rows={4} maxLength={OUTCOME_LIMITS.internalPlan} value={fields.internalPlan}
            onChange={(event) => change('internalPlan', event.target.value)} />
        </label>
        <label>확인 근거 메모
          <textarea rows={2} maxLength={OUTCOME_LIMITS.evidence} value={fields.evidence}
            placeholder="확인한 자료, 기관 안내, 확인한 날짜"
            onChange={(event) => change('evidence', event.target.value)} />
        </label>
        <label>다음 행동
          <input type="text" maxLength={OUTCOME_LIMITS.nextAction} value={fields.nextAction}
            onChange={(event) => change('nextAction', event.target.value)} />
        </label>
        {item.status !== 'done' && <label>확정 시 다음 연락일
          <input type="date" value={selectedDate} onChange={(event) => {
            setBaseDate(latestDate);
            setDate(event.target.value);
            setNotice('');
          }} />
        </label>}
        <p className="note">확정하려면 고객 안내문, 내부 처리계획, 확인 근거를 입력하세요. 연락일을 정했다면 다음 행동도 적어 주세요.</p>
        {stale && <p className="note" role="alert">
          다른 화면에서 저장한 내용이 있습니다. 아래 확정 이력을 확인하고, 편집을 다시 시작하려면 저장본을 불러오세요.
        </p>}
        <div className="admin-actions">
          {stale && <button type="button" className="button" onClick={reloadFields}>현재 편집을 버리고 저장본 불러오기</button>}
          <button type="button" className="button" disabled={stale || !reviewed || !changed
            || !Object.keys(EMPTY).some((key) => fields[key as keyof OutcomeContent].trim())}
            onClick={() => void submit(false)}>초안 저장</button>
          <button type="button" className="button button--primary" disabled={stale || !reviewed || !ready
            || (item.status !== 'done' && Boolean(selectedDate) && !fields.nextAction.trim())
            || (Boolean(current?.confirmedAt) && !changed && !dateEdited)}
            onClick={() => void submit(true)}>확정 저장</button>
        </div>
        {notice && <p role="status" className="note">{notice}</p>}
      </fieldset>
      {current && <p className="note">
        작성 {formatDateTime(current.draftedAt)} · {current.confirmedAt
          ? `확정 ${formatDateTime(current.confirmedAt)}`
          : `초안 저장 ${formatDateTime(current.updatedAt)}`}
      </p>}
      {confirmed && <details className="admin-item" open>
        <summary>확정 이력 ({outcome!.confirmed.length}건)</summary>
        {[...outcome!.confirmed].reverse().map((entry) => (
          <details className="admin-item" key={entry.revision} open={entry === confirmed}>
            <summary>확정 {formatDateTime(entry.confirmedAt ?? entry.updatedAt)}</summary>
            <p className="note">작성 {formatDateTime(entry.draftedAt)}</p>
            <dl>
              <dt>고객 안내문</dt><dd className="admin-outcome-text">{entry.customerText}</dd>
              <dt>내부 처리계획</dt><dd className="admin-outcome-text">{entry.internalPlan}</dd>
              <dt>확인 근거</dt><dd className="admin-outcome-text">{entry.evidence}</dd>
              {entry.nextAction && <><dt>다음 행동</dt><dd className="admin-outcome-text">{entry.nextAction}</dd></>}
              {entry.followUpDate && <><dt>다음 연락일</dt><dd>{entry.followUpDate}</dd></>}
            </dl>
            {entry === confirmed && (
              <button type="button" className="button" onClick={async () => {
                setCopyNotice(await copyText(entry.customerText) ? '고객 안내문을 복사했습니다.' : '복사하지 못했습니다.');
              }}>고객 안내문 복사</button>
            )}
          </details>
        ))}
        {copyNotice && <p role="status" className="note">{copyNotice}</p>}
      </details>}
    </details>
  );
}
