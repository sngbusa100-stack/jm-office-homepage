import type { AiConsultDraft, InquiryRecord } from '../src/lib/adminApi';

export const AI_CONTEXT_LIMIT: number;
export function maskAiConsultText(text: string, record: InquiryRecord): string;
export function prepareAiConsultContext(record: InquiryRecord): string;
export function buildBasicConsultDraft(record: InquiryRecord): Pick<AiConsultDraft, 'draft' | 'notes' | 'brief'>;
