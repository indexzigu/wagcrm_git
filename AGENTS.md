# WAG CRM Project Governance Rules

규칙은 실패 위험도 순서다 — 구현·디버깅·검증·보고 때 상위 우선순위 규칙을 먼저 확인한다.

**구조:** 이 파일은 항상 로드되는 **강제 코어**(P0·P1·P4·필독 라우터·문서
정책·완료의 정의)다. 도메인 규칙 P2·P3·P5(제품/UX), P6(배포·DB),
P7(데이터 계약), P8(디자인), P9(개발환경/QA)는 `docs/agents/` 모듈에 있고,
아래 **Mandatory Reading Router**가 읽기를 강제한다. P0~P9 번호는 다른 문서가
참조하는 식별자이므로 재부여 금지. 사용자 소통·보고·PR 본문은
한국어가 기본이다(코드·식별자·기술 용어는 영문 유지).

## Project Identity & Session Protocol

- **무엇을 위한 시스템인가:** 인플루언서 공동구매(공구) 캠페인 운영 CRM.
  셀러 발굴 → 아웃리치 → 캠페인(딜 × 셀러 × 회차) → 발주 → 네이버 주문
  동기화 → 정산 → 성과 리포트/셀러 포털까지, 운영자 한 사람이 전 과정을
  돌리는 내부 도구다.
- **사용자:** 내부 운영자(오너) 1인 + 읽기 전용 셀러(포털 `/<slug>`,
  `/p/[token]`). 다중 테넌트 SaaS가 아니다 — 모든 화면·기능 판단 기준은
  "오너의 운영 의사결정 지원"이다(P2).
- **저장소:** `indexzigu/wagcrm_git`(2026-08-28 신설) — **이 레포는 PUBLIC 이다.**
  push 하는 순간 전부 밖이므로 P0 의 데이터 노출 규칙이 늘 「현재 진행형」이다.
  직전 레포 `indexzigu/wagcrm` 의 이력에 지울 수 없는 고객 개인정보가 있어 옮겨
  왔다. 그 레포와 최초 레포 `indexzigu/wag-crm` 은 **비공개로 보존**하고 지우지
  않는다(이력·과거 PR 논의의 유일한 사본). ⛔ 두 구 레포에서 파일을 **되살려 오지
  말 것** — 이 이전을 무효로 만든다. 경위·PR 번호 판별은 P6 「Repo Migration」.
- **프로덕션:** `crm.ygrd.kr` — 셀프호스트 스택이 서빙한다. **머지 ≠ 배포다** —
  `main`은 통합 브랜치이고, 운영 반영은 셀프호스트 배포(메뉴바 「배포하기」)가
  `main`을 반영할 때 일어난다(반영 여부는 `~/selfhost/logs/deployed.sha` 로 판정).
  `release` 브랜치는 구 플랫폼 롤백 창구이고 승격은 수동 전용이다. 배포 경로·승격
  정책·배포 확인 절차의 **정본은 `docs/agents/deployment.md`(P6)**다 — 배포에 얽힌
  판단 전에 그 모듈 전문을 읽는다. 머지를 배포로 오인해 "내 커밋이 왜 prod에
  없나"를 버그로 조사하지 않는다.
- **세션 프로토콜:** 세션 시작 시 읽어야 하는 인계 문서는 없다. 이어받는
  작업이면 PR·브랜치·자동 메모리에서 맥락을 찾고, 미완으로 닫힌 작업이면 메인 레포
  `docs/handoff/` 에 그 PR·브랜치 이름의 재개 파일이 있는지 본다. 첫 코드 수정 전
  `docs/agents/codebase-map.md`(코드·문서 지도)를 1회 읽는다. 머지·배포 상태는
  gh·git·배포 마커에서 읽고 적어 두지 않는다.
- **작업 병합(Batching) 원칙:** 연관 소작업은 한 워크트리·PR에 누적하고, 중간 저장
  제안은 맥락 단절·고복잡 신규 작업 시에만 한다. 정본은 전역
  `~/.gemini/config/rules/rules-planning.md` §Work Batching, 이 레포의 비용 모델
  (절약 대상은 머지가 아니라 승격=빌드 횟수)은 P6 「작업 배칭」이다.

