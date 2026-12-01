import { useState } from 'react';
import {
  buildOutcomeDocument, DOCUMENT_LABELS, FACT_LABELS, memoSentences,
  OUTCOME_DOCUMENT_TEXT_LIMIT, OUTCOME_FACT_LIMIT, OUTCOME_FACT_TEXT_LIMIT,
} from '../../api/_outcome-facts.mjs';
import type { OutcomeDocument, OutcomeDocumentKind, OutcomeFact, OutcomeFactKind } from '../../api/_outcome-facts.mjs';
import type { InquiryMemo } from '../lib/adminApi';

export type WorkingDocument = OutcomeDocument & { selected: boolean };

interface Props {
  memos: InquiryMemo[];
  facts: OutcomeFact[];
  documents: WorkingDocument[];
  onFacts: (facts: OutcomeFact[]) => void;
  onDocuments: (documents: WorkingDocument[]) => void;
  formatDateTime: (value: string) => string;
}

export function CallOutcomeFields({ memos, facts, documents, onFacts, onDocuments, formatDateTime }: Props) {
  const [sourceOpen, setSourceOpen] = useState(() => facts.length === 0);
  function changeFact(index: number, patch: Partial<OutcomeFact>) {
    onFacts(facts.map((fact, position) => position === index ? { ...fact, ...patch } : fact));
  }

  function changeDocument(kind: OutcomeDocumentKind, patch: Partial<WorkingDocument>) {
    onDocuments(documents.map((document) => document.kind === kind ? { ...document, ...patch } : document));
  }

  return (
    <>
      <details className="admin-item" open={sourceOpen} onToggle={(event) => setSourceOpen(event.currentTarget.open)}>
        <summary>통화 메모에서 문장 선택</summary>
        {memos.length === 0 && <p className="note">위 처리 메모에 통화 내용을 먼저 기록해 주세요.</p>}
        {memos.map((memo, memoIndex) => (
          <div className="admin-item" key={`${memo.at}-${memoIndex}`}>
            <p className="note">{formatDateTime(memo.at)}</p>
            <ul className="admin-stat-list">
              {memoSentences(memo.text).map((originalText, sentenceIndex) => {
                const source = { memoIndex, memoAt: memo.at, sentenceIndex, originalText };
                const alreadySelected = facts.some((fact) => fact.source.memoIndex === memoIndex
                  && fact.source.sentenceIndex === sentenceIndex
                  && fact.kind === 'customer_statement' && fact.text === originalText);
                return (
                  <li key={sentenceIndex}>
                    <div>{originalText}</div>
                    <button className="button" type="button" disabled={alreadySelected || facts.length >= OUTCOME_FACT_LIMIT}
                      onClick={() => onFacts([...facts, { kind: 'customer_statement', text: originalText, source }])}>
                      문장 선택
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </details>
      {facts.length > 0 && (
        <fieldset>
          <legend>선택한 문장 분류·편집</legend>
          {facts.map((fact, index) => (
            <div className="admin-item" key={index}>
              <p className="note">원문 · {formatDateTime(fact.source.memoAt)} · {fact.source.originalText}</p>
              <label>사실 구분
                <select value={fact.kind} onChange={(event) => changeFact(index, { kind: event.target.value as OutcomeFactKind })}>
                  {Object.entries(FACT_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <label>편집 내용
                <textarea rows={2} maxLength={OUTCOME_FACT_TEXT_LIMIT} value={fact.text}
                  onChange={(event) => changeFact(index, { text: event.target.value })} />
              </label>
              <label className="admin-check">
                <input type="checkbox" checked={Boolean(fact.forCustomer)}
                  onChange={(event) => changeFact(index, { forCustomer: event.target.checked })} />
                고객용 문서에 넣기
              </label>
              <button className="button" type="button" onClick={() => onFacts(facts.filter((_, position) => position !== index))}>
                선택 취소
              </button>
            </div>
          ))}
        </fieldset>
      )}
      <fieldset>
        <legend>작성할 문서 선택</legend>
        <p className="note">고객 회신문과 자료요청서의 초안에는 ‘고객용 문서에 넣기’를 선택한 내용만 사용합니다. 이미 작성한 문서는 선택을 바꾼 뒤에도 직접 편집할 수 있습니다.</p>
        {documents.map(({ kind, text, selected }) => {
          const label = DOCUMENT_LABELS[kind];
          const usableFacts = facts.filter((fact) => fact.text.trim() && (kind === 'fact_summary' || fact.forCustomer));
          const draft = selected && !text.trim() && usableFacts.length ? buildOutcomeDocument(kind, usableFacts) : '';
          const tooLong = draft.length > OUTCOME_DOCUMENT_TEXT_LIMIT;
          return (
            <div className="admin-item" key={kind}>
              <label className="admin-check">
                <input type="checkbox" checked={selected}
                  onChange={(event) => changeDocument(kind, { selected: event.target.checked })} />
                {label}
              </label>
              {selected && <>
                <button className="button" type="button" disabled={!draft || tooLong}
                  onClick={() => changeDocument(kind, { text: draft })}>
                  {label} 초안 만들기
                </button>
                {tooLong && <p className="note">초안이 {OUTCOME_DOCUMENT_TEXT_LIMIT.toLocaleString()}자를 넘습니다. 선택한 내용을 줄이거나 문서를 직접 작성해 주세요.</p>}
                <label>{label} 내용
                  <textarea rows={6} value={text} maxLength={OUTCOME_DOCUMENT_TEXT_LIMIT}
                    onChange={(event) => changeDocument(kind, { text: event.target.value })} />
                </label>
                {text.trim() && <details>
                  <summary>{label} 미리보기</summary>
                  <p className="admin-outcome-text">{text}</p>
                </details>}
              </>}
            </div>
          );
        })}
      </fieldset>
    </>
  );
}
