import { useEffect, useRef, useState } from 'react';
import { requestOutcomeAiDraft } from '../lib/adminApi';
import type { InquiryRecord } from '../lib/adminApi';

const MESSAGES = {
  invalid_question: '개인정보나 사건 원문이 포함되어 있는지 확인하고, 공개 가능한 일반 질문으로 다시 써 주세요.',
  not_configured: '무료 Gemini 연결이 꺼져 있거나 전용 키가 설정되지 않았습니다. 아래 칸에서 계속 작성할 수 있습니다.',
  rate_limited: '무료 Gemini 또는 사무소의 요청 한도에 도달했습니다. 작성 중인 내용은 그대로 유지됩니다.',
  provider_unavailable: 'AI 초안을 가져오지 못했습니다. 아래 칸에서 계속 작성할 수 있습니다.',
};

export default function OutcomeAiDraft({ token, item, onDraft, disabled }: {
  token: string;
  item: InquiryRecord;
  onDraft: (draft: { customerText: string; internalPlan: string }) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function generate() {
    if (request.current || !confirmed || !question.trim() || disabled) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setMessage('');
    const response = await requestOutcomeAiDraft(token, item.id, question.trim(), confirmed, controller.signal);
    if (controller.signal.aborted) return;
    request.current = null;
    setPending(false);
    if (!response.ok) {
      setMessage(MESSAGES.provider_unavailable);
      return;
    }
    if (response.value.source === 'fallback') {
      setMessage(MESSAGES[response.value.reason]);
      return;
    }
    onDraft(response.value);
    setConfirmed(false);
    setMessage('공개 질문에 대한 일반 안내 초안을 만들었습니다. 실제 사건의 자료와 공식 근거를 확인하고 내용을 고쳐 주세요.');
  }

  return (
    <div className="admin-reply">
      <button className="button" type="button" aria-expanded={open} disabled={pending || disabled} onClick={() => {
        setOpen(!open);
        setConfirmed(false);
      }}>
        {open ? 'AI 초안 닫기' : '무료 Gemini로 일반 안내 초안 만들기'}
      </button>
      {open && (
        <>
          <p className="note">
            이 칸의 질문만 Google의 무료 Gemini로 보냅니다. Google은 입력과 답변을 서비스 개선에 사용할 수 있습니다.
            고객·업체 이름, 사건 경위, 원문, 메모, 내부 판단을 빼고 공개해도 되는 일반 질문을 새로 써 주세요.
          </p>
          <label>
            공개 가능한 일반 질문
            <textarea rows={4} maxLength={1500} value={question} disabled={pending || disabled}
              placeholder="예: 공공시설에서 판매 없이 전시하려면 일반적으로 어떤 기준을 확인하나요?"
              onChange={(event) => {
                setQuestion(event.target.value);
                setConfirmed(false);
                setMessage('');
              }} />
          </label>
          <label>
            <input type="checkbox" checked={confirmed} disabled={!question.trim() || pending || disabled}
              onChange={(event) => setConfirmed(event.target.checked)} />
            개인·민감·기밀 정보가 없는 공개 가능한 질문이며, 이 질문을 Google에 보내는 데 동의합니다.
          </label>
          <button className="button" type="button" disabled={!confirmed || !question.trim() || pending || disabled}
            onClick={() => void generate()}>
            {pending ? '일반 안내 초안을 만드는 중…' : '확인하고 AI 초안 만들기'}
          </button>
        </>
      )}
      {message && <p className="note" role="status">{message}</p>}
    </div>
  );
}