## P0. Critical Safety and Explicit Deny Rules

- **Destructive System Actions:** 루트 디렉터리 또는 시스템 설정을 대상으로
  하는 명령은 사용자 확인 없이 실행하지 않는다. 예: `rm -rf /`, 시스템 파일
  대상 `chmod`.

- **Critical Data Loss:** 보호 브랜치(`main`, `master`)에 대한 강제 푸시,
  원격 저장소 삭제, 대량 데이터 삭제처럼 복구가 어려운 작업은 명시적 확인
  없이는 수행하지 않는다.

- **Sensitive Credential Exposure:** `.env` 또는 secret 파일의 내용을 외부
  로그/API에 출력, 업로드, 이동하지 않는다. 필요한 경우 존재 여부만 확인하고
  값은 노출하지 않는다.

- **Financial or Account Changes:** 결제 설정 변경, 유료 서비스 구독, 계정
  권한 변경은 사용자 확인 없이 수행하지 않는다.

- **CRM/UX Intent Before Execution:** 사용자 피드백을 "삭제", "추가", "크기
  조정" 같은 단순 작업으로 축소하지 않는다. 먼저 운영 CRM 흐름, 의사결정
  목적, 정보 계층에 어떤 의미가 있는지 해석한다.

- **Repo .env Is Production DB:** 레포 `.env`의 `DATABASE_URL`은 **실제
  프로덕션 DB**다 — **이 맥에서 도는 셀프호스트 Supabase 스택**
  (`127.0.0.1:55432` = `supabase-db` 컨테이너)을 가리킨다. ⛔ 「클라우드 Supabase
  프로젝트」라는 옛 서술은 **SUPERSEDED** — 클라우드 Supabase 는 **은퇴 DB**이고,
  프로덕션으로 착각하면 진단이 정반대로 간다.
  `npm run dev`와 `scripts/*` 실행은 곧 프로덕션 데이터 작업이다.
  ⛔ `127.0.0.1` 을 보고 "로컬이니 안전"으로 읽지 말 것 —
  판정 SSOT `isRemoteDatabaseUrl()`(`src/lib/prisma-client.ts`)도 호스트가
  아니라 **sqlite 여부**로 가른다(로컬 postgres = remote 취급).
  대량 수정·삭제 스크립트는 오너 확인 없이 실행하지 않고,
  QA용 테스트 데이터는 주입 후 즉시 삭제하며, 실제 발주 메일·발송지연 처리
  등 외부 부수효과가 있는 버튼·API는 QA 중 절대 호출하지 않는다. Vercel의
  sensitive env는 `vercel env pull` 시 빈값으로 내려온다 — "값이 없다"고
  오판하지 말 것.

- **Public Repo Data Guard:** 커밋 메시지·PR 본문·**브랜치명**·코드 주석·레포 내
  문서에 셀러 실명, 프로덕션 실측 지표(매출·수량 등), 시크릿 값을 넣지 않는다.
  push 하면 즉시 공개이고, 지운 뒤에도 이력·PR 참조에 남는다. 기술 변경만 익명으로
  기술하고, 실측치는 대화 보고에만 담는다. 이미 푸시된 경우 정정은
  `--force-with-lease`로 한다. 일반 원칙 정본은 전역
  `~/.gemini/config/rules/security.md` §Public Repository Exposure, 이 레포의
  사고 경위·확인 절차는 P6 「공개 레포 노출 — 사고 경위와 확인 절차」다.
  - **브랜치명:** 하네스가 **세션 제목에서 자동 파생**하므로 제목의 실명이 (로마자로도)
    그대로 브랜치가 된다 — **push 전 브랜치명 1회 확인**(P6 커밋·푸시 절차).
  - **바이너리·표·이미지를 따로 셀 것:** 텍스트만 훑는 점검은 `.xlsx`·`.png` 안의
    개인정보를 못 본다. `.gitignore` 가 루트의 이미지·표 파일을 차단하고
    `archive-handoff-ignored.contract.test.ts` 가 그 차단과 앱 자산·픽스처의 통과를
    고정한다.
  - **시크릿:** 소스에 폴백 리터럴로 키를 두지 말 것
    (`hardcoded-secret-literals.contract.test.ts`가 강제). ⛔ **공개 레포에 진짜 운영
    자격증명을 등록하지 말 것** — CI 시크릿은 전부 자리표시자이고 CI 는 그것으로
    통과한다. 🪤 **키 대조는 등록처를 전부 열거한 뒤 판정한다**(개발 `.env` ·
    프로덕션 `~/selfhost/wagcrm/infra/selfhost/.env` · CI 시크릿 · **레포 밖
    사용처**) — 한 파일만 보고 「안 쓴다」고 말하지 않는다.

