// 크론 잡 명세 SSOT — 레이더 카드(system-radar-card.tsx)의 표시 목록과 수동 실행 API
// (/api/system/cron-run)의 허용 목록이 이 한 파일에서 나온다. 예전에는 두 파일이 각자
// 목록을 들고 "함께 갱신할 것" 주석으로만 동기화했는데, collect-qnas·analyze-voc 추가 때
// 레이더만 갱신돼 수동 실행 버튼이 400으로 죽는 드리프트가 실제로 났다. 서버 라우트가
// import해야 하므로 "use client" 파일이 아닌 여기(중립 모듈)에 둔다.
//
// 예정 시각(timeKst)은 **스케줄 정본인 `infra/selfhost/crontab`**(오너 맥, KST로 돈다)의
// 분·시를 그대로 옮긴 값이다. 스케줄이나 잡 목록을 바꾸면 그 파일과 이 목록을 함께 갱신한다
// — 라우트 존재·스케줄 등록·표기 정합은 cron-jobs.contract.test.ts가 검증한다.
// scheduled-crons.yml은 수동 재실행(workflow_dispatch) 폴백 전용이다.
//
// ⛔ 종전 서술 "스케줄 정본은 vercel.json crons"는 **SUPERSEDED**(2026-08-15) — 2026-08-13
// 컷오버 이후 실제 발화 주체는 자체호스팅 crontab 인데 vercel.json 에 crons 가 남아 있어,
// 구 Vercel 배포가 **같은 잡을 1분 뒤에 또 발화**하고 있었다(07:00 자체호스팅 / 07:01 구
// 배포, 실측). vercel.json 은 배포마다 크론을 재등록하므로 파일에 남겨 두는 것 자체가
// 부활 장치였다 — crons 키를 제거했고, 그 부재를 계약 C2 가 고정한다.
// desc: 행 클릭 시 여는 인박스 팝오버의 설명 문구(무엇을 하는 크론인지, 오너 참조용).
//
// lane: 이 잡을 **누가 발화하는가**. "vercel" = 공용 스케줄러(`infra/selfhost/crontab`, 기본.
// 값 이름은 안정 식별자라 컷오버 후에도 그대로 둔다) · "local" = 오너 맥의 launchd 러너.
// 레인을 필드로 둔 이유는 계약이 양방향이기 때문이다 — 공용 레인은 crontab 에 **있어야**
// 하고(C6), local 레인은 거기 **없어야** 한다(C2)(둘 다 있으면 이중
// 발화이고, 둘 다 없으면 레이더가 안 도는 크론을 예정 시각과 함께 보여 주는 거짓말이 된다).
//
// ✅ **2026-08-19 현재 local 레인은 비어 있다** — 마지막 거주자 capture-stories 가 공용
// 레인으로 돌아왔다(오너 결정). 로컬 레인이 존재한 이유는 "뷰어가 **Vercel** 클라이언트에
// 캡차를 요구한다"(2026-08-04)였는데, 2026-08-13 셀프호스팅 컷오버로 **앱 자체가 오너 맥에서
// 돌게 되어** 공용 레인의 발화도 주거용 IP 를 탄다 — 전제가 소멸했다.
//   🪤 **레인을 하나 더 두는 것 자체가 비용이었다.** 로컬 레인의 launchd 러너는 공용 레인과
//   **다른 env 파일**(개발 체크아웃의 `.env`)을 읽었는데, 그 파일이 프리뷰 DB 를 가리키게
//   바뀌자 러너가 매일 밤 DB 접속 실패로 즉사했다. 상태 기록조차 DB 쓰기라 `SystemTaskStatus`
//   는 마지막 성공에 얼어붙었고 — 즉 **관측 상실이 실패의 결과가 아니라 실패와 함께** 왔다 —
//   6일 뒤 오너가 화면에서 알아채기 전까지 아무 신호가 없었다(스토리는 24h 뒤 소멸이라
//   그 6일치는 소급 불가). 새 잡을 로컬 레인에 놓고 싶어지면 이 대가를 먼저 계산할 것.
// 레인 필드와 아래 계약(C2·C5 의 local 분기)은 **의도적으로 남겨 둔다** — 판정 장치를 지우면
// 다음 로컬 잡이 무방비로 태어난다. 지금은 대상이 0건이라 공회전(vacuous)한다.
//
// ⛔ collect-reviews(상품 리뷰 수집, 구 08:15)는 이 목록에 없다 — 안 도는 크론을 "매일 08:15"로
// 계속 보여 주면 레이더가 거짓말을 한다(마지막 실행만 낡아 갈 뿐 상태는 정상으로 남는다).
// 2026-07-19 스케줄 일시중단 → **2026-07-31 오너 결정으로 중단 확정**: 네이버 안티봇 강화로
// 서버·로컬 7경로 전부 차단됐고(주거용 IP에서도 CAPTCHA — 원인이 IP가 아니라 자동화 탐지),
// 실행 위치·언어를 바꿔도 동일하다. **재시도·우회 금지**(상세·금지 목록:
// REVIEW_QNA_COLLECTION_PLAN.md §2-B-종결). 재개는 **네이버 공식 리뷰 API 제공 시**에만 하고,
// 그때 vercel.json crons 추가와 **같은 PR에서** 이 행을 되돌린다. 리뷰 공백은 문의(QnA) 기반
// VOC(collect-qnas + analyze-voc)가 메우고 있다.
import { isTransientErrorKind, type CronErrorKind } from "@/lib/cron-error-kind";

