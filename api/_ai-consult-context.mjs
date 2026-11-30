import { buildConsultBrief, describeDiagnosis } from './_consult-brief.mjs';
import LABELS from './_reply-labels.mjs';
import { buildReplyDraft } from './_reply-draft.mjs';
import { sanitizeVisaIntake } from './_visa-intake.mjs';

export const AI_CONTEXT_LIMIT = 6500;

const IDENTIFIERS = [
  /[\w.+-]+\s*@\s*(?:[a-z0-9-]+\s*\.\s*)+[a-z]{2,}/giu,
  /(?:\+?82[\s().-]*)?(?<!\d)(?:0(?:1[016789]|[2-6][1-5]?|70|50)|1[016789])[\s().-]*\d{3,4}[\s().-]*\d{4}(?!\d)/gu,
  /(?<!\d)\d{6}[\s.-]*[1-8]\d{6}(?!\d)/gu,
  /(?<!\d)\d{3}[- ]?\d{2}[- ]?\d{5}(?!\d)/gu,
  /(?<!\w)(?:[A-Z]\d{8}|[A-Z]\d{3}[A-Z]\d{4})(?!\w)/giu,
  /(?:https?:\/\/|www\.)[^\s<>"']+/giu,
  /(?:[가-힣0-9·]{2,}(?:대로|로|길)\s*\d{1,5}(?:-\d+)?|[가-힣]{1,8}(?:동|리)\s*\d{1,5}-\d{1,5})(?:\s+\d+(?:동|층|호))*/gu,
  /(?<!\d)\d{1,5}\s*(?:동|층)\s*\d{1,5}\s*호(?!\d)/gu,
  /(?:[가-힣]{2,4}|[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})\s*(?=씨(?:\s|[가-힣]|$)|님(?:\s|[가-힣]|$))/gu,
  /(?<=(?:성함|성명|이름|대표자|담당자|소유자)\s*[:：=]\s*)(?:[가-힣]{2,5}|[A-Za-z][A-Za-z.' -]{1,48})/gu,
  /(?<=(?:연락처|전화번호|주민등록번호|외국인등록번호|여권번호|계좌번호|접수번호|사건번호|사업자등록번호|차량번호|상세 주소)\s*[:：=]\s*)[\p{L}\p{N}][\p{L}\p{N} .()/+-]{1,90}/gu,
];

export function normalizeAiConsultText(text) {
  return text.normalize('NFKC').replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/gu, '');
}

export function maskAiConsultText(text, record) {
  let masked = normalizeAiConsultText(text);
  for (const identifier of [record.name, record.phone, record.email, record.id]) {
    if (typeof identifier !== 'string' || !identifier.trim()) continue;
    const escaped = Array.from(identifier.normalize('NFKC').trim()).map(
      (char) => char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    );
    masked = masked.replace(new RegExp(escaped.join('\\s*'), 'giu'), '[가림]');
  }
  for (const pattern of IDENTIFIERS) masked = masked.replace(pattern, '[가림]');
  return masked.trim();
}

export function prepareAiConsultContext(record) {
  if (record.purged) return '';
  const excerpt = (text, limit) => typeof text === 'string' ? maskAiConsultText(text, record).slice(0, limit) : '';
  const message = excerpt(record.message, 2200);
  const diagnosis = describeDiagnosis(record.diagnosis).map(({ question, answer }) => `- ${question} ${answer}`).join('\n');
  // 비자 자가진단은 허용된 선택형 답만 받으며 날짜나 연락처 같은 입력 칸이 없다.
  const visaAnswers = record.visaDiagnosis?.answers;
  const visa = visaAnswers && Object.entries(visaAnswers)
    .filter(([key, answer]) => /^[A-Za-z][\w-]{0,60}$/.test(key) && typeof answer === 'string' && /^[a-z][a-z_-]{0,60}$/i.test(answer))
    .map(([key, answer]) => `- ${key} ${answer}`).join('\n');
  const intake = record.visaIntake ? sanitizeVisaIntake(record.visaIntake, { visaDiagnosis: record.visaDiagnosis }) : null;
  const visaIntake = intake?.ok && Object.entries(intake.value)
    .filter(([key]) => !['nationality', 'languageOther', 'subjectNotified', 'stayStatusFrom'].includes(key))
    .map(([key, value]) => '- ' + key + ' ' + value).join('\n');
  const deadlineReport = Object.hasOwn(LABELS.brief.deadlineReport, record.deadlineReport)
    ? LABELS.brief.deadlineReport[record.deadlineReport] : '';
  const memos = (Array.isArray(record.memos) ? record.memos : []).slice(-4)
    .map((memo) => excerpt(memo?.text, 650)).filter(Boolean);
  if (!message && !diagnosis && !visa && !visaIntake && !deadlineReport && !memos.length) return '';
  return maskAiConsultText([
    record.topic && `분야\n${record.topic}`,
    message && `문의 본문\n${message}`,
    diagnosis && `자가진단 선택 답변\n${diagnosis}`,
    visa && `비자 자가진단 선택 답변\n${visa}`,
    visaIntake && `비자 접수 선택 답변\n${visaIntake}`,
    deadlineReport && `처분서·통지서 기한에 관한 답변\n${deadlineReport}`,
    memos.length && `저장한 후속 메모 (오래된 순서)\n${memos.join('\n')}`,
  ].filter(Boolean).join('\n\n'), record).slice(0, AI_CONTEXT_LIMIT);
}

export function buildBasicConsultDraft(record) {
  const reply = buildReplyDraft(record);
  return {
    draft: reply?.text ?? [
      '안녕하세요. 정명 행정사사무소입니다.',
      '보내 주신 문의를 확인했습니다. 말씀해 주신 상황에서 어떤 절차를 검토해야 하는지 살펴보겠습니다.',
      '검토에 필요한 자료가 더 있으면 어떤 자료를 준비해 주시면 되는지 말씀드리겠습니다.',
      '필요한 절차와 비용은 자료와 공식 근거를 확인한 뒤 안내드리겠습니다.',
    ].join('\n\n'),
    notes: reply?.notes ?? ['문의의 핵심 질문과 이미 받은 답을 원문에서 확인한 뒤 회신문을 손봐 주세요.'],
    brief: buildConsultBrief(record) ?? [],
  };
}