- **PR Body Minimization (PR 본문 최소화, 2026-08-28 오너 확정):** PR 본문은
  템플릿의 표준 2줄(로컬 상세 포인터 + 검증 마커)로 끝낸다 — 무엇이 바뀌었는지는
  **제목**이 말한다. GitHub(커밋 메시지·PR 본문·리뷰 코멘트)에
  쓰지 않는 것(종류 기준): ①프로덕션 실측치 ②실명 ③**오너 확정 문구와 그 배경**
  (운영 규칙의 "왜") ④**알려진 한계·과거 실패 이력·미해결 리스크** ⑤검증 상세
  로그(픽셀·색상값·관찰 기록). 파일 경로·함수명·테스트 통과 수는 허용한다.
  상세는 로컬 서고(`docs/private/`)에 두고, 로컬 핸드오프
  (`docs/handoff/pr-<NN>-<슬러그>.md`)에는 미완 작업의 재개 지점만 둔다. 검증 마커
  줄(`- [x] 배포 지침 및 검증 로그 확인 완료`)은 CI 가 grep 하므로 문자 그대로
  유지한다. 로컬 파일시스템이 없는 클라우드 세션은 ④를 PR 본문에 적지 말고
  **소스 주석·계약 테스트에 남기고**, PR 본문에는 「다음 세션이 볼 것: `<파일:줄>`」
  포인터만 둔다.

- **Seller-Facing Data Exposure:** 셀러가 보는 표면(포털 `/<slug>` ·
  `/p/[token]` · 성과 카드)은 해당 셀러 본인 데이터만 노출한다 — 타 셀러
  정보, 내부 원가·마진, 셀러 간 순위·집계 벤치마크는 어떤 형태로도 노출하지
  않는다(오너 확정). 포털 페이로드는 화이트리스트 방식
  (`src/lib/seller-portal.ts`)을 유지한다.

- **No Hallucinated Verification (상태 지레짐작 엄격 금지):** 도구 호출 사실만으로
  성공을 보고하지 말고 결과를 독립 검증한다 — 정본은 전역
  `CORE.md` P0 **Proof of Work & Absolute Verification**이다. **이 레포에서 쓰는
  도구**는 `gh api`(PR·체크·커밋 상태) · `scripts/await-promotion.sh --check`(코드
  통합·prod 반영 2단계 판정)이며, 판정 계약은 P6 Deployment Verification 절이다.
  <!-- contract:verify-deployment-status=retired section=agents-no-hallucinated-verification -->
  ⛔ **`scripts/verify-deployment.sh` 는 은퇴했다** — SHA 를 보지 않아 성공 오보고를
  만들었고, 지금은 항상 실패하는 묘비다(P6 🪤). 은퇴 사실은 여기와 P6 두 곳이 위
  기계 마커로 신고하며 `verify-deployment-doc-parity.contract.test.ts` 가 스크립트
  실상태와 대조한다 — **한 곳만 갱신하면 테스트가 깨진다.**

## Mandatory Reading Router (필독 라우터)

아래 표의 조건에 해당하는 작업은 **코드를 수정하기 전에** 지정 모듈을
**전문(全文)** 읽는다. 세션당 1회 읽고 캐시한다(같은 세션 내 재읽기 불요).
이것은 권고가 아니라 강제 규칙이다 — 모듈을 읽지 않고 해당 영역을 수정한
작업은 검증 미완으로 간주한다. 모듈에는 실사고에서 나온 금지·계약이 있다.
"일반 상식으로 아는 내용"이라는 이유로 건너뛰지 않는다.

