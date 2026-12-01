export const FACT_LABELS: Readonly<{
  customer_statement: string;
  document_verified: string;
  commitment: string;
}>;
export const DOCUMENT_LABELS: Readonly<{
  customer_reply: string;
  document_request: string;
  fact_summary: string;
}>;
export type OutcomeFactKind = keyof typeof FACT_LABELS;
export type OutcomeDocumentKind = keyof typeof DOCUMENT_LABELS;

export interface OutcomeFact {
  kind: OutcomeFactKind;
  text: string;
  source: { memoIndex: number; memoAt: string; sentenceIndex: number; originalText: string };
  forCustomer?: boolean;
}

export interface OutcomeDocument {
  kind: OutcomeDocumentKind;
  text: string;
}

export const OUTCOME_FACT_LIMIT: number;
export const OUTCOME_FACT_TEXT_LIMIT: number;
export const OUTCOME_DOCUMENT_TEXT_LIMIT: number;
export const DOCUMENT_REQUEST_PLACEHOLDER: string;
export function memoSentences(text: string): string[];
export function buildOutcomeDocument(kind: OutcomeDocumentKind, facts: OutcomeFact[]): string;
export function customerDocumentConflicts(
  documents: OutcomeDocument[], facts: OutcomeFact[], previouslySelected?: OutcomeFact[],
): OutcomeDocumentKind[];
