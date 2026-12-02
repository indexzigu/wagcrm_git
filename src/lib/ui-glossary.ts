/**
 * **화면 문구 용어집** — 오너가 매일 읽는 운영 화면의 낱말 정본.
 *
 * 규칙 정본은 `docs/agents/product-ux.md` P2 「화면 문구 기준」이고, 이 파일은 그 규칙이 쓰는
 * 낱말 목록이다. 기계 검사 `src/__tests__/ui-copy-terms.contract.test.ts` 가 이 파일을 읽는다 —
 * 낱말을 테스트에 다시 적지 말 것(두 곳이 어긋나면 검사가 엉뚱한 것을 잡는다).
 *
 * ## 새 화면 문구를 쓰기 전에
 * 1. 대상·상태 이름은 아래 `UI_LABEL_TABLES` 의 기존 라벨 표에서 가져온다.
 * 2. 표에 없는 새 상태 낱말이면 **붙여 쓴 한 낱말**로 짓는다(「승인대기」). 띄어 쓴 형태가
 *    다른 화면에 이미 있으면 `STATUS_WORD_SPACING` 에 한 줄 더한다.
 * 3. 설명문에 `DEV_WORDS` 의 낱말이 들어가면 오너의 업무 말로 바꾼다.
 * 4. 돈 이름은 `MONEY_TERMS` 의 label 만 쓴다(옛 이름은 `MONEY_TERM_ALIASES` 가 기계로 막는다).
 * 5. 대상 이름은 `ENTITY_TERMS` 의 label 만 쓴다(옛 이름은 `ENTITY_TERM_ALIASES` 가 기계로 막는다).
 */

import { WITHHOLDING_RATE } from "./seller-tax-utils";

/**
 * 상태 낱말의 띄어 쓴 형태 → 붙여 쓴 정본.
 *
 * 근거: 상태 낱말 기준(오너 확정 2026-10-08) ① 「상태는 붙여 쓴 한 낱말」. 그날 결재함·봇 활동 표가
 * 이 표기로 정리됐고(#161), 모바일·정산 화면에는 띄어 쓴 형태가 남아 있었다(2026-10-15 실측 19곳).
 *
 * ⚠️ 검사는 문자열 **전체가** 이 낱말과 같을 때만 잡는다 — 「진행 중인 캠페인이 없습니다」 같은
 * 문장 속 띄어쓰기는 맞춤법대로 띄우는 것이 맞으므로 대상이 아니다.
 */
export const STATUS_WORD_SPACING: Readonly<Record<string, string>> = {
  "승인 대기": "승인대기",
  "확정 대기": "확정대기",
  "확인 대기": "확인대기",
  "정산 대기": "정산대기",
  "세팅 대기": "세팅대기",
  "입금 대기": "입금대기",
  "지급 대기": "지급대기",
  "발송 대기": "발송대기",
  "제안 중": "제안중",
  "협의 중": "협의중",
  "진행 중": "진행중",
  "처리 중": "처리중",
  "실행 중": "실행중",
  "반영 중": "반영중",
  "재시도 중": "재시도중",
  "판매 중": "판매중",
  "정산 중": "정산중",
  "정산 진행": "정산중",
  "판매 예정": "판매예정",
  "판매 마감": "판매마감",
  "판매 종료": "판매종료",
  "정산 완료": "정산완료",
  "반영 완료": "반영완료",
  "전환 완료": "전환완료",
  "실행 완료": "실행완료",
  "발송 완료": "발송완료",
  "지급 완료": "지급완료",
  "입금 완료": "입금완료",
  "입금 확정": "입금확정",
  "거래 중": "거래중",
  "거래 보류": "거래보류",
  "거래 중단": "거래중단",
  "사용 불가": "사용불가",
  "판정 불가": "판정불가",
  "대조 불가": "대조불가",
  "조회 불가": "조회불가",
  "부분 충족": "부분충족",
  "생성 실패": "생성실패",
  "수집 실패": "수집실패",
  "연동 실패": "연동실패",
  "샘플 테스트": "샘플테스트",
  "조치 대기": "조치대기",
  "재확인 중": "재확인중",
  "광고 표기 미흡": "광고표기미흡",
  "광고 표기 미점검": "광고표기미점검",
};