/** 이 잡을 누가 발화하는가 — 위 lane 주석이 정본. */
export type CronLane = "vercel" | "local";

export type KnownJob = {
  readonly key: string;
  readonly name: string;
  readonly cycle: string;
  readonly timeKst: string;
  readonly lane: CronLane;
  readonly desc: string;
  /**
   * 「성공 기록인데 산출 없음」(사고 B) 판정 선언 — **모든 작업이 명시적으로 갖는다**
   * (`cron-jobs-output.contract.test.ts` 가 강제). `null` = 판정 면제(할 일 없는 회차가 정상인 작업).
   * 선언하면 래퍼가 응답 본문의 `targets`·`produced` 로, 대상이 있었는데 산출 0 인 SUCCESS 가
   * `zeroRunsToFlag` 회 연속이면 사고를 연다. 1단계 선언 대상은 실질 실패 선언
   * (`declareTotalFailure`·`declareStoryCaptureOutcome`)을 이미 쓰는 작업뿐이다(설계 ⚙️J8).
   * ℹ️ 선언된 5개는 `produced = 성공 수`라 「대상>0·산출0」이 곧 `failed:true`(사고 A)와 겹친다 — 받아들인
   * 한계이고, 기간 기준 보강은 후속 단계 몫이다(docs/private/specs/2026-10-18-cron-self-healing-design.md ⚙️J8).
   * ⛔ capture-stories 는 `null`(판정 면제)이다(2026-10-20). 스토리는 24시간이면 사라지고 셀러가 며칠씩
   * 안 올리는 것이 흔해 「대상>0·산출0」만으로는 고장과 정상을 가를 수 없다 — 첫 실 B 경보가 바로 그
   * 거짓 경보였다(대상 1명이 2주간 스토리 0개, 뷰어 조회 정상). 뷰어 형식 변경 같은 진짜 고장은
   * 「응답 미포착」·「응답 형식 불일치」(`extractStoryItems`, story-viewer-fetch.ts) 오류로 남아 전원
   * 실패 시 사고 A 가 된다 — 「스토리 없음」 응답은 `items: []` 라 이 오류에 걸리지 않는다(2026-10-20
   * 실측). 「뷰어가 본 수」로 바꿔도 그날 값이 0이라 해법이 아니다.
   */
  readonly output: { readonly label: string; readonly zeroRunsToFlag: number } | null;
  /**
   * 일시 장애 자동 재시도 정책 — **모든 작업이 명시적으로 갖는다**(`cron-jobs-retry.contract.test.ts` 가
   * 값 표까지 고정). 정본은 설계 §5.4.1 확정판(docs/private/plans/2026-10-21-cron-self-healing-phase3.md
   * 「작업별 재시도 정책」). 모르면 `"never"` 가 기본이다 — 재시도는 같은 부수효과를 한 번 더 내는 일이라
   * 다시 불러도 안전하다는 근거(멱등·호출 상한·진행 중 실행 확인)가 코드로 확인된 작업만 회차를 준다.
   * 재시도 대상 오류 종류는 `isTransientErrorKind`(네트워크·시간 초과·외부 서버 오류·앱 응답 없음)뿐이고,
   * 대기 간격은 `RETRY_DELAYS_SEC` 공용이다. 실제 재호출은 `infra/selfhost/run-cron.sh` 가 한다.
   */
  readonly retry: { readonly max: 1 | 2 } | "never";
  /**
   * 선언하면 정상화 알림이 「확인 대상 0건」 회차(정상화 증거 `targets === 0`)를 성공처럼 알리지 않는다
   * (`formatRecovery`·묶음 요약). 사고는 그대로 닫는다 — 바뀌는 건 문구뿐이다. 0건 성공이 곧 회복 증거인
   * 연결형 작업은 선언하지 않는다(기본 = 기존 문구). 대상이 없으면 고장 여부를 가릴 수 없는 작업만 선언한다.
   */
  readonly zeroTargetNotProof?: true;
};

