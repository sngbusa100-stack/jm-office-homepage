# 정명 행정사사무소 홈페이지 (jungmyungoffice.com)

사무소 안내, 3분 셀프 진단, 온라인 상담 접수, 접수 관리 화면(`/admin`)이 들어 있다.

- 기술: Vite + React + TypeScript(화면), Vercel 서버 함수(`api/`), Upstash(접수 저장), 텔레그램(알림)
- 배포: GitHub `jm-office-homepage`의 master에 푸시하면 Vercel이 운영에 바로 올린다. **커밋·푸시·배포는 주인님 승인 뒤에만 한다.**
- 지금 상태와 주의할 점: `memory.md` / 할 일: `checklist.md` / 개업 절차: `docs/go-live-runbook.md`

## 실행

```powershell
npm ci
npm run dev      # 개발 화면
npm run check    # 형식 검사 + 시험 + 빌드 + 배포본 검사. 고친 뒤에는 항상 이것을 돌린다
```

## 관리자 AI 상담 초안

관리자가 접수 상세에서 **AI 상담 초안 만들기**를 누르면 가린 문의 본문과 선택 답변, 최근 후속 메모를 먼저 검토할 수 있다. 이름·연락처 등은 자동으로 가리고, 담당자가 남은 제3자 이름·상세 주소·업체명 등 개인 식별정보나 업무상 비밀을 지운 뒤에만 초안을 요청한다. 회신문과 내부 메모는 화면에서 검토하고 복사할 수 있다. 고객 회신은 담당자가 직접 보낸다.