/**
 * 화면에 내지 않는 개발 용어. 오너는 이 낱말을 업무 말로 읽지 못한다(되묻게 된다).
 * 값 = 대신 쓸 말(빈 문자열 = 그 낱말을 빼고 문장을 다시 쓴다).
 *
 * 영문은 낱말 경계로, 한글은 부분 일치로 잡는다.
 */
export const DEV_WORDS: Readonly<Record<string, string>> = {
  null: "—",
  undefined: "—",
  NaN: "—",
  payload: "내용",
  enum: "",
  boolean: "",
  true: "예",
  false: "아니오",
  "[object Object]": "",
  레코드: "항목",
  엔티티: "항목",
  스키마: "",
  페이로드: "내용",
  파라미터: "",
  쿼리: "조회",
};

/**
 * 대문자로만 된 낱말 중 **화면에 그대로 보여도 되는 것**(약어·단위·외부 상표).
 * 그 밖의 대문자 낱말(`PENDING`·`SAMPLE_TESTING`)은 코드값이 새어 나온 것으로 본다.
 * 늘릴 때는 「오너가 화면에서 그 글자 그대로 읽는 낱말인가」로 판정한다.
 */
export const ALLOWED_UPPERCASE_WORDS: ReadonlySet<string> = new Set([
  "NAVER", "KAKAO", "SMS", "SNS", "URL", "PDF", "CSV", "XLSX", "HTML", "VAT", "OK", "CS", "ID",
  "API", "QR", "AI", "PC", "GMV", "ROAS", "CPC", "CTR", "KST", "UTC", "YGRD", "WAG",
]);

/**
 * 코드값이 담기는 필드 이름. 이 필드를 라벨 표 없이 화면에 바로 그리면 영문 코드가 보인다
 * (실사고: 결재함 카드에 도구 이름 `create_partner` 가 그대로 뜸, 2026-09-23).
 * `reason`·`kind` 처럼 이미 한국어 문장이 담기는 필드는 넣지 않는다(오탐).
 */
export const RAW_CODE_FIELDS: ReadonlySet<string> = new Set([
  "status", "type", "state", "channel", "provider", "stage", "action",
]);

/**
 * 재사용할 라벨 표(코드값 → 화면 낱말). 새 화면에서 같은 값을 그릴 때 새 표를 만들지 말고
 * 여기서 찾는다. 표에 없는 영문 코드가 보이면 그 표에 낱말을 등록한다(P2 「화면 문구 기준」 ③).
 * 화면에서 표를 조회할 때는 `표[x] ?? x` 대신 `displayLabel(표, x)`(src/lib/display-label.ts)를 쓴다 —
 * 표에 없는 영문 코드는 「—」, 한글 저장값은 그대로 보인다. 「모를 때」 낱말은 둘뿐이다 — 값 칸 「—」,
 * 이름·상태 칸 「알 수 없음」(`src/lib/display-label.ts` 의 `NO_LABEL`·`UNKNOWN_NAME`).
 */
export const UI_LABEL_TABLES = {
  "캠페인 상태": "campaignStatusLabels (src/lib/crm-types.ts)",
  "판매 조건 상태": "dealStatusLabels (src/lib/crm-types.ts)",
  "업무 상태": "taskStatusLabels (src/lib/crm-types.ts)",
  "판매 채널": "salesChannelLabels (src/lib/crm-types.ts)",
  "거래처 유형": "partnerTypeLabels (src/lib/crm-types.ts)",
  "거래처 상태": "partnerStatusLabel (src/lib/crm-types.ts)",
  "API 기록 출처": "apiProviderLabels (src/lib/crm-types.ts)",
  "대상 종류(거래처·셀러·판매 조건·캠페인)": "ENTITY_TYPE_LABELS (src/components/crm/approvals/entity-type-labels.ts)",
  "필드 이름": "FIELD_LABELS (src/lib/field-labels.ts)",
  "결재함 작업 이름": "ACTION_LABELS (src/lib/agent/action-labels.ts)",
  "주문 작업 기록": "ORDER_ACTION_LABELS (src/lib/order-converter/action-log.ts)",
  "사이드바 메뉴": "src/components/crm/crm-sidebar.tsx",
  "돈 이름": "MONEY_TERMS (src/lib/ui-glossary.ts)",
  // 셀러가 받는 문서라 오너 화면의 돈 이름(MONEY_TERMS)과 다른 낱말을 쓴다(오너 확정 2026-10-21).
  "셀러 정산서": "SELLER_STATEMENT_LABELS (src/lib/settlement-statement.ts)",
  "대상 이름": "ENTITY_TERMS (src/lib/ui-glossary.ts)",
  "자동화 작업 원인": "incidentCauseLabel (src/lib/cron-incident-report.ts)",
  "자동화 작업 사고 상태": "INCIDENT_STATUS_LABELS (src/lib/automation-incidents.ts)",
} as const;