| 작업 조건 | 필독 모듈 |
| --- | --- |
| 세션 첫 코드 수정 전(공통) | `docs/agents/codebase-map.md` — 스택·경로·코드 SSOT 표·문서 신뢰 지도 |
| 화면·UI·기능 변경(데스크톱/모바일 불문 — 직접 수정뿐 아니라 설계서 작성·하위 에이전트 위임 포함) | `docs/agents/product-ux.md` (P2·P3·P5) **+** `docs/agents/design-system.md` (P8) |
| 색·토큰·타이포·모션·애니메이션 | `docs/agents/design-system.md` (P8) |
| 커밋·푸시·PR·배포·마이그레이션·크론·시크릿 | `docs/agents/deployment.md` (P6) |
| 주문·정산·지표·집계·네이버/인스타 API·수집기·캐시 | `docs/agents/data-contracts.md` (P7) |
| dev 서버 기동·QA·테스트 작성/수정 | `docs/agents/dev-qa.md` (P9) |
| **지침·룰 `.md` 수정**(이 파일·`docs/agents/*`·전역 `~/.gemini/config/**`) | `~/.gemini/config/rules/rules-planning.md` §자기적용 — **승인 게이트** |

⚠️ **마지막 행은 사용자의 작업 지시("머지하게 해줘")를 룰 개정으로 번역하는 순간에도
발동한다.** 금지/허용의 신설·해제, 스코프 확대는 **제안 → 승인 → 집행**이다.

## P1. Autonomy and Source-of-Truth Rules

> **정본은 전역 `~/.gemini/config/harness/CORE.md` P1이다**(자율 실행·확인 프롬프트
> 금지·비대화형 기본값·"프로젝트 문서가 학습 데이터를 이긴다"). 여기엔 **이 레포의
> 예외와 좌표만** 남긴다.

- **이 레포의 자율 예외 — `scripts/*`와 `npm run dev`는 자율 범위 밖이다:**
  실행이 곧 프로덕션 데이터 작업이다(위 P0). 전역 P1의 "묻지 말고 실행"은
  **읽기·로컬 작업에만** 적용하고, 대량 수정·삭제 스크립트와 외부 부수효과(발주
  메일·발송지연 API)는 오너 확인을 받는다.

- **이 레포의 서브에이전트 좌표 — 정본은 전역 `CORE.md` P1.6 「Injected
  Self-Restraint vs. Routing Rule 5」와 `routing.md` 라우팅 규칙 5·8 이다:**
  Opus 5 세션에 기본 주입되는 `Do not call the AgentTool unless the user
  requested it` 은 **아래 완료의 정의 9번과 P8 라우팅 3번을 면제하지 않는다.**
  주입 출처·게이트 구조·허용(A 내부 / B 외부 레인)·금지 목록은 전역 정본에 있고
  **여기 복제하지 않는다.** 이 레포에서 A 군의 「프로젝트가 지정한 리뷰어」는
  `ss-ux-designer`(P8)다.

- **이 레포의 문서 우선 좌표:** Next 16.2는 대부분 모델의 학습 컷오프보다 최신이다 —
  App Router·캐시 API가 기억과 다르면 `node_modules/next/dist/docs/`(실존 확인됨)를
  정본으로 한다.

- **Existing Context Preservation:** 전역 지침은 기본값이며, 이 파일의 프로젝트별
  지침은 WAG CRM 작업 안에서 더 구체적인 기준이다(충돌 시 이 파일이 이긴다).

## P4. Execution Efficiency and Timeout Prevention

> **편집·복구·보고의 일반 규율 정본은 전역이다** — 정밀 치환·포트 복구는
> `~/.gemini/config/rules/rules-coding.md`(Precision Replacement · Dev Server
> Port Recovery), 컨텍스트 한계 시 핸드오프 기록 후 새 세션은
> `rules-planning.md`(Context Freeze Recovery), 성공 로그 덤프 금지·실패 시 첫
> 실행 가능 오류와 최소 근거만 보고·재현은 정확한 명령으로 유지는 `CORE.md` P4다.
> 여기엔 **이 레포의 구체 적용 목록만** 남긴다.