운영에서는 기본 초안이 사용된다. AI를 켜려면 먼저 Vercel 팀의 AI Gateway 이용 가능 여부와 개인정보 처리 조건을 확인하고, 실제 외부 전송에 맞춰 사무소 개인정보처리방침과 상담 신청 안내를 점검한다. 이 홈페이지에 연결된 프로젝트의 OIDC로 합성 문의만 보내 확인한 뒤 서버 환경 변수 `CONSULT_AI_ENABLED=1`을 적용한다. 모델은 Vercel AI Gateway의 Gemini 2.5 Flash Lite를 사용하며, 데이터 보존 제한 조건을 충족하는 Vertex 경로로만 보낸다. [Vercel OIDC](https://vercel.com/docs/oidc) · [AI Gateway 데이터 보존 제한](https://vercel.com/docs/ai-gateway/security-and-compliance/zdr)

설정을 끄려면 `CONSULT_AI_ENABLED`를 제거하거나 `0`으로 바꾼다. 연결이 꺼졌거나, 승인된 전송 요청이 사무소 기준 시간당 20건을 넘거나, 모델 응답을 사용할 수 없으면 화면에 이유와 기본 초안을 표시한다. AI가 법령을 조회해 사실을 검증하는 기능은 없으므로, 담당자가 공식 근거와 서류를 대조한 뒤 회신한다.

## 상담 결과 작성의 무료 Gemini

관리자가 **무료 Gemini로 일반 안내 초안 만들기**를 열고 공개해도 되는 일반 질문을 새로 쓴 뒤 전송을 확인한다. Google에는 해당 질문과 고정된 작성 지침만 보낸다. 고객·업체 이름, 사건 원문과 경위, 내부 메모, 접수번호, 확정 결과는 질문 칸에 넣지 않는다. 알려진 식별정보와 원문 복사를 막는 검사는 보조 수단이다. Google은 무료 서비스 입력과 출력을 제품 개선에 사용할 수 있고 사람이 검토할 수 있다. 개인정보·민감정보·기밀정보는 무료 서비스 약관상 전송할 수 없다. 담당자는 생성된 안내와 확인 사항을 공식 근거 및 실제 사건 자료와 대조하고 확정한다. [Google 무료 서비스 약관](https://aistudio.google.com/docs/terms)

초기 상태는 꺼짐이다. 운영 적용을 승인받으면 아래 순서로 확인한다.

1. Google AI Studio에서 이 홈페이지 결과 작성 기능 전용 Google Cloud 프로젝트가 **Free** 등급인지 확인한다. Cloud Billing에서도 해당 프로젝트에 결제 계정이 연결되어 있지 않은지 확인한다. 키가 속한 프로젝트가 사용 등급을 결정한다. 결제를 연결했거나 다른 프로그램이 사용 중인 프로젝트의 키를 넣지 않는다. [키와 프로젝트](https://aistudio.google.com/docs/api-key) · [결제와 등급](https://aistudio.google.com/docs/billing)
2. 해당 프로젝트의 전용 Gemini API 인증 키를 Vercel의 이 홈페이지 프로젝트 Production 환경에서 서버 전용 비밀 변수 `CONSULT_OUTCOME_GEMINI_FREE_API_KEY`로 등록하고, 서버 변수 `CONSULT_OUTCOME_GEMINI_FREE_ENABLED=1`로 켠다. 키를 `VITE_` 변수나 소스에 넣지 않는다. 앱은 키의 프로젝트 결제 상태를 읽을 수 없으므로 활성화 전에 첫 단계의 확인이 필요하다.
3. 설정을 적용한 배포에서 공개 합성 질문 한 건으로 결과 생성과 편집을 확인한다. 프로젝트의 현재 한도는 Google AI Studio에서 확인한다. 사무소 전체 시간당 최대 20건까지 모델 호출을 시도하며, 설정 누락·한도 초과·Google 429·장애 시 작성 중인 내용으로 계속 작업한다. 다른 모델로 재호출하지 않는다. 끄려면 `CONSULT_OUTCOME_GEMINI_FREE_ENABLED`를 제거하거나 `0`으로 설정하고 적용한다. [Google 요청 한도](https://aistudio.google.com/docs/rate-limits)

모델은 표준 텍스트 생성의 무료 한도를 제공하는 안정 버전 `gemini-3.5-flash-lite`다. 2026년 11월 30일 확인 기준 무료 등급의 표준 입력·출력 비용은 0이고, 유료 등급 표준 단가는 백만 토큰당 입력 0.30달러, 출력 2.50달러다. Gemini 2.5 Flash는 2026년 12월 1일부터 3.5 Flash-Lite로 전환될 예정이므로 새 경로는 안정 모델 ID를 직접 사용한다. 운영 적용 전 공식 가격과 종료 공지를 확인한다. [모델](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite) · [가격](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite) · [종료 공지](https://aistudio.google.com/docs/deprecations#gemini-2.5-flash-models)

## 폴더

| 위치 | 무엇 |
|---|---|
| `src/data/` | **내용의 원본.** 사무소 정보·개업 스위치(`office.json`), 업무(`services.ts`), 업무분야 5개(`serviceAreas.ts`), 진단(`checks/`), 대표 소개(`profile.ts`), 처리방침(`privacyPolicy.ts`) |
| `src/pages/`, `src/components/` | 화면 |
| `src/lib/` | 주소별 제목·설명·sitemap(`pageMeta.ts`), 상담 전송, 통계 |
| `src/app/AppRouter.tsx` | 주소와 화면을 잇는 표 |
| `src/prerender/`, `scripts/prerender.mjs` | 빌드 때 검색용 HTML을 미리 만든다 |
| `src/test/`, `api/*.test.mjs` | 시험 |
| `api/` | 서버 함수. 밑줄 없는 파일이 주소(`consult`, `admin`, `connector`, `visa-handoff`, `funnel`, `cron-purge`), 밑줄로 시작하는 파일은 그 부품 |
| `scripts/` | 빌드 전후 검사, 개업 점검(`go-live-check`), 만들어지는 파일 생성기(`gen-*.ts`), 다른 저장소로 계약 복사(`sync-*`), 시험용 서버 |
| `public/` | 그대로 복사되는 파일 |
| `docs/` | 설계·계획·점검 문서(날짜가 이름 앞에 붙는다). `docs/history/`는 접어 둔 옛 기록 |
| `legacy/` | 2026-01 옛 사이트. 운영 빌드에 들어가지 않는다. 고치지 않는다 |

## 기능을 붙이거나 뺄 때 손댈 곳

빠뜨리면 `npm run check`가 알려 주도록 시험이 걸려 있다. 아래 순서대로 고치고 검사를 돌린다.

| 하려는 일 | 고칠 곳 |
|---|---|
| 문구 고치기 | 해당 `src/data/*.ts` 또는 화면 파일 → `pageMeta.ts`의 `PAGE_UPDATED_AT`에서 그 주소 날짜 |
| 고정 페이지 추가·삭제 | `src/pages/`에 화면 → `AppRouter.tsx` → `pageMeta.ts`(`STATIC_META`, `PAGE_UPDATED_AT`) → `vercel.json` rewrites 한 줄 |
| 업무 상세 페이지 추가·삭제 | `src/data/services.ts` → `serviceAreas.ts`의 `serviceSlugs` → `PAGE_UPDATED_AT` → `vercel.json` rewrites 한 줄 |
| 셀프 진단 추가·삭제 | `src/data/checks/<이름>.ts`와 `checks/index.ts` → `src/types/content.ts`의 `CheckDomain` → `npx vite-node scripts/gen-check-levels.ts`, `gen-reply-labels.ts` → `PAGE_UPDATED_AT` → `vercel.json` rewrites 한 줄 |
| 상담 접수 항목 추가·삭제 | 화면(`src/pages/ConsultPage.tsx`) → 검사(`api/_validate.mjs`) → 저장(`api/_store.mjs`) → `npm run contract:inquiry` → `npm run sync:inquiry-contract`(로컬 행정심판 시스템 사본) → 처리방침의 수집 항목 |
| 사무소 정보·개업 상태 | `src/data/office.json` 하나. `npm run go-live:check`로 확인 |
| 외부 자원(스크립트·글꼴·지도) 넣기 | `vercel.json`의 `Content-Security-Policy` 값도 함께 |
| 쓰면 안 되는 표현 목록 | `scripts/forbidden-phrases.mjs` |
| 쓰면 안 되는 디자인(AI 티) | `src/test/designTokens.test.ts`의 'AI 티 방지', 근거 `docs/2026-12-04-ai-look-cleanup-plan.md` |

직접 고치지 않는 파일: `api/_check-levels.mjs`, `api/_reply-labels.mjs`, `api/_inquiry-contract.json`(위 명령으로 다시 만든다).

## 다른 저장소와 이어진 곳

- 비자 진단센터(`D:\홈페이지\행정사 비자진단 홈페이지`): `api/_visa-handoff-contract.json`이 원본이고 `npm run sync:visa-contract`로 그쪽에 복사한다. `scripts/pre-open-phrases.mjs`는 두 저장소에 같은 내용으로 있어야 한다.
- 로컬 행정심판 시스템(`D:\행정사\1-행정심판`): `api/connector.js`로 접수를 가져간다. 접수 항목 계약은 `npm run sync:inquiry-contract`로 복사한다.