// ⚠️ `as const` 가 아니라 명시 타입인 것은 **의도다.** 리터럴 추론을 쓰면 lane 의 타입이 현재
// 값들의 합집합(= 지금은 "vercel" 하나)으로 좁아져, 계약 테스트의 `lane === "local"` 비교가
// **TS2367 로 컴파일 자체를 거부한다** — 즉 로컬 레인이 비는 순간 그 가드를 지우도록 타입이
// 등을 떠민다. 넓힌 것은 lane 뿐 아니라 key 도지만 소비처는 전부 string 으로 쓴다(전수 확인).
export const KNOWN_JOBS: readonly KnownJob[] = [
  { key: "enrich-inbox", name: "인박스 썸네일 수집", cycle: "매일", timeKst: "03:00", lane: "vercel", desc: "발굴 인박스에 등록된 셀러 후보의 프로필 썸네일을 수집·보강합니다.", output: null, retry: "never" },
  { key: "rehost-seller-media", name: "미디어 재호스팅", cycle: "매일", timeKst: "05:00", lane: "vercel", desc: "셀러 프로필·미디어 이미지를 외부 URL에서 내부 저장소로 재호스팅해 만료를 방지합니다.", output: null, retry: { max: 2 } },
  { key: "naver-settlement-sync", name: "네이버 정산 동기화", cycle: "매일", timeKst: "06:30", lane: "vercel", desc: "네이버페이 정산 내역을 조회해 캠페인 정산 케이스에 반영합니다.", output: null, retry: "never" },
  { key: "naver-order-sync", name: "네이버 발주 동기화", cycle: "매일", timeKst: "09:00", lane: "vercel", desc: "네이버 스토어 주문 스냅샷을 수집해 발주·배송 상태를 갱신합니다.", output: null, retry: { max: 1 } },
  { key: "enrich-references", name: "레퍼런스 심층 수집", cycle: "매일", timeKst: "07:30", lane: "vercel", desc: "발굴 레퍼런스의 인스타·유튜브 상세 지표를 심층 수집합니다.", output: { label: "참조 지표", zeroRunsToFlag: 2 }, retry: { max: 1 } },
  { key: "collect-qnas", name: "상품 문의 수집", cycle: "매주 월", timeKst: "08:00", lane: "vercel", desc: "네이버 상품문의·고객문의(VOC)를 수집해 상품·캠페인에 귀속합니다.", output: null, retry: { max: 1 } },
  { key: "analyze-voc", name: "VOC AI 인사이트", cycle: "매일", timeKst: "08:30", lane: "vercel", desc: "신규 문의·리뷰가 임계 이상 쌓인 판매 조건만 골라 AI 요약(소구점·불만·FAQ)을 생성합니다.", output: { label: "VOC 분석", zeroRunsToFlag: 2 }, retry: { max: 1 } },
  { key: "price-monitoring", name: "최저가 모니터링", cycle: "매일", timeKst: "13:00", lane: "vercel", desc: "캠페인 상품의 최저가를 판매기간 ±7일 창에서 수집하고 가격 위반을 감지합니다. 뉴트리원 공식몰 상품 주소를 연결한 품목은 공식몰 일반 판매가도 함께 확인해 가격조회 창에 남깁니다.", output: null, retry: { max: 1 }, zeroTargetNotProof: true },
  { key: "capture-stories", name: "스토리 스냅샷 수집", cycle: "매일", timeKst: "00:00", lane: "vercel", desc: "행사 수집창(시작 7일 전~마감 1일 후) 캠페인의 인스타 셀러 스토리를 익명 뷰어로 전량 스냅샷 수집합니다. 태그·멘션과 무관하게 다 담고, 우리 캠페인 홍보인지는 나중에 썸네일로 분류합니다. ⚠️ 스토리는 24시간 뒤 사라지므로 거른 회차는 소급이 불가능합니다. 이 줄이 지연으로 뜨면 그날 밤 수집이 통째로 빠졌다는 뜻이니 맥이 꺼져 있었는지부터 확인하세요. 아직 같은 날 안이라면 지금 실행 버튼으로 만회할 수 있습니다.", output: null, retry: { max: 2 } },
  { key: "collect-campaign-posts", name: "캠페인 게시물 수집", cycle: "매일", timeKst: "00:00", lane: "vercel", desc: "캠페인 관련 셀러 게시물 후보를 수집합니다.", output: { label: "캠페인 게시물", zeroRunsToFlag: 2 }, retry: { max: 2 } },
  // refresh-instagram-token 은 주 1회라 회차를 놓치면 다음 월요일까지 7일 내내 「지연」 빨강이 남는다.
  // 그래서 매일 도는 작업(1회)보다 한 번 더(총 2회, 10분·30분 뒤) 기다린다. 교환은 멱등이고(같은 토큰을
  // 다시 교환해 유효기간만 리셋) 실패해도 기존 토큰을 지우지 않는다(src/lib/instagram-token.ts).
  // 실사고: 맥 쪽 네트워크가 잠깐 끊긴 11:00 회차가 graph.facebook.com 연결 시간 초과로 두 번 다 실패했다.
  { key: "refresh-instagram-token", name: "Instagram 토큰 갱신", cycle: "매주 월", timeKst: "11:00", lane: "vercel", desc: "인스타그램 장기 액세스 토큰을 만료 전에 갱신합니다.", output: null, retry: { max: 2 } },
  { key: "collect-instagram", name: "Instagram 셀러 분석", cycle: "매일", timeKst: "12:00", lane: "vercel", desc: "감시 셀러의 인스타그램 프로필·성과 지표를 수집합니다. 매일 돌면서 마지막 갱신에서 7일이 지난 셀러만 골라 수집합니다.", output: { label: "인스타 지표", zeroRunsToFlag: 2 }, retry: { max: 1 } },
  { key: "collect-youtube", name: "YouTube 셀러 분석", cycle: "매일", timeKst: "12:00", lane: "vercel", desc: "감시 셀러의 유튜브 채널 지표를 수집합니다. 매일 돌면서 마지막 갱신에서 7일이 지난 셀러만 골라 수집합니다.", output: { label: "유튜브 지표", zeroRunsToFlag: 2 }, retry: "never" },
  { key: "recampaign-auto-propose", name: "재진행 적기 자동 기안", cycle: "매일", timeKst: "09:00", lane: "vercel", desc: "재진행 시점이 온 (셀러×판매 조건) 조합을 승인 대기 기안으로 올립니다. 매출 D3 문턱을 넘는 조합만 자동 발화하고(화면에는 문턱 미만도 전부 보입니다), 같은 조합은 쿨다운 3개월 안에 다시 올리지 않습니다. 승인하면 셀러에 재접촉 결정이 메모로 남습니다. 셀러에게 나가는 것은 없습니다.", output: null, retry: { max: 1 } },
  { key: "tax-invoice-issue-confirm", name: "발행 계산서 자동 확정", cycle: "매일", timeKst: "10:00", lane: "vercel", desc: "세금계산서 전용 메일함을 읽어, 우리가 발행한 계산서를 정산 건과 대조해 발행일을 자동으로 찍습니다. 첨부(국세청 표준 XML)를 연 건만 대상이고 금액이 완전히 맞을 때만 확정합니다. 어긋나면 찍지 않고 「확인 필요」로 남기므로 그때는 정산 화면에서 직접 완료를 누르면 됩니다. 이미 찍힌 날짜는 덮지 않고, 메일이 없다고 해서 이미 찍힌 것을 지우지도 않습니다.", output: null, retry: { max: 1 } },
  { key: "scan-invoice-replies", name: "송장 회신 도착 감지", cycle: "매일", timeKst: "10:00~20:00 매시", lane: "vercel", desc: "발주요청을 보냈는데 송장 등록이 아직 덜 끝난 주문 캠페인마다, 브랜드사의 송장 회신 메일이 왔는지 메일함을 읽기 전용으로 확인합니다. 찾으면 주문 관리 카드에 「송장 회신 도착 · 주문 N건 · 시각」을 띄웁니다. 메일을 읽음으로 바꾸지 않습니다. 자동 등록을 켠 거래처(현재 뉴트리원)의 회신은 처음 감지될 때 네이버 발송처리까지 자동으로 진행하고, 나머지 거래처는 지금처럼 송장회신 버튼으로 처리합니다. 자동 처리를 멈추려면 서버 환경변수에 INVOICE_AUTO_REGISTER_DISABLED 를 추가하고 앱을 재시작하세요(값은 비어 있어도 됩니다). 꺼진 동안 도착한 회신은 다시 켜도 자동 처리되지 않고 송장회신 버튼으로 처리합니다. 다시 켜려면 그 줄을 통째로 지우세요(false·0 같은 값도 줄이 있으면 꺼진 상태입니다). 빨강이면 메일함에 붙지 못해 도착 표시가 뜨지 않거나, 자동 송장등록에 사람 확인이 필요하다는 뜻입니다(도착 표시는 그대로 남고 작업 기록에서 확인합니다).", output: null, retry: "never" },
  { key: "db-exposure-audit", name: "DB 노출 방어 감사", cycle: "매일", timeKst: "02:00", lane: "vercel", desc: "Supabase Data API 노출 방어 두 겹(anon GRANT 회수 · public 테이블 RLS)이 그대로인지, 그리고 읽기 전용 계정 wag_readonly 가 정해진 조회 범위 밖으로 권한을 얻지 않았는지 점검합니다. 방어가 벗겨져도 앱은 멀쩡히 돌아 사람이 알아챌 계기가 없으므로 기계가 매일 확인합니다. 빨강이면 유출이 났다는 뜻이 아니라 방어가 한 겹으로 줄었거나 그 계정이 범위를 넘었다는 뜻입니다.", output: null, retry: { max: 1 } },
  { key: "agent-auto-execute", name: "정산 수정 자동 실행", cycle: "상시", timeKst: "2분마다", lane: "vercel", desc: "슬랙봇(Muse)이 올린 정산 금액 수정 기안 중 한도 안(한 번 변동 50만 원 이하·하루 10건)인 것만, 슬랙 원문을 직접 가져와 Muse 가 실제로 같은 내용을 요청했는지 확인한 뒤 사람 대신 승인합니다. 같은 캠페인·칸을 최근 7일 안에 자동으로 바꾼 적이 있으면 되돌리기일 수 있어 자동으로 하지 않습니다. 스위치(AGENT_AUTO_EXECUTE)가 off 면 아무것도 하지 않고, shadow 면 실행 없이 판정만 기안 이력에 남깁니다. 조건이 하나라도 어긋나면 기안은 승인 대기로 남아 결재함에서 직접 승인합니다. 할 일이 없던 회차는 이력 줄을 남기지 않습니다.", output: null, retry: "never" },
  { key: "encryption-key-audit", name: "암호화 키 정합 감사", cycle: "매일", timeKst: "02:30", lane: "vercel", desc: "저장된 셀러 주민등록번호가 현재 암호화 키로 열리는지 점검합니다. 키가 데이터와 어긋나면 화면에는 그냥 빈칸으로 보여서(미입력과 구분되지 않습니다) 사람이 알아챌 계기가 없으므로 기계가 매일 셉니다. 개수만 세고 값은 어디에도 남기지 않으며, 읽기만 합니다. 빨강이면 그 셀러의 정산·원천징수 화면에서 주민등록번호가 비어 보이는 상태라는 뜻입니다.", output: null, retry: { max: 1 } },
  { key: "campaign-brief", name: "캠페인 브리핑·회고 알림", cycle: "매일", timeKst: "09:10~21:10 매시", lane: "vercel", desc: "새로 등록된 캠페인마다 같은 상품·셀러의 지난 판매 기록과 유입 측정 주소 유무를 슬랙으로 한 번 보냅니다. 판매가 끝나고 결과가 기록되면(자사몰은 주문 마감 처리나 정산 단계, 브랜드몰은 매출이나 입금) 결과를 슬랙으로 한 번 보내고 캠페인 메모에도 남깁니다. 조합 캠페인은 한 통으로 합칩니다. 셀러에게는 아무것도 보내지 않습니다. 빨강이면 보낼 알림이 있었는데 한 통도 못 보냈거나, 보냈다는 표시를 저장하지 못한 것입니다. 다음 회차가 다시 시도합니다.", output: null, retry: "never" },
  { key: "calendar-inbound-scan", name: "캘린더 일정 수집", cycle: "상시", timeKst: "30분마다", lane: "vercel", desc: "구글 캘린더(기본·회계)의 종일 일정 중 CRM 이 만들지 않은 것을 30분마다 읽어, 제목에서 셀러·판매 조건·회차·입금/지급을 알아낸 일정만 결재함에 기안으로 올립니다. 제목은 먼저 정해진 규칙으로 읽고, 규칙으로 못 읽은 것은 이 맥의 로컬 모델로 다시 읽습니다. 로컬 모델도 못 읽은 것만 모아, 한 번 돌 때마다 Gemini 에 최대 한 번 보냅니다. 승인하기 전에는 CRM 의 값을 바꾸지 않고 캘린더에도 쓰지 않습니다(이미 CRM 과 같은 일정은 연결만 기록합니다). 시간이 정해진 일정·반복 일정은 보지 않고, 해석하지 못한 일정은 기안 없이 건너뜁니다. 빨강이면 캘린더 연결이 끊겼거나 일정을 읽지 못했다는 뜻이라 그동안 새 기안이 올라오지 않습니다.", output: null, retry: { max: 1 } },
];