- **Concise Verification Reporting (전역 P4의 이 레포 적용 목록):** 루틴 검증
  명령 — `npm run build`, `npm test`, `npm run lint`, `npm run typecheck`,
  `npm run release:check`, `npm run qa:smoke`, Git 커밋 훅 — 의 성공 출력은
  덤프하지 않는다. pass/fail·의미 있는 수치·**기존 경고**·미해결 운영 리스크만
  보고한다(빌드 로그·린트 결과표·테스트 진행 출력·패키지 매니저 출력·훅 출력
  포함).

## Documentation Management Policy (문서 관리 정책)

- **설계서·계획서는 로컬 서고 `docs/private/`에 쓴다(모드 L):**
  `docs/private/specs/` · `docs/private/plans/` 는 git 미추적이다. superpowers
  브레인스토밍/플랜 스킬의 기본 경로(`docs/superpowers/…`)는 이 프로젝트에서
  **이 경로로 오버라이드**된다. 오너 확정 배경·약점 목록이 담기므로 추적 승격 금지
  (계약: `archive-handoff-ignored.contract.test.ts`). 워크트리 세션도 메인 레포
  사본에 쓴다. 소스 주석의 「설계 정본:」 포인터는 이 로컬 경로를 가리켜도 된다.

- **1문서 1역할:** 새 영속 `.md`를 만들기 전에 `docs/agents/codebase-map.md`의
  문서 지도에서 같은 역할의 문서가 있는지 확인한다. 역할이 겹치면 신설 금지 —
  기존 문서를 갱신한다.
- **지도 등록 의무:** 새 영속 문서를 만들면 같은 PR에서 문서 지도에
  등록한다(역할·신뢰 등급). 지도에 없는 문서는 다음 정리 때 아카이브 대상으로
  간주한다.
- **보드(2026-11-13 오너 승인 — 핸드오프 은퇴):** `PROJECT_MASTER.md` = **오너가
  처리할 일의 목록**(항목당 1줄 · PR 번호 필수 · 앵커 문자열로만 수정 · git 미추적).
  서사·검증 로그·함정은 쓰지 않는다 — 머지·배포 상태는 gh·git·배포 마커에서
  읽는다(`npm run board:check`). 세션 간 요령·함정은 자동 메모리와 코드(주석·계약
  테스트·`docs/agents/`)가 맡는다. 종전 인덱스 보드·수명주기·정리 패스
  대조 조항은 폐기됐다. `PROJECT_LOG.md` 는 더 쓰지 않는다(동결) — 완료 기록의
  정본은 머지된 PR 제목과 배포 마커다.
  - **보드는 앵커 문자열로만 수정한다 — 행 번호·배열 인덱스 쓰기 금지**(타 세션
    줄을 덮어쓴다). 앵커 미발견 시 중단 · 치환 1회 · 제거 개수 검증 · 백업은
    **레포 밖**에 두고 같은 턴에 지우지 않는다 · 편집 후 `diff` 로 타 세션 줄 무손상
    확인.
  - **로컬 전용(모드 L):** `PROJECT_MASTER.md` · `PROJECT_LOG.md` · `docs/handoff/*`
    (README 제외) · **`docs/archive/handoff/*`** 는 git 미추적이다. 워크트리 세션은
    이 파일들을 **메인 레포 루트의 단일 사본**(`git worktree list` 첫 항목)에 Bash 로
    쓰되(Write/Edit 은 앱 가드가 막음), 쓰기 전 `git -C <메인레포> check-ignore <경로>`
    로 미추적을 확인한다. ⚠️ 반대로 **추적 파일**은 메인 레포가 아니라 자기
    워크트리에서만 편집한다(타 세션 브랜치로 커밋된다; 탐지·복구는 P6 「추적 파일을
    메인 레포에서 편집·커밋하지 말 것」). git 백업이 없으므로 영속 가치가 있는 결정은
    코드·계약 테스트·`docs/agents/` 로 환원한다.
- **계획서·산출물 이관:** 계획서(`*_PLAN.md`)는 완료 내용이 본문을 압도하기
  시작하면 완료분을 `docs/archive/`로 옮긴다. 일회성 워크시트·디버그
  덤프·검증 캡처 문서는 해당 작업 종료 시 `docs/archive/`로 이동한다.
