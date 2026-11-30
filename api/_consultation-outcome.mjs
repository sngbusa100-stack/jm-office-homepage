export const OUTCOME_LIMITS = Object.freeze({
  customerText: 3000,
  internalPlan: 3000,
  evidence: 1000,
  nextAction: 300,
});

/** 기존 접수에 필드가 없어도 첫 작성부터 시작할 수 있다. */
export function applyConsultationOutcome(record, input, followUpDate, now) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0
      || !Number.isSafeInteger(input.reviewedMemoCount) || input.reviewedMemoCount < 0
      || typeof input.confirm !== 'boolean') {
    return { ok: false, error: 'invalid_outcome' };
  }

  const previous = record.consultationOutcome;
  if ((previous?.revision ?? 0) !== input.expectedRevision
      || (record.memos ?? []).length !== input.reviewedMemoCount
      || (followUpDate !== undefined && input.expectedFollowUpDate !== (record.followUpDate ?? null))) {
    return { ok: false, error: 'write_conflict' };
  }

  const content = {};
  for (const [key, limit] of Object.entries(OUTCOME_LIMITS)) {
    if (typeof input[key] !== 'string' || input[key].length > limit) {
      return { ok: false, error: 'invalid_outcome' };
    }
    content[key] = input[key].trim();
  }
  const scheduledDate = record.status === 'done' ? null
    : followUpDate === undefined ? (record.followUpDate ?? null) : followUpDate;
  if ((input.confirm && (!content.customerText || !content.internalPlan || !content.evidence
      || (scheduledDate && !content.nextAction)))
      || !Object.values(content).some(Boolean)
      || (followUpDate !== undefined && !input.confirm)) {
    return { ok: false, error: 'invalid_outcome' };
  }

  const latest = previous?.current;
  if (latest?.confirmedAt && input.reviewedMemoCount === latest.reviewedMemoCount
      && Object.keys(content).every((key) => latest[key] === content[key])
      && followUpDate === undefined) {
    return { ok: false, error: 'write_conflict' };
  }

  const at = now.toISOString();
  const revision = input.expectedRevision + 1;
  const current = {
    ...content,
    revision,
    reviewedMemoCount: input.reviewedMemoCount,
    draftedAt: latest && !latest.confirmedAt ? latest.draftedAt : at,
    updatedAt: at,
    ...(input.confirm ? { confirmedAt: at, followUpDate: scheduledDate } : {}),
  };
  return {
    ok: true,
    value: {
      current,
      revision,
      confirmed: input.confirm ? [...(previous?.confirmed ?? []), current] : previous?.confirmed ?? [],
    },
  };
}