// 수동 실행 허용 목록 — 레이더의 모든 행에 실행 버튼이 붙으므로, 표시 목록에서 파생시켜
// "버튼은 있는데 API가 거부"하는 상태를 구조적으로 없앤다. 스케줄이 일시중단된 잡
// (collect-reviews)은 KNOWN_JOBS에 없어 여기서도 자동으로 빠진다 — 그런 잡의 수동 발화는
// 워크플로 dispatch(endpoints 명시)로만 한다.
export const KNOWN_JOB_KEYS: ReadonlySet<string> = new Set(KNOWN_JOBS.map((job) => job.key));

/**
 * 재시도 대기 간격(초) — n 번째 재시도 전에 `RETRY_DELAYS_SEC[n - 1]` 만큼 기다린다(1회차 10분, 2회차 30분).
 * 정책 `max` 는 2 를 넘지 않으므로 이 표 길이가 곧 앱 쪽 상한이다(스크립트도 따로 2회에서 멈춘다).
 */
export const RETRY_DELAYS_SEC = [600, 1800] as const;

const RETRY_BY_JOB: ReadonlyMap<string, KnownJob["retry"]> = new Map(KNOWN_JOBS.map((job) => [job.key, job.retry]));

/**
 * 이번 실패 뒤 다시 부를지와 그 대기 초 — 다시 부르지 않으면 null.
 * `attempt` 는 이번 실행의 회차(첫 실행 = 1)다. 정수가 아니거나 1 미만이면 1 로 본다(헤더가 이상해도
 * 첫 실행처럼 다루는 편이 안전하다 — 회차를 크게 잘못 읽으면 재시도가 사라질 뿐 늘지 않는다).
 * 목록에 없는 작업·`"never"`·일시 장애가 아닌 종류·남은 회차 없음은 모두 null.
 */
export function retryDelaySecFor(jobKey: string, attempt: number, errorKind: CronErrorKind): number | null {
  const policy = RETRY_BY_JOB.get(jobKey);
  if (policy == null || policy === "never") return null;
  if (!isTransientErrorKind(errorKind)) return null;
  const n = Number.isInteger(attempt) && attempt >= 1 ? attempt : 1;
  if (n > policy.max) return null;
  return RETRY_DELAYS_SEC[n - 1] ?? null;
}