- **구현 현황의 정본은 `FEATURE_SPEC.md` 하나다.** 상태 요약 문서를 추가로
  만들지 않는다.

## Definition of Done — 작업 종료 전 순서대로 확인한다

1. `npm run typecheck`과 `npm run lint`(또는 변경 파일
   eslint) 클린 — 기존 경고는 보고에 명시. ⚠️ **맨 `npx tsc --noEmit` 을 쓰지
   말 것** — 신규 워크트리에서는 미추적 생성물이 없어 `TS2307` 로 거짓 실패한다
   (`typecheck` 이 그것을 먼저 만든다 — P9 타입체크 항목).
2. `npm test` 신규 회귀 0 — 선재 실패는 origin/main 재현으로 분리 입증.
3. UI 변경이면 실렌더 확인(dev 서버/스크린샷), 모바일 표면이면 UA 분기
   확인, 애니메이션이면 `review-animations` 통과(P8).
4. 배포로 이어지는 변경이면 `npm run release:check`(main push 시
   `release-preflight.yml`이 동일 번들을 재검증한다).
5. 스키마 변경이면 `prisma migrate dev`로 마이그레이션 생성(배포 시 자동
   적용) — `guard` 필수 체크가 shadow DB로 스키마↔마이그레이션 동기화 검증(P6).
6. 커밋·PR에 셀러 실명·실측치·시크릿 없음(P0), 제목 규약 준수 —
   `type(scope): 한글 요약` + PR 생성 직후 `#NN ` 프리픽스(P6). 본문은 P0 「PR 본문
   최소화」의 표준 2줄이다. **CLI로 PR 을 만들면 템플릿이 덮어써져 `Release Preflight`
   가 실패하므로, 본문에 반드시 `- [x] 배포 지침 및 검증 로그 확인 완료` 마커를
   포함한다.**
7. 오너가 해야 할 일이 남으면(육안 확인·승인·수동 실행) `PROJECT_MASTER.md` 에 1줄
   추가한다 — PR 번호 필수. 작업을 미완으로 두고 세션을 닫을 때만
   `docs/handoff/<slug>.md` 에 재개 지점을 적는다. 워크트리 세션은 메인 레포 사본에
   쓴다(모드 L). 로컬 파일시스템이 없는 환경(클라우드 세션)은 PR 본문 대신 최종 보고에
   남기되 P0 최소화 금지 범주를 지킨다.
   7-b. **변경 안내서 (오너용 · 정본 CORE.md P4 「변경 안내서」):** **오너 화면이나
   운영 동작이 바뀌는 변경이면** `docs/handoff/owner/<슬러그>.html`(+png, git 미추적,
   핸드오프처럼 메인 레포 루트)을 착수(standard 이상)·완료 두 시점에 채워 앱 파일 카드로 보내고
   결과 카드 🖼 줄에 링크한다. 문서·비UI·내부 리팩터는 🖼 한 줄만. 캡처는
   `npm run dev:demo`(가공 데이터) 또는 `dev:local`(sqlite)로만 — **`dev`·`dev:ro` 는
   운영 DB 라 금지.** 「후」 캡처는 위 3번 것을 재사용하고, 메뉴 경로는
   `src/components/crm/crm-sidebar.tsx` 의 실제 라벨로 쓴다.
   절차: `~/.gemini/config/skills/change-guide/SKILL.md`.
8. 보고는 성공 로그 덤프 없이 pass/fail과 의미 있는 수치만(P4).
9. **전문가 에이전트 교차 검증 (Subagent Cross-Validation):** 다음 중 하나라도
   해당하면 작업 종료 전 반드시 `Agent` 도구로 `code-reviewer` 등 전문가 서브
   에이전트를 소환해 (1)PR 룰 준수 및 (2)실제 로그 검증 여부를 교차 검증받는다 —
   순수 코드 변경량 100줄 이상(자동 생성 파일 제외), `prisma/schema.prisma` 변경,
   인증/권한 핵심 로직 변경. ⚠️ 세션에 기본 주입되는 `Do not call the AgentTool
   unless the user requested it` 은 **이 항목을 면제하지 않는다** — 위 P1 좌표가
   가리키는 전역 `CORE.md` P1.6 조문이 그 「사용자 요청」에 해당한다.