/**
 * **돈 낱말 정본** (오너 확정 2026-10-16, 설계 §12). 오너 화면의 돈 이름은 여기 label 만 쓴다.
 * 셀러 포털(`/<slug>`·`/p/[token]`)은 셀러 본인의 「매출」을 보는 표면이라 이 표의 대상이 아니다.
 * `column` = 그 돈이 저장되는 곳(또는 계산식).
 */
export const MONEY_TERMS = {
  grossMerchandise: {
    label: "총거래액",
    definition: "셀러가 판 물건값 전체(판매 조건별 판매가 × 주문수량의 합, 직접 수정 가능). 배송비·별도 할인 차감은 반영하지 않는다",
    column: "SalesCampaign.actualSales",
  },
  commissionRevenue: { label: "수수료매출", definition: "총거래액 × 총수수료율(수동 덮어쓰기 가능)", column: "SalesCampaign.settlementSales" },
  sellerPayout: { label: "셀러지급액", definition: "셀러에게 지급하는 몫", column: "SalesCampaign.sellerExpense" },
  grossProfit: { label: "매출총이익", definition: "수수료매출 − 셀러지급액(세금·비용 차감 전)", column: "settlementSales − sellerExpense" },
  operatingProfit: {
    label: "영업이익",
    definition: "매출총이익 − 공제세액 − 운영비 − 기타비용(산식 불변, 별도 작업 참조)",
    column: "SalesCampaign.operatingProfit",
  },
  // 공제세액 묶음의 두 하위 줄(설계 2026-10-16 정산 세금 분리 §4 표기 원칙 ③). 「공제세액」 자체는 상위 이름으로 유지.
  vat: {
    label: "부가세",
    definition: "수수료매출에 들어 있는 부가가치세. 예수금이라 손익 항목이 아니다",
    column: "SalesCampaign.taxExpense",
  },
  withholdingTax: {
    label: "원천세",
    definition: `개인 셀러 지급액의 ${WITHHOLDING_RATE.label}. 셀러 몫에서 떼어 대신 납부한다`,
    column: `셀러지급액 × ${WITHHOLDING_RATE.label} (개인 셀러만)`,
  },
  netIncomeEstimate: { label: "당기순이익(추정)", definition: "영업이익 − 추정 소득세", column: "pnl-report preTax − estimatedIncomeTax" },
  todaySales: {
    label: "오늘 판매금액",
    definition: "오늘 유효 주문의 실결제 + 플랫폼 부담 할인(취소·반품 제외). 총거래액과 다른 돈",
    column: "orders",
  },
  orderSales: {
    label: "판매금액",
    definition: "주문 건별 실결제 + 플랫폼 부담 할인 합(취소·반품 제외). 총거래액과 다른 돈. 오늘 것은 「오늘 판매금액」",
    column: "orders",
  },
  endDate: { label: "판매종료일", definition: "표 열 머리글에서는 「종료일」", column: "SalesCampaign.endDate" },
} as const satisfies Readonly<Record<string, { label: string; definition: string; column: string }>>;

/** 요율 이름. 모수는 모두 총거래액이다. */
export const MONEY_TERM_RATES = { total: "총수수료율", seller: "셀러수수료율", net: "순수수료율" } as const;

/**
 * 옛 라벨 → 정본 키. 검사(`ui-copy-terms`)가 **문자열 전체가** 이 키와 같을 때만 잡는다(문장 속 「매출」은 대상이 아니다).
 * 「공제세액」은 세금 묶음의 상위 이름으로 유지(오너 확정 2026-10-17)라 여기 없다.
 */
export const MONEY_TERM_ALIASES: Readonly<Record<string, keyof typeof MONEY_TERMS | "rate.net" | "rate.seller">> = {
  "매출": "grossMerchandise", "이번 달 매출": "grossMerchandise", "총 매출액": "grossMerchandise", "총 상품매출": "grossMerchandise", "실매출": "grossMerchandise", "총 거래액": "grossMerchandise",
  "영업수익": "commissionRevenue", "영업 수익": "commissionRevenue", "수수료 매출": "commissionRevenue", "확정 매출": "commissionRevenue",
  "판매대행비": "sellerPayout", "판매 대행비": "sellerPayout", "판매대행비 (셀러 정산금)": "sellerPayout", "셀러 정산금": "sellerPayout", "셀러 지급액": "sellerPayout",
  "예상 순마진": "grossProfit", "순마진": "grossProfit", "총 마진": "grossProfit", "총마진": "grossProfit", "마진율": "rate.net",
  "순수익": "operatingProfit", "총매출": "grossMerchandise", "매출액": "grossMerchandise",
  "영업이익 (자사 순수익)": "operatingProfit", "세전 영업순이익": "operatingProfit", "영업이익율": "operatingProfit",
  "세후 예상 영업이익": "netIncomeEstimate",
  "오늘 매출": "todaySales", "마감일": "endDate",
  "영업이익율 (%)": "rate.net", "협의수수료": "rate.seller",
};

/**
 * **대상 이름 정본** (오너 확정 2026-10-18). 오너 화면에서 대상(엔티티)을 부르는 이름은 여기 label 만 쓴다.
 * 코드 식별자·라우트(`Deal`·`/deals`)·DB·API 키·주석은 대상이 아니다 — 화면 글자만이다.
 * `model` = 그 대상의 Prisma 모델.
 *
 * 축약 예외(이 표에 넣지 않는다): 정산 목록 배지의 「공급」은 「공급사」의 폭 축약이다(오너 확정
 * 2026-10-22, 정본 `resolveSlotBadgeText` — tax-filing-board.ts). 전체 이름은 같은 배지의 화면리더·호버
 * 이름이 「공급사」로 진다. 이 표나 옛 이름 표에 「공급」을 넣으면 부분 일치로 「공급가」까지 잡힌다.
 */
export const ENTITY_TERMS = {
  deal: {
    label: "판매 조건",
    definition: "공동구매로 팔 상품 하나와 그 조건(공급가·판매가·할인·수수료율·옵션·소싱 상태). 메뉴 「판매 조건 관리」",
    model: "Deal",
  },
  automationJob: {
    label: "자동화 작업",
    definition:
      "정해진 시각에 저절로 도는 수집·동기화 작업(네이버 발주 동기화 등). 설정 → 외부 연동 진단 「자동화 작업 상태」, 홈 「자동화 작업 조치대기」",
    model: "SystemTaskStatus · CronIncident",
  },
} as const satisfies Readonly<Record<string, { label: string; definition: string; model: string }>>;

/**
 * 옛 대상 이름 → 정본 키. 돈 이름(`MONEY_TERM_ALIASES`)과 달리 **문장 속 낱말도** 잡는다 —
 * 「딜을 삭제하시겠습니까?」처럼 조사가 붙은 형태가 대부분이라 전체 일치로는 못 막는다.
 * 같은 글자로 시작하는 다른 낱말(「딜러」 등)은 `ENTITY_TERM_FALSE_FRIENDS` 가 뺀다.
 */
export const ENTITY_TERM_ALIASES: Readonly<Record<string, keyof typeof ENTITY_TERMS>> = {
  "딜": "deal",
  // 크론 자가 복구 2단계 설계 검토(2026-10-18 ss-ux): 대상 이름은 「자동화 작업」 하나.
  "자동 작업": "automationJob",
  "자동작업": "automationJob",
};

/** 옛 대상 이름으로 **시작하지만 다른 낱말**인 것 — 검사에서 뺀다. 늘릴 때는 실제 화면 낱말인지 확인한다. */
export const ENTITY_TERM_FALSE_FRIENDS: readonly string[] = ["딜러", "딜레이", "딜레마", "딜리버리"];

/** 문구에 옛 대상 이름이 들어 있으면 그 옛 이름을, 없으면 null. 검사(`ui-copy-terms`)가 쓴다. */
export function findOldEntityTerm(text: string): string | null {
  for (const alias of Object.keys(ENTITY_TERM_ALIASES)) {
    for (let i = text.indexOf(alias); i !== -1; i = text.indexOf(alias, i + alias.length)) {
      if (!ENTITY_TERM_FALSE_FRIENDS.some((w) => text.startsWith(w, i))) return alias;
    }
  }
  return null;
}
