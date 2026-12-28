import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import { z } from "zod";
import { formatOptionDealName } from "@/lib/deal-display";

export const AGENT_JOB_LEASE_MS = 120_000;
export const AGENT_JOB_HEARTBEAT_MS = 30_000;
export const AGENT_JOB_MAX_ATTEMPTS = 3;
export const AGENT_JOB_MAX_RUNTIME_MS = 300_000;
export const AGENT_JOB_IDEMPOTENCY_BUCKET_MS = 10 * 60_000;
export const MAX_RESULT_SUMMARY_CHARS = 2_000;
export const MAX_EVIDENCE_REFS = 10;
export const MAX_AGENT_JOB_JSON_BYTES = 16 * 1024;

export const AgentJobStatusSchema = z.enum([
  "QUEUED",
  "CLAIMED",
  "RUNNING",
  "SUCCEEDED",
  "NEEDS_APPROVAL",
  "NEEDS_EXTERNAL_EXECUTOR",
  "FAILED_RETRYABLE",
  "FAILED_FINAL",
  "RESOURCE_DEFERRED",
  "FAILED_SECURITY",
]);

export type AgentJobStatus = z.infer<typeof AgentJobStatusSchema>;

export const AgentJobTaskTypeSchema = z.enum([
  "deterministic",
  "long_context",
  "bulk",
  "routine",
  "research",
]);

// ⚠️ 순서가 계약이다 — 파이썬 쪽 검증기가 이 목록을 **글자 순서 그대로** 자기 목록과
// 대조한다(hermes `test_payload_mirror_matches_contract_literals`). 새 operation 은
// 끝에 붙인다.
export const AgentJobOperationSchema = z.enum([
  "search_deals",
  "get_pipeline_status",
  "get_order_snapshot",
  "get_campaign_financials",
  "create_action_proposal",
  "search_partners",
  "get_action_proposal",
  "get_settlement_report",
  "get_store_status",
  "list_work_record_rooms",
  "get_work_records",
  "get_tax_invoice_status",
  "get_order_campaign_mappings",
  "get_store_product_options",
  "apply_product_mappings",
  "get_campaign_items",
  "get_settlement_reconciliation",
  "search_sellers",
  "get_campaign_brief",
]);

export const AgentJobRouteSchema = z.enum([
  "python",
  "gemini",
  "gpt_luna",
  "director",
  "local_shadow",
  "local",
]);

export type AgentJobRoute = z.infer<typeof AgentJobRouteSchema>;

const scalarInputValueSchema = z.union([z.string(), z.number().finite(), z.boolean(), z.null()]);
const scalarObjectSchema = z.record(z.string(), scalarInputValueSchema);

/**
 * 기안 입력 한 칸에 들어갈 수 있는 값: 스칼라 하나, 스칼라만 담은 객체 하나, 또는 그
 * 둘로 이루어진 배열 — **깊이 2에서 끊는다**.
 *
 * ⚠️ 더 깊게 열지 말 것. 이 한 단은 거래처의 담당자 목록·딜의 옵션 행처럼 **표가
 * 실제로 들어오는 자리** 하나를 받으려고 연 것이고, 그보다 깊은 입력은 필요한 적이
 * 없다. 무제한 중첩을 허용하면 남는 방어선이 16KB 상한(`MAX_AGENT_JOB_JSON_BYTES`)
 * 하나뿐이고 모양 검사는 사라진다 — 2026-09-09 에 파이썬 쪽 검증기를 `dict|list`
 * 통과로 바꾼 우회가 실제로 들어왔다가 되돌아갔다.
 *
 * 🔎 이 봉투가 넓어져도 **어떤 operation 이 받는 모양도 넓어지지 않는다** — 아래
 * `operationInputSchemas` 의 각 스키마가 `.strict()` 로 칸마다 모양을 강제하므로,
 * 예컨대 `search_deals.query` 에 객체를 넣으면 여전히 `z.string()` 에서 걸린다.
 */
const jobInputValueSchema = z.union([
  scalarInputValueSchema,
  scalarObjectSchema,
  z.array(z.union([scalarInputValueSchema, scalarObjectSchema])),
]);
const jobInputSchema = z.record(z.string(), jobInputValueSchema);
/** 불투명 엔티티 id 한 칸. 도구·실행기가 같은 상한을 쓰도록 계약이 정본을 내보낸다. */
export const opaqueIdSchema = z.string().trim().min(1).max(128);
const isoDateSchema = z.iso.datetime({ offset: true });

const searchDealsInputSchema = z
  .object({
    query: z.string().trim().min(1).max(160).optional(),
    status: z.string().trim().min(1).max(64).optional(),
    partnerId: opaqueIdSchema.optional(),
  })
  .strict();

const pipelineStatusInputSchema = z.object({}).strict();

const orderSnapshotInputSchema = z
  .object({
    campaignId: opaqueIdSchema.optional(),
    startAt: isoDateSchema.optional(),
    endAt: isoDateSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.startAt && value.endAt && value.startAt > value.endAt) {
      context.addIssue({ code: "custom", message: "startAt must not be later than endAt" });
    }
  });

const campaignFinancialsInputSchema = z
  .object({
    campaignId: opaqueIdSchema,
  })
  .strict();

export const MAX_PARTNER_CONTACTS = 20;
export const MAX_OPTION_DEALS = 50;

/**
 * 거래처 종류. **정본은 `src/lib/validations/partner.ts` 의 `PARTNER_TYPES` 다** —
 * 값을 여기서 새로 고르지 말고 그쪽을 보고 맞춘다. 딜 상태(`newStatus`)를 이 파일에
 * 그대로 적어 둔 것과 같은 이유로 글자를 펼쳐 둔다: 파이썬 쪽 검증기가 이 파일의
 * **글자**를 읽어 자기 목록과 대조한다(hermes `test_payload_mirror_matches_contract_literals`).
 */
export const AgentJobPartnerTypeSchema = z.enum(["BRAND", "VENDOR", "AGENCY", "AGENT", "SELLER"]);

/**
 * 거래처를 이름으로 찾아 **id 를 돌려주는** 조회. `create_deal` 이 이미 등록된 거래처에
 * 붙으려면 그 id 가 필요한데, `search_deals` 는 딜 id 만 돌려주고 딜이 없는 거래처는
 * 결과에 아예 나오지 않아 라우터가 이 값을 채울 방법이 없었다(2026-09-10).
 *
 * ⛔ 이름으로 딜을 거는 길을 대신 열지 말 것 — 동명이인 거래처를 실행기가 임의로 고르게
 * 된다. 사람이 목록에서 고르고 라우터는 고른 id 를 그대로 넘기는 것이 이 조회의 목적이다.
 */
const searchPartnersInputSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    type: AgentJobPartnerTypeSchema.optional(),
  })
  .strict();

/**
 * 셀러를 이름·별칭·SNS 계정명으로 찾아 **id 와 지금 소속 거래처를 돌려주는** 조회(2026-12-09).
 * 셀러 정보 등록 요청에서 봇이 셀러 기록을 찾지 못해, 사업자 거래처를 새로 만들고도 셀러에
 * 연결하지 못했다. 이 조회가 준 id·`agencyId` 로 `update_record`(SELLER, `agencyId`) 기안을 올린다.
 *
 * ⛔ 이름 하나로 연결을 대신하지 말 것 — 동명 셀러를 실행기가 고르게 된다(`search_partners` 와 같은 이유).
 * 결과에 실명·연락처·계좌·주민번호·포털 칸을 싣지 않는다(실행기 `select` 가 고정한다).
 */
const searchSellersInputSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
  })
  .strict();

/** 거래처 담당자 한 명. 정본 화면(`POST /api/partners/[id]/contacts`)이 만드는 것과 같은 칸이다. */
export const partnerContactInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    role: z.string().trim().min(1).max(120).optional(),
    email: z.string().trim().min(1).max(200).optional(),
    phoneNumber: z.string().trim().min(1).max(40).optional(),
  })
  .strict();

/**
 * 새로 만들 거래처의 최소 정보.
 *
 * ⚠️ 담당자(`contacts`)가 여기 없는 것은 빠뜨린 게 아니다 — `create_deal` 이 이 객체를
 * 품는데, 담당자까지 품으면 `input.partner.contacts[].name` 이 깊이 3이 되어 위
 * `jobInputValueSchema` 의 깊이 2 상한을 넘는다. 담당자는 `create_partner` 로 등록한다.
 */
export const newPartnerInputSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    type: AgentJobPartnerTypeSchema,
    // 정본과 같은 자리수 검사(`src/lib/validations/partner.ts`): 사업자등록번호는 숫자 10자리다.
    businessNumber: z.string().trim().regex(/^\d{10}$/).optional(),
    ceoName: z.string().trim().min(1).max(120).optional(),
    representativeEmail: z.string().trim().min(1).max(200).optional(),
    address: z.string().trim().min(1).max(300).optional(),
    // 업태·종목 — 결재함에서 승인할 때 계산서로 채우는 칸(`lib/agent/partner-enrichment.ts`)이라
    // 저장 경로(`createPartnerRow`)가 받을 수 있어야 한다. 봇이 직접 채워도 된다.
    businessType: z.string().trim().min(1).max(100).optional(),
    businessItem: z.string().trim().min(1).max(100).optional(),
    notes: z.string().trim().min(1).max(2_000).optional(),
  })
  .strict();

/**
 * 단가표의 머리 — 상품 하나. 옵션 줄들의 부모가 된다.
 *
 * ⚠️ `dealType` 과 `parentDealId` 는 여기 없다. 받는 값이 아니라 실행기가 정하는 값이고
 * (부모는 언제나 `MAIN`), 라우터가 고를 수 있게 두면 틀린 값을 고르는 길만 생긴다.
 */
export const mainDealInputSchema = z
  .object({
    dealName: z.string().trim().min(1).max(200),
    brandName: z.string().trim().min(1).max(200).optional(),
    costPrice: z.number().finite().min(0).optional(),
    sellingPrice: z.number().finite().min(0).optional(),
    supplyPrice: z.number().finite().min(0).optional(),
    listPrice: z.number().finite().min(0).optional(),
    shippingFee: z.number().finite().min(0).optional(),
    unit: z.string().trim().min(1).max(60).optional(),
    unitQuantity: z.number().int().min(1).optional(),
    sourcingMemo: z.string().trim().min(1).max(2_000).optional(),
  })
  .strict();

/**
 * 단가표의 옵션 한 줄. 부모 딜과 함께 만들어지며 `parentDealId` 로 묶인다.
 *
 * ⚠️ `optionSortOrder` 도 받지 않는다 — 배열에 적힌 **순서가 곧 그 값**이다. 라우터가
 * 순서를 따로 세게 하면 배열 순서와 어긋난 번호를 보낼 수 있고, 어느 쪽이 맞는지
 * 실행기가 알 방법이 없다.
 */
export const optionDealInputSchema = z
  .object({
    dealName: z.string().trim().min(1).max(200),
    supplyPrice: z.number().finite().min(0).optional(),
    sellingPrice: z.number().finite().min(0).optional(),
    listPrice: z.number().finite().min(0).optional(),
    unit: z.string().trim().min(1).max(60).optional(),
    unitQuantity: z.number().int().min(1).optional(),
    sourcingMemo: z.string().trim().min(1).max(2_000).optional(),
  })
  .strict();

/**
 * 「정산 금액 수정」이 고칠 수 있는 캠페인 금액 칸 — 사람이 재무 카드에서 직접 고치는 8칸뿐이다.
 * 영업이익(`operatingProfit`) 같은 **파생 칸은 넣지 않는다** — 실행기가 정본 PATCH 와 같은
 * 함수로 다시 계산해 쓰므로, 받으면 그 계산을 덮어쓰는 길이 된다.
 *
 * ⚠️ 글자를 펼쳐 둔 이유는 위 `AgentJobPartnerTypeSchema` 와 같다(파이썬 미러가 이 파일의
 * 글자를 읽는다). 화면 이름 표(`src/lib/settlement-amount-fields.ts`)와의 짝은 테스트가 고정한다.
 */
export const AgentJobSettlementAmountFieldSchema = z.enum([
  "actualSales",
  "settlementSales",
  "sellerExpense",
  "taxExpense",
  "operatingExpense",
  "miscExpense",
  "settlementSupplyCost",
  "settlementGoodsCost",
]);

/** 금액 칸 하나의 상한(원). 브리지 쪽 JSON Schema 의 `maximum` 과 같은 값이다. */
export const MAX_SETTLEMENT_AMOUNT_KRW = 999_999_999_999;
/**
 * 음수가 허용되는 두 칸(공동 운영 비용·기타 조정 비용)의 절댓값 상한 — 정본 PATCH
 * (`updateCampaignSchema` 의 `operatingExpense`·`miscExpense`)와 같은 값이다. 모든 칸의
 * 하한(음수 쪽)도 이 값이고, 그 안에서 음수를 받는 칸은 아래 부호 검사가 둘로 좁힌다.
 */
export const SIGNED_SETTLEMENT_AMOUNT_LIMIT_KRW = 999_999_999;

/** 음수를 받을 수 있는 칸. 나머지는 정본 PATCH 가 `nonnegative()` 로 받는 칸이다. */
export const SIGNED_SETTLEMENT_AMOUNT_FIELDS: ReadonlySet<string> = new Set([
  "operatingExpense",
  "miscExpense",
]);

const settlementAmountKrwSchema = z
  .number()
  .int()
  .min(-SIGNED_SETTLEMENT_AMOUNT_LIMIT_KRW)
  .max(MAX_SETTLEMENT_AMOUNT_KRW);

/**
 * 정산 금액 수정의 칸 모양(액션 이름 제외). `expectedCurrentKrw` 는 **기안자가 본 현재 값**이고
 * 실행기는 실제 값이 이것과 같을 때만 고친다(낙관적 동시성). ⚠️ `null` 과 `0` 은 다른 값이다 —
 * 물품대금의 0 은 「다른 캠페인 계산서에 합산됨」 표시이고 null 은 미입력이다.
 */
const updateSettlementAmountInputSchema = z
  .object({
    campaignId: opaqueIdSchema,
    field: AgentJobSettlementAmountFieldSchema,
    expectedCurrentKrw: settlementAmountKrwSchema.nullable(),
    newAmountKrw: settlementAmountKrwSchema,
    memo: z.string().trim().min(1).max(500).optional(),
  });

/** 칸마다 다른 부호 규칙. 계약(기안 시점)과 실행기(승인 시점)가 같은 함수로 거른다. */
function refineSettlementAmountSign(
  value: { field: string; newAmountKrw: number },
  context: z.RefinementCtx,
): void {
  const signed = SIGNED_SETTLEMENT_AMOUNT_FIELDS.has(value.field);
  if (!signed && value.newAmountKrw < 0) {
    context.addIssue({
      code: "custom",
      path: ["newAmountKrw"],
      message: `${value.field} 는 음수가 될 수 없다. 음수는 operatingExpense·miscExpense 만 받는다.`,
    });
  }
  if (signed && Math.abs(value.newAmountKrw) > SIGNED_SETTLEMENT_AMOUNT_LIMIT_KRW) {
    context.addIssue({
      code: "custom",
      path: ["newAmountKrw"],
      message: `${value.field} 는 ±${SIGNED_SETTLEMENT_AMOUNT_LIMIT_KRW.toLocaleString("en-US")} 범위 안이어야 한다.`,
    });
  }
}

/** 실행기(`write-actions/update-settlement-amount.ts`)의 argsSchema — 아래 계약 변형에서 `action` 만 뺀 것. */
export const updateSettlementAmountArgsSchema = updateSettlementAmountInputSchema
  .strict()
  .superRefine(refineSettlementAmountSign);

/**
 * 「기록 수정」(`update_record`)이 고칠 수 있는 엔티티 — 화면 수정(PATCH) 라우트가 있는 넷이다.
 * ⚠️ 글자를 펼쳐 둔 이유는 위 `AgentJobPartnerTypeSchema` 와 같다(파이썬 미러가 이 파일의 글자를 읽는다).
 * 화면 이름 표(`src/lib/record-update-labels.ts`)와의 짝은 테스트가 고정한다.
 */
export const AgentJobRecordEntityTypeSchema = z.enum(["CAMPAIGN", "DEAL", "PARTNER", "SELLER"]);

/** 기안 하나가 한 번에 바꿀 수 있는 칸 수의 상한. */
export const MAX_RECORD_UPDATE_FIELDS = 20;

/**
 * 칸 이름 — 화면 PATCH 스키마의 키 모양(영문 camelCase)만 받는다. **어떤 칸인지는 여기서 정하지
 * 않는다** — 실행기가 그 엔티티의 PATCH 스키마로 거른다(`src/lib/agent/record-update-entities.ts`).
 * 계약에 칸 목록을 두면 화면에서 고칠 수 있는 칸과 기안할 수 있는 칸이 갈린다.
 */
const recordFieldNameSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,63}$/);

/**
 * 칸 값 — 스칼라 하나. 표·객체(캠페인 품목·부가 항목, 딜 마진 정책)는 작업 입력 봉투의 깊이 2
 * 상한(`jobInputValueSchema`)에 들어가지 않으므로 이 동작으로는 고치지 않는다.
 * 날짜는 PATCH 와 같은 `YYYY-MM-DD` 글자로 보낸다.
 */
const recordFieldValueSchema = z.union([z.string().max(2_000), z.number().finite(), z.boolean(), z.null()]);

/**
 * 기록 수정의 칸 모양(액션 이름 제외). `expected` 는 **기안자가 본 현재 값**(칸마다, 비어 있으면 null)이고
 * 실행기는 실제 값이 이것과 같을 때만 고친다(낙관적 동시성 — `update_settlement_amount` 의
 * `expectedCurrentKrw` 와 같은 계약).
 */
const updateRecordInputSchema = z.object({
  entityType: AgentJobRecordEntityTypeSchema,
  entityId: opaqueIdSchema,
  changes: z.record(recordFieldNameSchema, recordFieldValueSchema),
  expected: z.record(recordFieldNameSchema, recordFieldValueSchema),
  memo: z.string().trim().min(1).max(500).optional(),
});

/** `changes` 와 `expected` 는 같은 칸을 가리켜야 하고, 바꿀 값이 지금 값과 같으면 기안이 아니다. */
function refineRecordUpdate(
  value: { changes: Record<string, unknown>; expected: Record<string, unknown> },
  context: z.RefinementCtx,
): void {
  const changeKeys = Object.keys(value.changes);
  if (changeKeys.length === 0) {
    context.addIssue({ code: "custom", path: ["changes"], message: "바꿀 칸이 하나 이상 있어야 한다." });
  }
  if (changeKeys.length > MAX_RECORD_UPDATE_FIELDS) {
    context.addIssue({
      code: "custom",
      path: ["changes"],
      message: `한 기안은 칸 ${MAX_RECORD_UPDATE_FIELDS}개까지 바꿀 수 있다.`,
    });
  }
  const expectedKeys = Object.keys(value.expected);
  const missing = changeKeys.filter((key) => !Object.hasOwn(value.expected, key));
  const extra = expectedKeys.filter((key) => !Object.hasOwn(value.changes, key));
  if (missing.length > 0 || extra.length > 0) {
    context.addIssue({
      code: "custom",
      path: ["expected"],
      message: `expected 는 changes 와 같은 칸을 가져야 한다(빠짐: ${missing.join(",") || "없음"} · 남음: ${extra.join(",") || "없음"}).`,
    });
  }
  for (const key of changeKeys) {
    if (Object.hasOwn(value.expected, key) && value.expected[key] === value.changes[key]) {
      context.addIssue({
        code: "custom",
        path: ["changes", key],
        message: `${key} 의 바꿀 값이 지금 값과 같다.`,
      });
    }
  }
}

/**
 * 계약 단계의 기록 수정 args(액션 이름 제외). 실행기(`write-actions/update-record.ts`)는 이 위에
 * 엔티티별 PATCH 스키마 검사를 더 얹는다.
 */
export const updateRecordArgsSchema = updateRecordInputSchema.strict().superRefine(refineRecordUpdate);

/**
 * 「상품 매핑 등록·수정」(`upsert_product_mappings`, 2026-10-15) — 봇이 주문캠페인 하나의 상품 매핑
 * (옵션명 → 상품코드·가격) 여러 줄을 새로 넣거나 고치는 기안. 지우기는 하지 않는다(화면에서 한다).
 */
export const MAX_PRODUCT_MAPPING_ROWS = 50;
// 상한은 16KB 봉투 안에 현실적 길이 50줄이 들어가도록 잡았다(한글 3바이트/자). 상한 × 50줄은
// 안 들어간다 — 그 경우는 봇이 바이트 예산으로 나눠 올린다(hermes wag_payload 분할 규칙).
// 화면은 길이 제한이 없어 100자를 넘는 기존 옵션명 줄은 기안으로 못 고친다(화면에서 고침).
export const MAX_MAPPING_OPTION_NAME_CHARS = 100;
export const MAX_MAPPING_PRODUCT_NAME_CHARS = 60;
export const MAX_MAPPING_BRAND_CODE_CHARS = 32;
export const MAX_MAPPING_PRICE = 100_000_000;

/**
 * 봇이 보내는 줄(2026-10-16) — 바꿀 값만 싣는다. 지금 값(`expectedBrandCode`/`expectedPrice`)은 봇이 보내지
 * 않고, 기안 시점에 CRM 작업 실행기가 DB 에서 읽어 채운다(`executor.ts` 의 기안 생성). 봇은 결과 요약만
 * 받아 지금 값을 옮겨 적을 수 없었다. `.strict()` 라 expected 칸을 실어 보내면 거절한다.
 */
export const productMappingRowRequestSchema = z
  .object({
    optionName: z.string().trim().min(1).max(MAX_MAPPING_OPTION_NAME_CHARS),
    productName: z.string().trim().max(MAX_MAPPING_PRODUCT_NAME_CHARS).optional(),
    brandCode: z.string().trim().min(1).max(MAX_MAPPING_BRAND_CODE_CHARS),
    price: z.number().int().min(0).max(MAX_MAPPING_PRICE),
  })
  .strict();

export type ProductMappingRowRequest = z.infer<typeof productMappingRowRequestSchema>;

/**
 * 저장되는 줄(`ActionProposal.payload.args.mappings[]`) — 봇의 줄 + 기안 시점에 DB 에서 읽은 지금 값.
 * 승인 시점 실행기·결재함 미리보기가 이 모양을 읽는다.
 */
export const productMappingRowInputSchema = productMappingRowRequestSchema
  .extend({
    // 지금 값. 둘 다 null = 새 줄(지금 없어야 한다). 둘 다 값 = 고칠 줄(지금 값과 같아야 한다).
    // 빈 문자열 "" 도 **값**이다 — 화면은 빈 상품코드를 허용하므로 그런 기존 줄을 고칠 때 쓴다(.min(1) 금지).
    expectedBrandCode: z.string().max(MAX_MAPPING_BRAND_CODE_CHARS).nullable(),
    expectedPrice: z.number().int().min(0).max(MAX_MAPPING_PRICE).nullable(),
  })
  .strict();

export type ProductMappingRowInput = z.infer<typeof productMappingRowInputSchema>;

const upsertProductMappingsBaseShape = {
  orderCampaignId: opaqueIdSchema,
  // 승인자가 결재함 제목·미리보기에서 어느 캠페인인지 바로 보게 한다(target 이 null 이라
  // resolveEntityLabel 이 이름을 못 풀어 준다). 기안 시점·승인 시점에 DB 이름과 대조한다.
  orderCampaignName: z.string().trim().min(1).max(200),
  memo: z.string().trim().min(1).max(500).optional(),
};

/** 봇이 보내는 기안 입력(액션 이름 제외) — 줄에 지금 값이 없다. */
export const upsertProductMappingsRequestSchema = z.object({
  ...upsertProductMappingsBaseShape,
  mappings: z.array(productMappingRowRequestSchema).min(1).max(MAX_PRODUCT_MAPPING_ROWS),
});

/** 저장되는 기안 args 의 모양 — 줄마다 지금 값이 있다. */
export const upsertProductMappingsInputSchema = z.object({
  ...upsertProductMappingsBaseShape,
  mappings: z.array(productMappingRowInputSchema).min(1).max(MAX_PRODUCT_MAPPING_ROWS),
});

/**
 * 옵션명 비교 키 — 유니코드 NFC 로 맞춘 뒤 앞뒤 공백을 떼고 안쪽 연속 공백을 하나로 접는다. 계약·계획
 * 함수가 같은 키를 쓴다. NFC: 맥에서 붙여 넣은 한글은 자모가 풀린 NFD 로 올 수 있어, 눈에는 같은 옵션명이
 * 다른 키가 되면 이미 있는 줄을 「새 줄」로 읽거나 기안 안 중복을 놓친다. 비교 키일 뿐 저장값은 그대로다.
 */
export function normalizeMappingOptionName(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/g, " ");
}

/**
 * 주문캠페인 이름 대조 — 양쪽을 NFC 로 맞추고 앞뒤 공백을 뗀 뒤 같은지 본다. 맥 입력 한글(NFD)로 저장된
 * 이름과 봇이 되읽어 보낸 NFC 이름이 눈에는 같은데 영원히 어긋나는 것을 막는다. 비교만 하고 저장값은 건드리지 않는다.
 */
export function sameOrderCampaignName(stored: string, proposed: string): boolean {
  return stored.normalize("NFC").trim() === proposed.normalize("NFC").trim();
}

/** 같은 옵션명(비교 키 기준)이 기안 안에 두 번 있으면 막는다 — 봇 입력·저장 args 둘 다. */
export function refineDistinctMappingOptionNames(
  value: { mappings: ReadonlyArray<{ optionName: string }> },
  context: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  value.mappings.forEach((row, index) => {
    const key = normalizeMappingOptionName(row.optionName);
    if (seen.has(key)) {
      context.addIssue({
        code: "custom",
        path: ["mappings", index, "optionName"],
        message: `같은 옵션명이 기안 안에 두 번 있다: ${key}`,
      });
    }
    seen.add(key);
  });
}

/** 저장 args 검사 — 옵션명 중복 + 지금 값 두 칸이 함께 null 이거나 함께 값인지. */
export function refineProductMappingRows(
  value: z.infer<typeof upsertProductMappingsInputSchema>,
  context: z.RefinementCtx,
): void {
  refineDistinctMappingOptionNames(value, context);
  value.mappings.forEach((row, index) => {
    if ((row.expectedBrandCode === null) !== (row.expectedPrice === null)) {
      context.addIssue({
        code: "custom",
        path: ["mappings", index, "expectedPrice"],
        message: "expectedBrandCode 와 expectedPrice 는 둘 다 null(새 줄)이거나 둘 다 값(고칠 줄)이어야 한다.",
      });
    }
  });
}

/** 봇 입력(액션 이름 제외) 검사 — 기안 생성이 이 스키마로 받은 뒤 지금 값을 채워 아래 저장 스키마로 다시 잰다. */
export const upsertProductMappingsRequestArgsSchema = upsertProductMappingsRequestSchema
  .strict()
  .superRefine(refineDistinctMappingOptionNames);

/**
 * 저장 args 스키마 — 실행기(`write-actions/upsert-product-mappings.ts`)의 argsSchema, 기안 의도 도구의 입력,
 * 결재함 미리보기가 읽는 모양. 봇 입력은 이것이 아니라 위 `upsertProductMappingsRequestArgsSchema` 다.
 */
export const upsertProductMappingsArgsSchema = upsertProductMappingsInputSchema
  .strict()
  .superRefine(refineProductMappingRows);

/**
 * 봇이 보내는 수수료율(%) 칸 — 화면과 같은 % 숫자(15% → 15)만 받는다. 0 초과 1 미만은 소수 비율(0.15)로 적은 것으로
 * 보고 거부한다: 범위 검사(0~99.99)만으로는 0.15 가 「0.15%」로 통과해, 셀러 정산·공급가가 백 배 어긋난 채 저장됐다.
 * 0 은 「수수료 없음」으로 받는다.
 */
export const PERCENT_RATE_FRACTION_MESSAGE =
  "수수료율은 % 숫자로 적는다(15% → 15, 23.5% → 23.5). 0 초과 1 미만은 소수 비율로 적은 것으로 보고 받지 않는다.";

export const botPercentRateSchema = z
  .number()
  .finite()
  .min(0)
  .max(99.99)
  .refine((value) => value === 0 || value >= 1, { message: PERCENT_RATE_FRACTION_MESSAGE });

/**
 * 「판매캠페인 품목 추가」(`add_campaign_items`, 2026-10-27 · T-271) — 새 상품 구성·옵션이 생겼을 때 봇이 판매캠페인
 * 하나의 품목(매출 상세내역 줄)에 하위품목을 덧붙이는 기안. 화면의 두 손 작업(판매 조건 화면에서 하위품목 만들기 →
 * 판매캠페인 품목 표에 「+ 옵션 품목 추가」 → 저장)을 한 건으로 묶는다. 줄마다 둘 중 하나다:
 *  - `dealId` — 이미 있는 하위품목(또는 상위 판매 조건 자신)을 이 캠페인 품목에 연결한다.
 *  - `dealName` + `sellingPrice` — 상위 판매 조건 밑에 하위품목을 새로 만들고 연결한다.
 * 기존 품목 줄은 고치거나 지우지 않는다(화면에서 한다). `mainDealId` 는 봇이 본 상위 판매 조건이다 — 기안 시점·승인
 * 시점에 캠페인의 지금 판매 조건과 대조해, 그 사이 캠페인이 다른 판매 조건으로 바뀌었으면 실행하지 않는다.
 */
export const MAX_CAMPAIGN_ITEMS_PER_PROPOSAL = 20;
export const MAX_CAMPAIGN_ITEM_NAME_CHARS = 200;
export const MAX_CAMPAIGN_ITEM_PRICE = 100_000_000;
export const MAX_CAMPAIGN_ITEM_SUPPLEMENTARY_CHARS = 200;

export const campaignItemRowSchema = z
  .object({
    dealId: opaqueIdSchema.optional(),
    dealName: z.string().trim().min(1).max(MAX_CAMPAIGN_ITEM_NAME_CHARS).optional(),
    sellingPrice: z.number().int().min(0).max(MAX_CAMPAIGN_ITEM_PRICE).optional(),
    // 수수료율(%) — 화면의 하위품목 만들기 칸과 같은 단위. 없으면 상위 판매 조건의 수수료율을 물려받는다.
    totalCommissionRate: botPercentRateSchema.optional(),
    unitQuantity: z.number().int().min(1).max(100_000).optional(),
    // 보충 정보 — 판매 조건 화면 「하위품목 추가」의 보충 정보 칸과 같다. 단위가 있는 판매 조건이면 이름 괄호 안에 들어간다
    // (「이름 - 6통 (6개월분 + 케일 1박스)」, `plannedOptionDealName`). 없는 판매 조건이면 이름에는 안 들어가고 칸에만 저장된다.
    supplementaryInfo: z.string().trim().min(1).max(MAX_CAMPAIGN_ITEM_SUPPLEMENTARY_CHARS).optional(),
  })
  .strict();

export type CampaignItemRow = z.infer<typeof campaignItemRowSchema>;

/** 하위품목 이름 비교 키 — 옵션명 비교 키와 같은 규칙(NFC · 앞뒤 공백 · 안쪽 연속 공백 하나로). 저장값은 그대로다. */
export function campaignItemNameKey(value: string): string {
  return normalizeMappingOptionName(value);
}

/**
 * 판매 조건 밑 하위품목 이름 비교 키 — 화면이 저장하는 이름(`formatOptionDealName`: 「판매 조건 이름 - 옵션 이름」)으로
 * 맞춘 뒤 비교 키를 만든다. 봇이 「3개입」만 보내도, 이미 있는 「샘플크림 - 3개입」과 같은 하위품목으로 본다(양쪽 모두
 * 같은 함수로 맞추므로 접두가 없는 옛 이름도 비교된다). 기안 시점 확인과 승인 시점 실행기가 같은 키를 쓴다.
 */
export function campaignOptionNameKey(mainDealName: string, optionName: string): string {
  return campaignItemNameKey(formatOptionDealName(mainDealName, optionName));
}

/** 줄마다 「연결(dealId)」과 「새로 만들기(dealName+sellingPrice)」 중 정확히 하나, 그리고 기안 안 중복 금지. */
export function refineCampaignItems(
  value: { items: ReadonlyArray<CampaignItemRow> },
  context: z.RefinementCtx,
): void {
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  value.items.forEach((row, index) => {
    const path = ["items", index];
    if (Boolean(row.dealId) === Boolean(row.dealName)) {
      context.addIssue({
        code: "custom",
        path: [...path, "dealId"],
        message: "줄마다 dealId(이미 있는 하위품목 연결)와 dealName(새 하위품목) 중 정확히 하나를 넣어야 한다.",
      });
      return;
    }
    if (row.dealId) {
      if (
        row.sellingPrice !== undefined ||
        row.totalCommissionRate !== undefined ||
        row.unitQuantity !== undefined ||
        row.supplementaryInfo !== undefined
      ) {
        context.addIssue({
          code: "custom",
          path: [...path, "sellingPrice"],
          message: "dealId 로 연결하는 줄에는 가격·수수료율·수량·보충 정보를 넣지 않는다(이미 있는 하위품목 값을 쓴다).",
        });
      }
      if (seenIds.has(row.dealId)) {
        context.addIssue({ code: "custom", path: [...path, "dealId"], message: `같은 dealId 가 기안 안에 두 번 있다: ${row.dealId}` });
      }
      seenIds.add(row.dealId);
      return;
    }
    if (row.sellingPrice === undefined) {
      context.addIssue({
        code: "custom",
        path: [...path, "sellingPrice"],
        message: "새 하위품목(dealName)에는 판매가(sellingPrice)가 필요하다.",
      });
    }
    // 이름 + 단위 수량 — 단위 있는 판매 조건은 저장 이름을 수량으로 만들어(`plannedOptionDealName`) 같은 이름·다른 수량이
    // 다른 하위품목이다. 저장 이름 기준의 기안 안 중복은 판매 조건을 아는 기안 시점 확인·승인 실행이 다시 막는다.
    const key = [campaignItemNameKey(row.dealName ?? ""), row.unitQuantity ?? "", campaignItemNameKey(row.supplementaryInfo ?? "")].join("\u0000");
    if (seenNames.has(key)) {
      context.addIssue({ code: "custom", path: [...path, "dealName"], message: `같은 하위품목(이름·단위 수량)이 기안 안에 두 번 있다: ${row.dealName}` });
    }
    seenNames.add(key);
  });
}

export const addCampaignItemsInputSchema = z.object({
  campaignId: opaqueIdSchema,
  mainDealId: opaqueIdSchema,
  items: z.array(campaignItemRowSchema).min(1).max(MAX_CAMPAIGN_ITEMS_PER_PROPOSAL),
  memo: z.string().trim().min(1).max(500).optional(),
});

/**
 * 봇이 보내는 기안 입력(액션 이름 제외) — `mainDealId` 는 선택이다(2026-10-27 실사용). 봇은 작업 완료 알림의 첫 줄(약 200자)만
 * 받아 조회 결과의 판매 조건 id 를 옮겨 적을 수 없었다. 빠지면 기안 시점에 CRM 작업 실행기가 캠페인의 지금 판매 조건으로
 * 채우고, 주어졌으면 지금 값과 대조한다. 저장 args(`addCampaignItemsArgsSchema`)에서는 언제나 필수다(승인 시점 대조).
 */
export const addCampaignItemsRequestSchema = addCampaignItemsInputSchema.extend({
  mainDealId: opaqueIdSchema.optional(),
});

export const addCampaignItemsRequestArgsSchema = addCampaignItemsRequestSchema.strict().superRefine(refineCampaignItems);

export type AddCampaignItemsRequestArgs = z.infer<typeof addCampaignItemsRequestArgsSchema>;

/** 저장 args 스키마 — 실행기(`write-actions/add-campaign-items.ts`)의 argsSchema, 기안 의도 도구의 입력, 결재함 미리보기. */
export const addCampaignItemsArgsSchema = addCampaignItemsInputSchema.strict().superRefine(refineCampaignItems);

export type AddCampaignItemsArgs = z.infer<typeof addCampaignItemsArgsSchema>;

/**
 * 「판매캠페인 품목 수정」(`update_campaign_items`, 2026-12-06) — 브랜드 정산서(상품별 수량·단가)로 판매캠페인 하나의
 * **이미 있는** 품목 줄(매출 상세내역)의 수량·수수료율을 채우는 기안. 줄을 더하거나 지우지 않는다(추가는
 * `add_campaign_items`, 삭제는 화면). 줄마다 품목을 `dealId` 또는 `dealName`(품목 이름) 중 정확히 하나로 고르고,
 * 단가는 돈의 방향으로 고른 칸 하나로 보낸다 — 우리가 한 개당 브랜드에 내는 값(`supplyPrice`), 우리가 한 개당 받는
 * 수수료(`commissionPerUnit`), 수수료율(`feeRate`) 중 정확히 하나. 정산서 머리글 「공급가」는 보통 내는 값이지만 받는
 * 수수료를 그 머리글로 적는 브랜드도 있어(2026-12-06) 머리글만 보고 칸을 고르지 않는다. 봇은 품목 조회 결과의 첫 줄만 받아 하위품목 id 를
 * 모르므로(`campaign-items.ts` `buildCampaignItemsSummary`) 보통 `dealName` 으로 보낸다 — 앱 초안이 그 캠페인 품목 줄 이름과
 * 맞춰 `dealId` 로 바꿔 저장한다(못 맞추면 후보 이름을 돌려주고 기안을 만들지 않는다). 수수료율·셀러 수수료율·원가·실매출은 CRM 이 계산한다(`src/lib/campaign-items-update-plan.ts`).
 *
 * 봇 입력에는 지금 값이 없다 — 작업 실행기가 앱 내부 창구(`campaign-items-update-draft`)에 부탁해 앱 권한으로 지금 값을
 * 읽어 저장 args 를 만든다. 봇 DB 역할은 품목 표의 수량·요율·원가 칸을 읽지 못한다(원가·마진이 슬랙·클라우드 모델로 나가지
 * 않게 — `20261027120000_grant_agent_worker_campaign_item_reads`). 그래서 봇에게 돌아가는 결과 요약에도 지금 값은 싣지 않는다.
 *
 * `manualSellerExpense` — 캠페인에 판매대행비 수동값(`isManualSellerExpense`)이 켜져 있으면 품목 셀러 수수료율이 판매대행비에
 * 반영되지 않는다. 그 캠페인은 이 칸으로 오너의 결정을 적어야만 기안이 선다: KEEP = 수동값 유지, RELEASE = 수동을 끄고 품목
 * 요율로 다시 계산. 꺼진 캠페인에 이 칸을 보내면 거절한다(무엇을 결정했는지 헷갈리게 하지 않는다).
 *
 * 2026-12-09 보강(브랜드 정산서 한 장을 한 기안으로):
 *  - 줄마다 `salePrice`(선택) — 정산서의 판매가(공구 할인가). 품목 줄 판매가와 다르면 그 값으로 바꾸고 요율·원가·실매출도
 *    그 값으로 계산한다(브랜드가 회차 사이에 판매가를 바꾼 실사례). 없으면 지금 판매가를 쓴다.
 *  - 줄마다 `sellerMarginRate`(선택) — 셀러 수수료율을 직접 정한다(정산서에는 셀러 몫이 없다). 없으면 「수수료율 − 우리 고정
 *    몫」 규칙(`OPERATOR_FIXED_SHARE_PCT`). 총수수료율보다 크면 거절.
 *  - 기안마다 `brandDeductions`(선택) — 정산서 맨 아래의 차감 줄(유상샘플·반품택배비 등). 브랜드몰 캠페인에만, 정산 부가
 *    항목에 「매출계산서 발행 · 브랜드 · 음수 금액」 줄로 덧붙인다(브랜드 정산 합계 = 수수료 합계 − 차감). 이미 있는 부가 항목은
 *    그대로 둔다.
 */
export const MAX_CAMPAIGN_ITEM_UPDATES = 50;
export const MAX_CAMPAIGN_ITEM_QUANTITY = 1_000_000;
export const MANUAL_SELLER_EXPENSE_CHOICES = ["KEEP", "RELEASE"] as const;
export const MAX_CAMPAIGN_BRAND_DEDUCTIONS = 5;
export const MAX_CAMPAIGN_BRAND_DEDUCTION_NOTE_CHARS = 50;

/** 브랜드 정산서의 차감 줄 하나 — 금액은 양수(차감액)로 받고, 저장 때 음수 부가 항목이 된다. */
export const campaignBrandDeductionSchema = z
  .object({
    note: z.string().trim().min(1).max(MAX_CAMPAIGN_BRAND_DEDUCTION_NOTE_CHARS),
    amount: z.number().int().min(1).max(MAX_CAMPAIGN_ITEM_PRICE),
  })
  .strict();

export type CampaignBrandDeduction = z.infer<typeof campaignBrandDeductionSchema>;

/** 차감 줄 묶음 — 같은 이름(비고)이 두 번 오면 거절한다(한 정산서의 같은 차감을 두 번 넣는 실수). */
const campaignBrandDeductionsSchema = z
  .array(campaignBrandDeductionSchema)
  .min(1)
  .max(MAX_CAMPAIGN_BRAND_DEDUCTIONS)
  .refine((rows) => new Set(rows.map((row) => row.note)).size === rows.length, {
    message: "같은 이름의 차감 줄이 두 번 있다.",
  });

export const campaignItemUpdateRowSchema = z
  .object({
    dealId: opaqueIdSchema,
    quantity: z.number().int().min(0).max(MAX_CAMPAIGN_ITEM_QUANTITY),
    supplyPrice: z.number().int().min(0).max(MAX_CAMPAIGN_ITEM_PRICE).optional(),
    commissionPerUnit: z.number().int().min(0).max(MAX_CAMPAIGN_ITEM_PRICE).optional(),
    feeRate: botPercentRateSchema.optional(),
    /** 정산서 판매가 — 품목 줄 판매가를 이 값으로 바꾸고 계산한다(없으면 지금 판매가). */
    salePrice: z.number().int().min(1).max(MAX_CAMPAIGN_ITEM_PRICE).optional(),
    /** 셀러 수수료율 직접 지정 — 없으면 수수료율 − 우리 고정 몫. */
    sellerMarginRate: botPercentRateSchema.optional(),
  })
  .strict();

export type CampaignItemUpdateRow = z.infer<typeof campaignItemUpdateRowSchema>;

/** 봇이 보내는 줄 — 품목을 `dealId` 또는 `dealName` 중 정확히 하나로 고른다(저장 줄은 항상 `dealId`). */
export const campaignItemUpdateRequestRowSchema = campaignItemUpdateRowSchema
  .extend({
    dealId: opaqueIdSchema.optional(),
    dealName: z.string().trim().min(1).max(MAX_CAMPAIGN_ITEM_NAME_CHARS).optional(),
  })
  .strict();

export type CampaignItemUpdateRequestRow = z.infer<typeof campaignItemUpdateRequestRowSchema>;

/** 줄마다 공급가·단위당 수수료·수수료율 중 정확히 하나, 그리고 같은 품목(dealId) 두 번 금지. */
export function refineCampaignItemUpdates(
  value: { items: ReadonlyArray<{ dealId?: string; supplyPrice?: number; commissionPerUnit?: number; feeRate?: number }> },
  context: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  value.items.forEach((row, index) => {
    const given = [row.supplyPrice, row.commissionPerUnit, row.feeRate].filter((v) => v !== undefined).length;
    if (given !== 1) {
      context.addIssue({
        code: "custom",
        path: ["items", index, "supplyPrice"],
        message: "줄마다 공급가(supplyPrice)·단위당 수수료(commissionPerUnit)·수수료율(feeRate) 중 정확히 하나를 넣어야 한다.",
      });
    }
    if (row.dealId === undefined) return;
    if (seen.has(row.dealId)) {
      context.addIssue({ code: "custom", path: ["items", index, "dealId"], message: `같은 dealId 가 기안 안에 두 번 있다: ${row.dealId}` });
    }
    seen.add(row.dealId);
  });
}

/** 봇 입력 줄 규칙 — 위 규칙 + 줄마다 `dealId`·`dealName` 중 정확히 하나, 같은 이름(비교 키) 두 번 금지. */
export function refineCampaignItemUpdateRequest(
  value: { items: ReadonlyArray<CampaignItemUpdateRequestRow> },
  context: z.RefinementCtx,
): void {
  refineCampaignItemUpdates(value, context);
  const seenNames = new Set<string>();
  value.items.forEach((row, index) => {
    if ((row.dealId === undefined) === (row.dealName === undefined)) {
      context.addIssue({
        code: "custom",
        path: ["items", index, "dealId"],
        message: "줄마다 dealId 와 dealName(품목 이름) 중 정확히 하나를 넣어야 한다.",
      });
      return;
    }
    if (row.dealName === undefined) return;
    const key = campaignItemNameKey(row.dealName);
    if (seenNames.has(key)) {
      context.addIssue({ code: "custom", path: ["items", index, "dealName"], message: `같은 품목 이름이 기안 안에 두 번 있다: ${row.dealName}` });
    }
    seenNames.add(key);
  });
}

export const updateCampaignItemsRequestSchema = z.object({
  campaignId: opaqueIdSchema,
  items: z.array(campaignItemUpdateRequestRowSchema).min(1).max(MAX_CAMPAIGN_ITEM_UPDATES),
  manualSellerExpense: z.enum(MANUAL_SELLER_EXPENSE_CHOICES).optional(),
  brandDeductions: campaignBrandDeductionsSchema.optional(),
  memo: z.string().trim().min(1).max(500).optional(),
});

/** 봇이 보내는 기안 입력(액션 이름 제외) 검사 — 작업 실행기가 이것으로 받고 앱 초안으로 저장 args 를 만든다. */
export const updateCampaignItemsRequestArgsSchema = updateCampaignItemsRequestSchema
  .strict()
  .superRefine(refineCampaignItemUpdateRequest);

export type UpdateCampaignItemsRequestArgs = z.infer<typeof updateCampaignItemsRequestArgsSchema>;

const campaignItemValuesSchema = z
  .object({
    quantity: z.number().int().min(0),
    actualSales: z.number().finite(),
    feeRate: z.number().finite().nullable(),
    sellerMarginRate: z.number().finite().nullable(),
    costPrice: z.number().finite().nullable(),
  })
  .strict();

/**
 * 저장되는 줄 — 봇의 줄 + 초안이 읽은 품목 이름·판매가 + 지금 값(`expected`) + 바뀔 값(`next`). 승인 실행기는 지금 값이
 * `expected` 와 같고, 같은 판매가로 다시 계산한 값이 `next` 와 같을 때만 반영한다.
 */
export const campaignItemUpdateStoredRowSchema = campaignItemUpdateRowSchema
  .extend({
    dealName: z.string().max(300),
    /** 계산에 쓴 판매가 — `salePrice` 가 있으면 그 값, 없으면 기안 때 품목 줄 판매가. */
    sellingPrice: z.number().finite().positive(),
    /** 기안 때 품목 줄 판매가(비었으면 판매 조건 판매가) — 결재 카드의 「지금 → 바뀔」 표시용. 보강 전 기안에는 없다. */
    previousSellingPrice: z.number().finite().nullable().optional(),
    expected: campaignItemValuesSchema,
    next: campaignItemValuesSchema,
  })
  .strict();

export type CampaignItemUpdateStoredRow = z.infer<typeof campaignItemUpdateStoredRowSchema>;

/** 캠페인의 지금 값 — 승인 시점 대조용(품목 수·합계·수동 플래그). 다른 줄이 그사이 바뀌면 합계가 달라져 걸린다. */
export const campaignItemsExpectedCampaignSchema = z
  .object({
    itemCount: z.number().int().min(0),
    quantity: z.number().int().nullable(),
    actualSales: z.number().finite().nullable(),
    isManualSellerExpense: z.boolean(),
    isManualSettlementSales: z.boolean(),
    hasSellerFeeBasisOverride: z.boolean(),
    /** 차감 줄이 있는 기안만 — 기안 때 정산 부가 항목 수·금액 합(승인 때 그사이 바뀌었는지 본다). */
    settlementItemCount: z.number().int().min(0).optional(),
    settlementItemsTotal: z.number().finite().optional(),
  })
  .strict();

export const updateCampaignItemsArgsObjectSchema = z
  .object({
    campaignId: opaqueIdSchema,
    items: z.array(campaignItemUpdateStoredRowSchema).min(1).max(MAX_CAMPAIGN_ITEM_UPDATES),
    expectedCampaign: campaignItemsExpectedCampaignSchema,
    /** 반영 뒤 캠페인 합계(품목 전체 합) — 미리보기가 「지금 → 바뀔 값」으로 보인다. 실행기는 다시 계산한다. */
    nextCampaign: z.object({ quantity: z.number().int(), actualSales: z.number().finite() }).strict(),
    manualSellerExpense: z.enum(MANUAL_SELLER_EXPENSE_CHOICES).optional(),
    brandDeductions: campaignBrandDeductionsSchema.optional(),
    memo: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

/** 차감 줄이 있으면 기안 때 정산 부가 항목 수·합이 함께 있어야 한다(승인 때 대조할 기준). */
export function refineBrandDeductionBaseline(
  value: {
    brandDeductions?: ReadonlyArray<unknown>;
    expectedCampaign: { settlementItemCount?: number; settlementItemsTotal?: number };
  },
  context: z.RefinementCtx,
): void {
  if (
    value.brandDeductions !== undefined &&
    (value.expectedCampaign.settlementItemCount === undefined || value.expectedCampaign.settlementItemsTotal === undefined)
  ) {
    context.addIssue({
      code: "custom",
      path: ["expectedCampaign", "settlementItemCount"],
      message: "차감 줄이 있는 기안은 기안 때 정산 부가 항목 수·합(settlementItemCount·settlementItemsTotal)이 필요하다.",
    });
  }
}

/** 판매대행비 수동값이 켜진 캠페인이면 결정(KEEP·RELEASE)이 있어야 하고, 꺼졌으면 없어야 한다. */
export function refineManualSellerExpenseDecision(
  value: { expectedCampaign: { isManualSellerExpense: boolean }; manualSellerExpense?: string },
  context: z.RefinementCtx,
): void {
  if (value.expectedCampaign.isManualSellerExpense !== (value.manualSellerExpense !== undefined)) {
    context.addIssue({
      code: "custom",
      path: ["manualSellerExpense"],
      message: "판매대행비 수동값이 켜진 캠페인에만, 그리고 그때는 반드시 manualSellerExpense(KEEP·RELEASE)를 넣는다.",
    });
  }
}

/** 저장 args 스키마 — 실행기(`write-actions/update-campaign-items.ts`)의 argsSchema, 기안 의도 도구의 입력, 결재함 미리보기. */
export const updateCampaignItemsArgsSchema = updateCampaignItemsArgsObjectSchema.superRefine((value, context) => {
  refineCampaignItemUpdates(value, context);
  refineManualSellerExpenseDecision(value, context);
  refineBrandDeductionBaseline(value, context);
});

export type UpdateCampaignItemsArgs = z.infer<typeof updateCampaignItemsArgsSchema>;

/**
 * 주문캠페인(「주문 관리」 캠페인 등록) 새로 만들기 기안(2026-11-13). 오너의 손 작업은 「캠페인 등록 → 스토어 상품
 * 고르기 → 셀러·거래처 양식 확인 → (스토어 옵션 불러오기) → 저장」이고, 봇은 그 앞부분을 대신해 기안을 올린다.
 *
 * 봇 입력은 **무엇을 고를지**뿐이다 — 상품(`productQuery` 상품명 일부 또는 `productId` 상품번호 중 정확히 하나),
 * 셀러 이름(없으면 상품명 머리 `[셀러 X …]` 에서), 발주 거래처(`orderBrand`, 선택). 상품명·썸네일·기간·옵션 줄 같은
 * 네이버 값은 봇이 옮겨 적지 않는다: 기안 시점에 작업 실행기가 CRM 앱 봇 내부 창구(`order-campaign-draft`)에 부탁해
 * 앱이 네이버에서 직접 읽어 저장 args(`createOrderCampaignArgsSchema`)를 만든다 — 봇 작업 실행기는 네이버 열쇠가 없다.
 * 상품명 일부가 여러 상품에 걸리면 기안을 만들지 않고 후보(이름·번호)를 실패 문구로 돌려준다(봇이 오너에게 묻는다).
 */
export const MAX_ORDER_CAMPAIGN_PRODUCT_QUERY_CHARS = 80;
export const MAX_ORDER_CAMPAIGN_DRAFT_ROWS = 200;
export const MAX_SAME_PRODUCT_CAMPAIGNS = 10;
const naverProductNoSchema = z.string().trim().regex(/^[0-9]{1,20}$/);

export const createOrderCampaignRequestSchema = z.object({
  productQuery: z.string().trim().min(2).max(MAX_ORDER_CAMPAIGN_PRODUCT_QUERY_CHARS).optional(),
  productId: naverProductNoSchema.optional(),
  sellerName: z.string().trim().min(1).max(60).optional(),
  orderBrand: z.string().trim().min(1).max(80).optional(),
  memo: z.string().trim().min(1).max(500).optional(),
});

/** 상품 지목은 「상품명 일부」와 「상품번호」 중 정확히 하나. */
export function refineOrderCampaignProductTarget(
  value: { productQuery?: string; productId?: string },
  context: z.RefinementCtx,
): void {
  if (Boolean(value.productQuery) === Boolean(value.productId)) {
    context.addIssue({
      code: "custom",
      path: ["productQuery"],
      message: "상품은 productQuery(상품명 일부)와 productId(스토어 상품번호) 중 정확히 하나로 지목해야 한다.",
    });
  }
}

export const createOrderCampaignRequestArgsSchema = createOrderCampaignRequestSchema
  .strict()
  .superRefine(refineOrderCampaignProductTarget);

export type CreateOrderCampaignRequestArgs = z.infer<typeof createOrderCampaignRequestArgsSchema>;

/**
 * 저장 args 의 매핑 줄 — 네이버 등록 옵션 그대로. 상품코드는 지난 주문캠페인에서 이어받은 줄에만 있다
 * (`brandCodeSource` 가 출처, 2026-11-14). 없는 줄은 빈 코드로 만들어지고 이후 매핑 작업이 채운다.
 */
export const orderCampaignDraftMappingRowSchema = z
  .object({
    productName: z.string().max(300),
    optionName: z.string().max(500),
    price: z.number().int().min(0).max(MAX_MAPPING_PRICE),
    brandCode: z.string().trim().min(1).max(MAX_MAPPING_BRAND_CODE_CHARS).optional(),
  })
  .strict();

/**
 * 이어받은 상품코드의 출처 — `SAME_PRODUCT` 는 같은 스토어 상품의 지난 주문캠페인 하나, `SAME_OPTION` 은 같은 상품의
 * 지난 주문캠페인이 없어 과거 전체에서 같은 옵션명에 코드가 하나로 정해진 줄들(다른 스토어 상품일 수 있다).
 */
export const orderCampaignBrandCodeSourceSchema = z
  .object({
    kind: z.enum(["SAME_PRODUCT", "SAME_OPTION"]),
    orderCampaignId: z.string().nullable(),
    orderCampaignName: z.string().max(300).nullable(),
    inheritedRows: z.number().int().min(1).max(MAX_ORDER_CAMPAIGN_DRAFT_ROWS),
  })
  .strict();

/**
 * 저장 args — 기안 초안 창구가 만들고, 결재함 미리보기가 보여 주고, 승인 시점 실행기
 * (`write-actions/create-order-campaign.ts`)가 그대로 캠페인을 만든다. `sameProductCampaigns` 는 승인자에게 보여 줄
 * 「같은 상품에 이미 연결된 주문캠페인」(기안 시점 관측값)이고 저장에는 쓰지 않는다.
 */
export const createOrderCampaignArgsSchema = z
  .object({
    productId: naverProductNoSchema,
    channelProductNo: naverProductNoSchema,
    name: z.string().trim().min(1).max(300),
    sellerName: z.string().trim().min(1).max(60),
    template: z.string().max(80).nullable(),
    templateName: z.string().max(120).nullable(),
    toEmail: z.string().max(320).nullable(),
    ccEmail: z.string().max(1000).nullable(),
    thumbnailUrl: z.string().max(2000).nullable(),
    category: z.string().max(200).nullable(),
    productStatus: z.string().max(40).nullable(),
    salePeriod: z.string().max(80).nullable(),
    mappings: z.array(orderCampaignDraftMappingRowSchema).min(1).max(MAX_ORDER_CAMPAIGN_DRAFT_ROWS),
    sameProductCampaigns: z
      .array(z.object({ id: z.string(), name: z.string(), isActive: z.boolean() }).strict())
      .max(MAX_SAME_PRODUCT_CAMPAIGNS),
    // 이어받은 줄이 없으면 null. 이 칸 이전에 저장된 기안은 칸이 없다(optional).
    brandCodeSource: orderCampaignBrandCodeSourceSchema.nullable().optional(),
    memo: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export type CreateOrderCampaignArgs = z.infer<typeof createOrderCampaignArgsSchema>;

/**
 * 판매캠페인 다음 회차 등록 기안(2026-11-14). 오너의 손 작업은 「이전 회차를 보고 → 이번 스토어 상품의 판매 기간을
 * 확인해 → 같은 판매 조건·셀러로 새 캠페인을 만든다」이고, 봇은 그것을 기안으로 올린다(결재함 승인 전에는 아무것도
 * 쓰지 않는다).
 *
 * 봇 입력은 **무엇을 고를지**뿐이다 — 이전 회차(`previousCampaignId`, `get_campaign_items` 결과의 캠페인 id), 스토어
 * 상품(`productQuery`/`productId` 중 많아야 하나 — 비우면 이전 회차에 연결된 주문캠페인의 상품), 날짜(`startDate`/
 * `endDate`, 둘 다 넣거나 둘 다 빼기 — 빼면 스토어 판매 기간). 판매 조건·셀러·채널·마진·하위품목은 이전 회차에서,
 * 기간·링크는 스토어 상품에서 CRM 앱 봇 내부 창구(`sales-campaign-round-draft`)가 채워 저장 args 를 만든다.
 * 회차 번호·캠페인 이름은 저장하지 않는다 — 승인 때 `recalculateCampaignRounds` 가 시작일 순서로 붙인다(미리보기 값은
 * 기안 시점 예상치).
 */
const ymdDateSchema = z.string().date();
export const MAX_SALES_ROUND_CAMPAIGN_ITEMS = 50;
export const MAX_SALES_ROUND_EXISTING_ROUNDS = 10;
export const SALES_ROUND_CHANNELS = [
  "UNSPECIFIED",
  "OWN_MALL",
  "OWN_MALL_NAVER",
  "OWN_MALL_KAKAO",
  "SELLER_MALL",
  "BRAND_MALL",
] as const;
// 이름 붙은 상수로 둔다 — hermes 미러 테스트가 결과 상태 칸(status 의 enum 배열 리터럴)을 정규식으로 찾으므로 배열 리터럴을 두 번 쓰지 않는다.
export const SALES_ROUND_STATUSES = ["PREPARATION", "ACTIVE", "CLOSED"] as const;

export const createSalesCampaignRoundRequestSchema = z.object({
  previousCampaignId: opaqueIdSchema,
  productQuery: z.string().trim().min(2).max(MAX_ORDER_CAMPAIGN_PRODUCT_QUERY_CHARS).optional(),
  productId: naverProductNoSchema.optional(),
  startDate: ymdDateSchema.optional(),
  endDate: ymdDateSchema.optional(),
  memo: z.string().trim().min(1).max(500).optional(),
});

/** 상품 지목은 많아야 하나, 날짜는 둘 다 넣거나 둘 다 빼고, 끝이 시작보다 빠를 수 없다. */
export function refineSalesCampaignRoundRequest(
  value: { productQuery?: string; productId?: string; startDate?: string; endDate?: string },
  context: z.RefinementCtx,
): void {
  if (value.productQuery && value.productId) {
    context.addIssue({
      code: "custom",
      path: ["productQuery"],
      message: "상품은 productQuery(상품명 일부)와 productId(스토어 상품번호) 중 많아야 하나로 지목한다.",
    });
  }
  if (Boolean(value.startDate) !== Boolean(value.endDate)) {
    context.addIssue({
      code: "custom",
      path: ["startDate"],
      message: "날짜는 startDate 와 endDate 를 둘 다 넣거나 둘 다 뺀다(빼면 스토어 판매 기간을 쓴다).",
    });
  } else if (value.startDate && value.endDate && value.endDate < value.startDate) {
    context.addIssue({ code: "custom", path: ["endDate"], message: "종료일은 시작일보다 빠를 수 없다." });
  }
}

export const createSalesCampaignRoundRequestArgsSchema = createSalesCampaignRoundRequestSchema
  .strict()
  .superRefine(refineSalesCampaignRoundRequest);

export type CreateSalesCampaignRoundRequestArgs = z.infer<typeof createSalesCampaignRoundRequestArgsSchema>;

/** 이전 회차에서 옮겨 오는 하위품목 한 줄 — 수량·매출은 새 회차라 0 에서 시작한다(저장에 싣지 않는다). */
const salesRoundCampaignItemSchema = z
  .object({
    dealId: opaqueIdSchema,
    dealName: z.string().max(300),
    feeRate: z.number().finite().nullable(),
    sellerMarginRate: z.number().finite().nullable(),
    costPrice: z.number().finite().nullable(),
    sellingPrice: z.number().finite().nullable(),
  })
  .strict();

/**
 * 저장 args — 기안 초안 창구가 만들고, 결재함 미리보기가 보여 주고, 승인 시점 실행기
 * (`write-actions/create-sales-campaign-round.ts`)가 화면 생성과 같은 본체(`createCampaignInTx`)로 캠페인을 만든다.
 * `previousCampaignName`·`dealName`·`sellerName`·`product`·`expected*`·`existingRounds` 는 승인자에게 보여 줄 기안 시점
 * 관측값이고 저장에는 쓰지 않는다(이름·회차는 승인 때 다시 계산된다).
 */
export const salesCampaignRoundArgsObjectSchema = z
  .object({
    previousCampaignId: opaqueIdSchema,
    previousCampaignName: z.string().max(200).nullable(),
    dealId: opaqueIdSchema,
    dealName: z.string().max(300),
    sellerId: opaqueIdSchema,
    sellerName: z.string().max(100),
    salesChannel: z.enum(SALES_ROUND_CHANNELS),
    isManualMargin: z.boolean(),
    totalMarginRate: z.number().finite(),
    sellerMarginRate: z.number().finite(),
    campaignItems: z.array(salesRoundCampaignItemSchema).max(MAX_SALES_ROUND_CAMPAIGN_ITEMS),
    product: z
      .object({
        productId: naverProductNoSchema,
        channelProductNo: naverProductNoSchema,
        name: z.string().max(300),
        productStatus: z.string().max(40).nullable(),
        salePeriod: z.string().max(80).nullable(),
        source: z.enum(["INPUT", "PREVIOUS_ROUND"]),
      })
      .strict(),
    baseNaverLink: z.string().url().max(500),
    startDate: ymdDateSchema,
    endDate: ymdDateSchema,
    dateSource: z.enum(["STORE", "INPUT"]),
    status: z.enum(SALES_ROUND_STATUSES),
    expectedRoundNumber: z.number().int().min(1).nullable(),
    expectedCampaignName: z.string().max(100).nullable(),
    existingRounds: z
      .array(
        z
          .object({ id: z.string(), name: z.string().max(200).nullable(), startDate: ymdDateSchema, endDate: ymdDateSchema })
          .strict(),
      )
      .max(MAX_SALES_ROUND_EXISTING_ROUNDS),
    linkOrderCampaign: z.object({ id: opaqueIdSchema, name: z.string().max(300) }).strict().nullable(),
    memo: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

/** 저장 기간 순서 — 끝이 시작보다 빠를 수 없다(초안 응답 스키마도 같은 판정을 쓴다). */
export function refineSalesRoundPeriod(value: { startDate: string; endDate: string }, context: z.RefinementCtx): void {
  if (value.endDate < value.startDate) {
    context.addIssue({ code: "custom", path: ["endDate"], message: "종료일은 시작일보다 빠를 수 없다." });
  }
}

export const createSalesCampaignRoundArgsSchema = salesCampaignRoundArgsObjectSchema.superRefine(refineSalesRoundPeriod);

export type CreateSalesCampaignRoundArgs = z.infer<typeof createSalesCampaignRoundArgsSchema>;

/**
 * 판매캠페인 그룹 다음 회차 등록 기안(2026-11-14). 지난 회차가 **캠페인 그룹**(셀러 1명 × 판매 조건 여럿, 화면의
 * 「조합 캠페인 한 번에 만들기」)이면 그룹 안 캠페인 전부를 같은 기간으로 새로 만들고 새 그룹으로 묶는다.
 *
 * 봇 입력은 단건 회차와 같은 칸이되 **이전 회차는 선택**이다 — 오너는 보통 「이 주문캠페인(스토어 상품) 참고해서,
 * 이전 회차 그룹 참고」라고 말하고, 그룹 id 는 봇 조회 결과에 나오지 않는다. 그래서 `previousCampaignId`(그룹 안 아무
 * 캠페인)를 비우면 CRM 이 **같은 스토어 상품을 썼던 가장 최근 그룹**을 지난 회차로 찾는다. 둘 다 비우면 찾을 근거가
 * 없으므로 상품 지목이나 이전 회차 중 하나는 있어야 한다.
 */
export const MAX_SALES_GROUP_ROUND_MEMBERS = 10;
export const MAX_SALES_GROUP_ROUND_OTHER_LINKED = 10;

export const createSalesCampaignGroupRoundRequestSchema = z.object({
  previousCampaignId: opaqueIdSchema.optional(),
  productQuery: z.string().trim().min(2).max(MAX_ORDER_CAMPAIGN_PRODUCT_QUERY_CHARS).optional(),
  productId: naverProductNoSchema.optional(),
  startDate: ymdDateSchema.optional(),
  endDate: ymdDateSchema.optional(),
  memo: z.string().trim().min(1).max(500).optional(),
});

/** 단건 회차 규칙(상품 많아야 하나·날짜 쌍·순서) + 이전 회차와 상품 지목 중 하나는 있어야 한다. */
export function refineSalesCampaignGroupRoundRequest(
  value: { previousCampaignId?: string; productQuery?: string; productId?: string; startDate?: string; endDate?: string },
  context: z.RefinementCtx,
): void {
  refineSalesCampaignRoundRequest(value, context);
  if (!value.previousCampaignId && !value.productQuery && !value.productId) {
    context.addIssue({
      code: "custom",
      path: ["previousCampaignId"],
      message: "지난 회차를 찾을 근거가 없다: previousCampaignId(그룹 안 캠페인) 또는 productQuery/productId(스토어 상품) 중 하나는 넣는다.",
    });
  }
}

export const createSalesCampaignGroupRoundRequestArgsSchema = createSalesCampaignGroupRoundRequestSchema
  .strict()
  .superRefine(refineSalesCampaignGroupRoundRequest);

export type CreateSalesCampaignGroupRoundRequestArgs = z.infer<typeof createSalesCampaignGroupRoundRequestArgsSchema>;

/** 그룹 안 캠페인 하나 — 단건 회차 args 중 판매 조건별로 다른 칸만. 셀러·상품·기간·상태는 그룹이 함께 쓴다. */
const salesGroupRoundMemberSchema = z
  .object({
    previousCampaignId: opaqueIdSchema,
    previousCampaignName: z.string().max(200).nullable(),
    dealId: opaqueIdSchema,
    dealName: z.string().max(300),
    salesChannel: z.enum(SALES_ROUND_CHANNELS),
    isManualMargin: z.boolean(),
    totalMarginRate: z.number().finite(),
    sellerMarginRate: z.number().finite(),
    campaignItems: z.array(salesRoundCampaignItemSchema).max(MAX_SALES_ROUND_CAMPAIGN_ITEMS),
    expectedRoundNumber: z.number().int().min(1).nullable(),
    expectedCampaignName: z.string().max(100).nullable(),
  })
  .strict();

/**
 * 저장 args — 초안 창구(`sales-campaign-group-round-draft`)가 만들고, 승인 실행기
 * (`write-actions/create-sales-campaign-group-round.ts`)가 판매 조건마다 `createCampaignInTx` 로 만든 뒤
 * `campaignGroupService.createGroup` 으로 묶는다(한 트랜잭션 — 전부 되거나 전부 안 된다).
 * `otherLinkedCampaigns` 는 연결할 주문캠페인에 이미 붙어 있는 다른 판매캠페인(승인자 경고용 관측값)이다.
 */
export const salesCampaignGroupRoundArgsObjectSchema = z
  .object({
    previousGroupId: opaqueIdSchema,
    previousGroupName: z.string().max(200).nullable(),
    sellerId: opaqueIdSchema,
    sellerName: z.string().max(100),
    members: z.array(salesGroupRoundMemberSchema).min(2).max(MAX_SALES_GROUP_ROUND_MEMBERS),
    product: salesCampaignRoundArgsObjectSchema.shape.product,
    baseNaverLink: z.string().url().max(500),
    startDate: ymdDateSchema,
    endDate: ymdDateSchema,
    dateSource: z.enum(["STORE", "INPUT"]),
    status: z.enum(SALES_ROUND_STATUSES),
    linkOrderCampaign: z.object({ id: opaqueIdSchema, name: z.string().max(300) }).strict().nullable(),
    otherLinkedCampaigns: z
      .array(
        z
          .object({ id: z.string(), name: z.string().max(200).nullable(), startDate: ymdDateSchema, endDate: ymdDateSchema })
          .strict(),
      )
      .max(MAX_SALES_GROUP_ROUND_OTHER_LINKED),
    memo: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export const createSalesCampaignGroupRoundArgsSchema =
  salesCampaignGroupRoundArgsObjectSchema.superRefine(refineSalesRoundPeriod);

export type CreateSalesCampaignGroupRoundArgs = z.infer<typeof createSalesCampaignGroupRoundArgsSchema>;

export const createActionProposalInputSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("add_entity_memo"),
      entityType: z.enum(["PARTNER", "SELLER", "DEAL", "CAMPAIGN"]),
      entityId: opaqueIdSchema,
      content: z.string().trim().min(1).max(4_000),
    })
    .strict(),
  z
    .object({
      action: z.literal("change_deal_status"),
      dealId: opaqueIdSchema,
      newStatus: z.enum([
        "SOURCING",
        "NEGOTIATING",
        "SAMPLE_TESTING",
        "CONFIRMED",
        "ARCHIVED",
        "DROPPED",
      ]),
    })
    .strict(),
  z
    .object({
      action: z.literal("confirm_settlement"),
      campaignId: opaqueIdSchema,
      // 정본은 `settlement-status.ts` 의 `SETTLEMENT_TARGETS` 다 — hermes 가 이 파일의 **글자**를 대조하므로 배열을
      // 펼쳐 둔다(write-executor 테스트가 정본과 같은지 강제한다). 자사몰 공급사 지급 = supplierPayout(오너 결정 2026-11-28).
      target: z.enum(["deposit", "payout", "supplierPayout"]),
      // 오너가 말한 지급일·입금일(KST 달력 날짜). 미래 날짜는 실행 시점에 거부된다.
      completedOn: ymdDateSchema.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("create_partner"),
      // 새로 만들 거래처는 두 액션에서 **같은 칸 이름·같은 모양**(`partner`)으로 받는다.
      // 라우터가 기억할 규칙이 하나로 줄어든다 — 거래처를 만드는 자리는 언제나 `partner` 다.
      partner: newPartnerInputSchema,
      contacts: z.array(partnerContactInputSchema).max(MAX_PARTNER_CONTACTS).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("create_deal"),
      partnerId: opaqueIdSchema.optional(),
      partner: newPartnerInputSchema.optional(),
      mainDeal: mainDealInputSchema,
      optionDeals: z.array(optionDealInputSchema).max(MAX_OPTION_DEALS).optional(),
    })
    .strict()
    .superRefine((value, context) => {
      // 딜은 거래처 없이 서지 않는다 — 정본 `createDealSchema.partnerId` 가 필수이고
      // (`src/lib/validations/deal.ts`), 거래처 없는 딜은 어느 화면에도 안 걸린다.
      // 그래서 "둘 중 정확히 하나"다: 이미 있는 거래처면 `partnerId`, 이번에 새로
      // 만들 거래처면 `partner`. 둘 다 없으면 여기서 막고 **무엇이 없는지 말해** 준다
      // — 라우터가 거래처 정보를 먼저 받아오게 하려는 것이 이 메시지의 목적이다
      // (오너 결정 2026-09-10).
      if (Boolean(value.partnerId) === Boolean(value.partner)) {
        context.addIssue({
          code: "custom",
          path: ["partnerId"],
          message:
            "거래처를 정확히 하나로 지정해야 한다: 이미 등록된 거래처는 partnerId, " +
            "새로 만들 거래처는 partner. 둘 다 없으면 거래처 정보를 먼저 받아야 한다.",
        });
      }
    }),
  // ⚠️ 새 액션은 **끝에 붙인다** — 파이썬 미러가 `action: z.literal(...)` 의 글자 순서를 대조한다.
  z
    .object({
      action: z.literal("update_settlement_amount"),
      ...updateSettlementAmountInputSchema.shape,
    })
    .strict()
    .superRefine(refineSettlementAmountSign),
  z
    .object({
      action: z.literal("update_record"),
      ...updateRecordInputSchema.shape,
    })
    .strict()
    .superRefine(refineRecordUpdate),
  z
    .object({
      action: z.literal("upsert_product_mappings"),
      ...upsertProductMappingsRequestSchema.shape,
    })
    .strict()
    .superRefine(refineDistinctMappingOptionNames),
  z
    .object({
      action: z.literal("add_campaign_items"),
      ...addCampaignItemsRequestSchema.shape,
    })
    .strict()
    .superRefine(refineCampaignItems),
  z
    .object({
      action: z.literal("create_order_campaign"),
      ...createOrderCampaignRequestSchema.shape,
    })
    .strict()
    .superRefine(refineOrderCampaignProductTarget),
  z
    .object({
      action: z.literal("create_sales_campaign_round"),
      ...createSalesCampaignRoundRequestSchema.shape,
    })
    .strict()
    .superRefine(refineSalesCampaignRoundRequest),
  z
    .object({
      action: z.literal("create_sales_campaign_group_round"),
      ...createSalesCampaignGroupRoundRequestSchema.shape,
    })
    .strict()
    .superRefine(refineSalesCampaignGroupRoundRequest),
  z
    .object({
      action: z.literal("update_campaign_items"),
      ...updateCampaignItemsRequestSchema.shape,
    })
    .strict()
    .superRefine(refineCampaignItemUpdateRequest),
]);

/**
 * 봇이 올린 기안 하나의 **현재 상태**를 읽는다. 기안은 오너가 CRM 화면에서 승인하는데
 * 그 결과가 봇에게 돌아올 길이 없어서, 봇이 "올렸다"까지만 보고하고 멈췄다(2026-09-10).
 * 봇이 이 조회로 결정(완료·실패·반려)을 확인해 같은 스레드로 결과를 전하고, 거래처가
 * 만들어졌으면 그 **정확한 id**(`executedRefId`)로 이어지는 딜 기안을 올린다.
 *
 * ⛔ 실행기는 봇이 올린 기안(`createdBy = AGENT_WORKER`)만 돌려준다 — 사람이 올린 기안은
 *    id 를 알아도 읽지 못한다. 이 조회가 필요한 범위는 봇 자신의 기안뿐이다.
 */
const getActionProposalInputSchema = z
  .object({
    proposalId: opaqueIdSchema,
  })
  .strict();

/**
 * 정산 리포트(§3-E, 2026-09-22) — 웹 어시스턴트 도구 `getSettlementReportTool` 의 입력을
 * 그대로 옮긴 모양. 월·연도 형식은 도구도 다시 검사하지만, 파이썬 미러가 같은 정규식을
 * 들고 있어야 슬랙에서 잘못된 값이 소켓까지 오지 않는다.
 */
const settlementReportInputSchema = z
  .object({
    month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
    year: z.string().regex(/^\d{4}$/).optional(),
    sellerName: z.string().trim().min(1).max(80).optional(),
    statusFilter: z.enum(["SETTLEMENT_IN_PROGRESS", "COMPLETED", "ALL"]).optional(),
  })
  .strict();

/** 두 ISO 시각의 선후를 **시각으로** 비교한다 — 문자열 비교는 오프셋이 다르면 틀린다. */
function refineSinceBeforeUntil(
  value: { since?: string; until?: string },
  context: z.RefinementCtx,
): void {
  if (value.since && value.until && Date.parse(value.since) > Date.parse(value.until)) {
    context.addIssue({ code: "custom", path: ["until"], message: "since must not be later than until" });
  }
}

/** `get_store_status` 클레임 목록의 상한·기본값. 파이썬 미러가 같은 숫자를 들고 있어야 한다. */
export const MAX_STORE_STATUS_CLAIMS = 50;
export const DEFAULT_STORE_STATUS_CLAIMS = 20;

/**
 * 네이버 스토어 전체 현황(Phase 3 ②, 2026-10-09). 신규·발송대기 건수와 진행 중 취소·반품·교환
 * 클레임을 **저장된 스냅샷**에서 읽는다 — 네이버를 부르지 않으므로 실시간이 아니다(결과에 마지막
 * 동기화 시각이 실린다). `since` 는 **주문 건수의 창에만** 걸린다(비우면 30일). 클레임은 언제나
 * 주문 관리 「반품/교환」과 같은 30일 창(`CLAIM_WINDOW_DAYS`)이다 — 오래된 주문의 새 클레임이
 * `since` 때문에 빠지지 않게 하려는 것이다.
 */
const storeStatusInputSchema = z
  .object({
    claimsLimit: z.number().int().min(1).max(MAX_STORE_STATUS_CLAIMS).optional(),
    since: isoDateSchema.optional(),
  })
  .strict();

/** 수집이 켜진(화이트리스트) 카톡 방 목록(Phase 3 ⑧). 입력은 없다. */
const listWorkRecordRoomsInputSchema = z.object({}).strict();

/** 카톡 방 키의 글자 규칙(카톡 내부 방 번호, 또는 `TXT:` + 해시). 실행기도 같은 규칙으로 거른다. */
export const ROOM_KEY_PATTERN = /^[A-Za-z0-9:_-]{1,128}$/;

/** `get_work_records` 의 행 상한·기본값. */
export const MAX_WORK_RECORDS_LIMIT = 200;
export const DEFAULT_WORK_RECORDS_LIMIT = 100;

/**
 * 카톡 방 하나의 업무 기록(Phase 3 ⑧). `roomKey` 는 `list_work_record_rooms` 가 돌려준 값이어야
 * 하고, 화이트리스트(수집 중인 방) 밖이면 실행기가 거부한다 — 여기 글자 규칙은 그 앞의 모양
 * 검사일 뿐이다(카톡 내부 방 번호, 또는 `TXT:` + 해시).
 *
 * 📄 페이지 넘김: 결과의 `nextSince` 를 다음 조회의 `since` 로 넣는다. `since` 는 **포함** 비교라
 *    보낸 시각이 똑같은 기록은 두 페이지에 걸쳐 다시 나올 수 있다 — 받는 쪽이 (시각+본문) 으로 중복을 거른다.
 */
const workRecordsInputSchema = z
  .object({
    roomKey: z.string().trim().regex(ROOM_KEY_PATTERN),
    since: isoDateSchema,
    until: isoDateSchema.optional(),
    limit: z.number().int().min(1).max(MAX_WORK_RECORDS_LIMIT).optional(),
  })
  .strict()
  .superRefine(refineSinceBeforeUntil);

/** `get_tax_invoice_status` 목록 상한 — 파이썬 미러가 같은 숫자를 들 필요는 없다(입력이 아니라 출력 상한). */
export const MAX_TAX_INVOICE_PENDING_ROWS = 30;
export const MAX_TAX_INVOICE_AUTO_CONFIRMED_ROWS = 20;

/**
 * 세금계산서 발행 대조 현황(2026-10-14). 세 가지를 한 번에 돌려준다 — 발행 자동 확정 크론
 * (`tax-invoice-issue-confirm`)의 마지막 실행 결과, 정산 「세무 처리」 보드의 남은 의무, 보드가
 * 보여 주는 최근 자동 확정. `month` 는 보드 응답의 `month` 칸에만 실린다 — 세금계산서 보드는
 * 캠페인 **상태 축**이라 달로 거르지 않는다(`buildTaxInvoiceWorkBoard`). 비우면 이번 KST 달.
 */
const taxInvoiceStatusInputSchema = z
  .object({
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  })
  .strict();

/** `get_order_campaign_mappings` 의 이름 검색 상한 — 출력 상한이라 파이썬 미러가 같은 숫자를 들 필요는 없다. */
export const MAX_ORDER_CAMPAIGN_MATCHES = 10;

/**
 * 주문캠페인 하나(또는 이름 검색 결과)와 그 상품 매핑을 읽는다(2026-10-15). 봇이 매핑 변경 기안을
 * 올리기 전에 지금 값을 보는 조회다. `orderCampaignId` 와 `query`(이름 부분 일치) 중 **정확히
 * 하나**만 받는다 — 둘 다 주면 어느 쪽을 믿었는지 결과로 알 수 없다.
 */
const orderCampaignMappingsInputSchema = z
  .object({
    orderCampaignId: opaqueIdSchema.optional(),
    query: z.string().trim().min(1).max(160).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (Boolean(value.orderCampaignId) === Boolean(value.query)) {
      context.addIssue({
        code: "custom",
        path: ["orderCampaignId"],
        message: "orderCampaignId 와 query 중 정확히 하나를 넣어야 한다.",
      });
    }
  });

/**
 * 봇 상품 매핑 — 손 작업 그대로(오너 확정 2026-10-16, 설계 정본 `docs/private/plans/2026-10-16-bot-product-mapping-simplify.md`).
 * 오너의 손 작업은 「캠페인 설정 창의 스토어 옵션 줄(네이버 등록 옵션)에 코드표의 상품코드를 붙여넣기」이고, 봇은
 * 그것을 대신한다. 두 작업 모두 **CRM 앱의 봇 내부 창구**가 앱 권한으로 실행한다(`src/lib/agent-internal/`) —
 * 봇 작업 실행기는 네이버 열쇠도 매핑 쓰기 권한도 없다(오너 결정 2026-10-16 방식 A).
 *
 * - `get_store_product_options`: 그 캠페인의 네이버 등록 옵션 + 옵션별 지금 매핑 값.
 * - `apply_product_mappings`: 옵션 줄의 상품코드·가격을 **승인대기 기안**으로 남긴다(오너 결정 2026-11-14 — 다른
 *   기안과 같은 승인 절차, 결재함 또는 슬랙 카드로 승인·반려. 종전 「응」 = 즉시 저장은 폐기). `optionName` 은 반드시 네이버 등록 옵션 글자여야
 *   하고, 아닌 줄은 창구가 그 줄만 `NOT_A_STORE_OPTION` 으로 돌려준다(코드표 이름이 매핑 줄의 키가 되는 길을
 *   서버가 막는다 — 봇을 믿지 않는다). 상품명 칸은 받지 않는다: 새 줄의 상품명은 창구가 스토어 값으로 채운다.
 */
const storeProductOptionsInputSchema = z
  .object({
    orderCampaignId: opaqueIdSchema,
  })
  .strict();

export const applyProductMappingRowSchema = productMappingRowRequestSchema.omit({ productName: true }).strict();

export type ApplyProductMappingRow = z.infer<typeof applyProductMappingRowSchema>;

export const applyProductMappingsInputSchema = z
  .object({
    orderCampaignId: opaqueIdSchema,
    mappings: z.array(applyProductMappingRowSchema).min(1).max(MAX_PRODUCT_MAPPING_ROWS),
  })
  .strict()
  .superRefine(refineDistinctMappingOptionNames);

/**
 * 판매캠페인 품목 조회(`get_campaign_items`, 2026-10-27 · T-271) — 봇이 `add_campaign_items` 기안을 올리기 전에 대상
 * 판매캠페인, 그 상위 판매 조건, 판매 조건 밑 하위품목, 각 하위품목이 이미 품목에 있는지를 본다. `campaignId` 로 하나를
 * 집거나, `query`(판매 조건 이름·셀러 이름 일부)로 최근 캠페인 몇 건을 찾는다. 공백으로 나뉜 여러 낱말은 낱말마다 판매
 * 조건 이름 또는 셀러 이름·별칭 중 하나에 들어 있어야 맞는다(`campaign-items.ts`).
 */
const campaignItemsInputSchema = z
  .object({
    campaignId: opaqueIdSchema.optional(),
    query: z.string().trim().min(1).max(160).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (Boolean(value.campaignId) === Boolean(value.query)) {
      context.addIssue({
        code: "custom",
        path: ["campaignId"],
        message: "campaignId 와 query 중 정확히 하나를 넣어야 한다.",
      });
    }
  });

/**
 * 정산 메일 대조(`get_settlement_reconciliation`, 2026-11-23 v1) — 판매캠페인 하나의 브랜드 정산 메일 첨부(「피벗」
 * 시트의 옵션명·수량)를 그 캠페인 품목 줄 수량·매핑과 옵션 단위로 대조한다. 실행 주체는 CRM 앱 봇 내부 창구다(워커에
 * 메일 자격증명이 없다). 결과 첫 줄 하나가 봇이 받는 전부다(`formatReconFirstLine`). 아무것도 고치지 않는다 — 빠진
 * 품목 줄·매핑은 `add_campaign_items` → 승인 뒤 `apply_product_mappings` 기안으로 넣는다.
 */
const settlementReconciliationInputSchema = z
  .object({
    campaignId: opaqueIdSchema,
  })
  .strict();

/**
 * 캠페인 브리핑·회고 글(`get_campaign_brief`, 2026-12-28) — 자동 슬랙 알림과 같은 글을 지금 값으로 만들어 준다. 전원
 * 판매가 끝난 캠페인은 회고, 그 밖은 브리핑이다(묶음 멤버를 넣으면 묶음 전체). 실행 주체는 CRM 앱 봇 내부 창구이고
 * 읽기만 한다.
 */
const campaignBriefInputSchema = z
  .object({
    campaignId: opaqueIdSchema,
  })
  .strict();

const operationInputSchemas = {
  search_deals: searchDealsInputSchema,
  get_pipeline_status: pipelineStatusInputSchema,
  get_order_snapshot: orderSnapshotInputSchema,
  get_campaign_financials: campaignFinancialsInputSchema,
  create_action_proposal: createActionProposalInputSchema,
  search_partners: searchPartnersInputSchema,
  get_action_proposal: getActionProposalInputSchema,
  get_settlement_report: settlementReportInputSchema,
  get_store_status: storeStatusInputSchema,
  list_work_record_rooms: listWorkRecordRoomsInputSchema,
  get_work_records: workRecordsInputSchema,
  get_tax_invoice_status: taxInvoiceStatusInputSchema,
  get_order_campaign_mappings: orderCampaignMappingsInputSchema,
  get_store_product_options: storeProductOptionsInputSchema,
  apply_product_mappings: applyProductMappingsInputSchema,
  get_campaign_items: campaignItemsInputSchema,
  get_settlement_reconciliation: settlementReconciliationInputSchema,
  search_sellers: searchSellersInputSchema,
  get_campaign_brief: campaignBriefInputSchema,
};

const secretLikeInputKey = /(?:api[_-]?key|authorization|credential|password|secret|token)/i;

/**
 * `input` 안의 **모든** 키를 경로와 함께 훑는다. 중첩 한 단(`jobInputValueSchema`)을
 * 열면서 함께 깊어져야 하는 검사다 — 최상위 키만 보던 때 그대로 두면
 * `input.partner.password` 가 그냥 통과한다.
 */
function* inputKeyPaths(
  value: unknown,
  path: readonly (string | number)[] = []
): Generator<{ readonly key: string; readonly path: readonly (string | number)[] }> {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      yield* inputKeyPaths(item, [...path, index]);
    }
    return;
  }
  if (value === null || typeof value !== "object") {
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    yield { key, path: [...path, key] };
    yield* inputKeyPaths(item, [...path, key]);
  }
}

/**
 * 슬랙 원문의 위치 — 브리지가 처리한 요청 메시지 하나를 가리킨다(Phase 2, 2026-10-09).
 * 기안 INSERT 때 `ActionProposal.sourceRef = { slack: <이 값> }` 로 그대로 복사된다.
 *
 * ⚠️ **자기 신고 값이다.** 작업 통로는 같은 계정의 아무 프로그램이나 쓸 수 있으므로 이 값의
 *    존재 자체는 아무것도 증명하지 않는다. 이 값은 "어느 메시지를 대조하라"는 **좌표**일 뿐이고,
 *    믿을지는 그 메시지를 슬랙에서 직접 읽어 대조하는 쪽(CRM 앱)이 정한다.
 * 🔎 글자 규칙은 일부러 ASCII 클래스만 쓴다(`\d` 대신 `[0-9]`) — 파이썬 미러의 `\d` 는
 *    유니코드 숫자를 받으므로 양쪽 철자를 같은 뜻으로 맞춰 두려는 것이다.
 *    - channelId: 공개(C)·비공개(G) 채널 id. DM(D)은 받지 않는다 — 브리지는 채널만 듣는다.
 *    - threadTs·messageTs: 슬랙 ts(`초.마이크로초`). 최상위 글이면 둘이 같다(브리지가 그렇게 채운다).
 *    - rid: 요청 블록의 ULID — 브리지 `protocol.py` 의 `ULID_PATTERN` 과 같은 규칙.
 */
export const AgentJobSlackOriginSchema = z
  .object({
    channelId: z.string().regex(/^[CG][A-Z0-9]{8,12}$/),
    threadTs: z.string().regex(/^[0-9]{10}\.[0-9]{6}$/),
    messageTs: z.string().regex(/^[0-9]{10}\.[0-9]{6}$/),
    rid: z.string().regex(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
  })
  .strict();

export type AgentJobSlackOrigin = z.infer<typeof AgentJobSlackOriginSchema>;

export const AgentJobPayloadSchema = z
  .object({
    schemaVersion: z.literal(1),
    taskType: AgentJobTaskTypeSchema,
    skill: z.string().trim().regex(/^[a-z][a-z0-9_-]{0,63}$/),
    operation: AgentJobOperationSchema,
    input: jobInputSchema,
    origin: z
      .object({
        source: z.literal("hermes_slack"),
        correlationId: opaqueIdSchema,
        requesterDigest: z.string().trim().min(1).max(128),
        threadDigest: z.string().trim().min(1).max(128),
        // 선택 칸 — 없는 작업(Hermes 일반 대화의 도구 호출 등)은 지금처럼 그대로 받는다.
        slack: AgentJobSlackOriginSchema.optional(),
      })
      .strict(),
  })
  .strict()
  .superRefine((value, context) => {
    for (const { key, path } of inputKeyPaths(value.input)) {
      if (secretLikeInputKey.test(key)) {
        context.addIssue({
          code: "custom",
          path: ["input", ...path],
          message: "secret-like input cannot be persisted in AgentJob",
        });
      }
    }

    const parsed = operationInputSchemas[value.operation].safeParse(value.input);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        context.addIssue({
          ...issue,
          path: ["input", ...issue.path],
        });
      }
    }
  });

export type AgentJobPayload = z.infer<typeof AgentJobPayloadSchema>;

/**
 * 작업 결과의 구조화 데이터 바이트 상한(UTF-8 JSON, 2026-10-16). 봇은 결과 요약(≤2000자, 라우터는 앞 200자)만으로는
 * 매핑 지금 값·스토어 옵션명을 옮겨 적을 수 없어, 조회 결과를 이 상한 안의 구조로 함께 받는다. 작업 결과 전체는
 * 여전히 `MAX_AGENT_JOB_JSON_BYTES` 안이어야 한다 — 실행기가 그 남은 자리와 이 상한 중 작은 쪽에 맞춘다.
 */
export const MAX_STRUCTURED_DATA_BYTES = 12 * 1024;

const structuredStoreOptionSchema = z
  .object({
    label: z.string(),
    productName: z.string().nullable(),
    optionName: z.string().nullable(),
    split: z.enum(["single", "none", "ambiguous"]),
    quantity: z.number(),
    mappingIndex: z.number().int().min(0).nullable(),
  })
  .strict();

const structuredMappingSchema = z
  .object({
    productName: z.string(),
    optionName: z.string(),
    brandCode: z.string(),
    price: z.number(),
    linkedToDeal: z.boolean(),
  })
  .strict();

/**
 * `get_order_campaign_mappings` 결과의 구조화 데이터 — 읽기 결과와 같은 모양에 캠페인별 `mappingsTruncated` 를 더했다.
 * 바이트 상한에 걸리면 뒤에서부터 스토어 옵션 → 매핑 → 캠페인 순으로 덜어 내고 해당 플래그와 최상위 `truncated` 를 켠다.
 */
export const orderCampaignMappingsStructuredDataSchema = z
  .object({
    kind: z.literal("order_campaign_mappings"),
    version: z.literal(1),
    campaigns: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          sellerName: z.string(),
          isActive: z.boolean(),
          startDate: z.string().nullable(),
          endDate: z.string().nullable(),
          salesCampaignIds: z.array(z.string()),
          mappings: z.array(structuredMappingSchema),
          mappingsTruncated: z.boolean(),
          storeOptions: z.array(structuredStoreOptionSchema),
          storeOptionsTruncated: z.boolean(),
          storeOptionsWindowTruncated: z.boolean(),
        })
        .strict(),
    ),
    truncated: z.boolean(),
  })
  .strict()
  .refine((value) => Buffer.byteLength(JSON.stringify(value), "utf8") <= MAX_STRUCTURED_DATA_BYTES, {
    message: `structuredData exceeds ${MAX_STRUCTURED_DATA_BYTES} bytes`,
  });

export type OrderCampaignMappingsStructuredData = z.infer<typeof orderCampaignMappingsStructuredDataSchema>;

function fitsStructuredDataBytes(value: unknown): boolean {
  return Buffer.byteLength(JSON.stringify(value), "utf8") <= MAX_STRUCTURED_DATA_BYTES;
}

const structuredOrderCampaignRefSchema = z.object({ id: z.string(), name: z.string() }).strict();

/**
 * `get_store_product_options` 결과 — 네이버 등록 옵션 줄마다 지금 매핑 값을 붙였다(옵션명 비교 키
 * `normalizeMappingOptionName`). 지금 매핑이 같은 옵션에 두 줄 이상이면 값 대신 `duplicateMappings` 를 켠다
 * (어느 줄인지 정할 수 없다 — 그 옵션은 저장이 거절된다). `mappingsNotInStore` = 지금 매핑 중 스토어 옵션에 없는 줄 수.
 * 잘라 내지 않는다 — 상한을 넘으면 작업이 실패한다(잘린 표로 짝짓기 금지).
 */
export const storeProductOptionsStructuredDataSchema = z
  .object({
    kind: z.literal("store_product_options"),
    version: z.literal(1),
    orderCampaign: structuredOrderCampaignRefSchema,
    channelProductNo: z.string(),
    productName: z.string(),
    options: z.array(
      z
        .object({
          optionName: z.string(),
          price: z.number(),
          currentBrandCode: z.string().nullable(),
          currentPrice: z.number().nullable(),
          duplicateMappings: z.boolean(),
        })
        .strict(),
    ),
    mappingsNotInStore: z.number().int().min(0),
  })
  .strict()
  .refine(fitsStructuredDataBytes, { message: `structuredData exceeds ${MAX_STRUCTURED_DATA_BYTES} bytes` });

export type StoreProductOptionsStructuredData = z.infer<typeof storeProductOptionsStructuredDataSchema>;

/**
 * 줄 단위 거절 사유. `NOT_A_STORE_OPTION` = 네이버 등록 옵션이 아님(코드표 이름 등).
 * `OPTION_NAME_TOO_LONG` = 스토어 옵션이지만 글자가 매핑 상한(`MAX_MAPPING_OPTION_NAME_CHARS`)을 넘어 봇이 저장할 수
 * 없음 — 그 줄은 캠페인 설정 창에서 넣는다(화면은 길이 제한이 없다).
 */
export const APPLY_ROW_REJECTION_CODES = ["NOT_A_STORE_OPTION", "OPTION_NAME_TOO_LONG"] as const;

/** 결과의 거절 줄 옵션명 상한 — 봇이 보낸 글자를 그대로 되돌리면 50줄 × 100자가 결과 상한(12KB)을 넘는다. */
export const MAX_REJECTED_OPTION_NAME_CHARS = 40;

/**
 * `apply_product_mappings` 결과. `proposalId` = 결재함에 남긴 승인대기 기안(바뀔 줄이 없으면 기안하지 않아 null).
 * `created`+`updated` = 승인되면 저장될 줄, `unchanged` = 이미 같은 값이라 그대로 둘 줄, `rejected` = 기안에서 뺀 줄.
 * (2026-11-14 부터 기안만 남긴다 — kind 이름 `product_mappings_applied` 는 봇과 공유한 계약 이름이라 유지한다.)
 */
export const productMappingsAppliedStructuredDataSchema = z
  .object({
    kind: z.literal("product_mappings_applied"),
    version: z.literal(1),
    orderCampaign: structuredOrderCampaignRefSchema,
    proposalId: z.string().nullable(),
    created: z.number().int().min(0),
    updated: z.number().int().min(0),
    unchanged: z.number().int().min(0),
    rejected: z.array(
      z.object({ optionName: z.string(), code: z.enum(APPLY_ROW_REJECTION_CODES) }).strict(),
    ),
  })
  .strict()
  .refine(fitsStructuredDataBytes, { message: `structuredData exceeds ${MAX_STRUCTURED_DATA_BYTES} bytes` });

export type ProductMappingsAppliedStructuredData = z.infer<typeof productMappingsAppliedStructuredDataSchema>;

export type AgentJobStructuredData =
  | OrderCampaignMappingsStructuredData
  | StoreProductOptionsStructuredData
  | ProductMappingsAppliedStructuredData;

export const AgentJobResultSchema = z
  .object({
    schemaVersion: z.literal(1),
    jobId: opaqueIdSchema,
    status: z.enum(["SUCCEEDED", "NEEDS_APPROVAL", "NEEDS_EXTERNAL_EXECUTOR", "FAILED_FINAL"]),
    route: AgentJobRouteSchema,
    modelUsed: z.string().trim().min(1).max(128),
    validationResult: z.enum(["pass", "fail", "not_validated"]),
    resultSummary: z.string().trim().min(1).max(MAX_RESULT_SUMMARY_CHARS),
    actionProposalId: opaqueIdSchema.nullable(),
    evidenceRefs: z.array(z.string().trim().min(1).max(256)).max(MAX_EVIDENCE_REFS),
    // 선택 칸 — get_order_campaign_mappings · get_store_product_options · apply_product_mappings 만 싣는다
    // (2026-10-16). 다른 작업은 칸 자체가 없다. 모양은 `kind` 로 가른다.
    structuredData: z
      .union([
        orderCampaignMappingsStructuredDataSchema,
        storeProductOptionsStructuredDataSchema,
        productMappingsAppliedStructuredDataSchema,
      ])
      .optional(),
  })
  .strict();

export type AgentJobResult = z.infer<typeof AgentJobResultSchema>;

const allowedTransitions: Record<AgentJobStatus, readonly AgentJobStatus[]> = {
  QUEUED: ["CLAIMED"],
  CLAIMED: ["RUNNING", "RESOURCE_DEFERRED", "FAILED_FINAL", "FAILED_SECURITY"],
  RUNNING: [
    "SUCCEEDED",
    "NEEDS_APPROVAL",
    "NEEDS_EXTERNAL_EXECUTOR",
    "FAILED_RETRYABLE",
    "FAILED_FINAL",
    "RESOURCE_DEFERRED",
    "FAILED_SECURITY",
  ],
  SUCCEEDED: [],
  NEEDS_APPROVAL: [],
  NEEDS_EXTERNAL_EXECUTOR: [],
  FAILED_RETRYABLE: [],
  FAILED_FINAL: [],
  RESOURCE_DEFERRED: [],
  FAILED_SECURITY: [],
};

export function isAgentJobTransitionAllowed(
  fromStatus: AgentJobStatus,
  toStatus: AgentJobStatus,
): boolean {
  return allowedTransitions[fromStatus].some((candidate) => candidate === toStatus);
}

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(",")}]`;
  }

  return `{${Object.entries(value)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, nestedValue]) => `${JSON.stringify(key)}:${canonicalize(nestedValue)}`)
    .join(",")}}`;
}

/**
 * 같은 요청자가 같은 입력을 10분 안에 다시 내면 같은 작업으로 접는다.
 *
 * 🔎 `origin.slack` 이 있으면 그 값도 키에 넣는다 — **있을 때만**. 이유:
 *    - 슬랙 위치가 있는 작업은 메시지 하나(rid)에 묶인다. 넣지 않으면 서로 다른 두 요청이
 *      입력만 같다는 이유로 한 작업으로 접히고, 둘째 요청의 출처는 어디에도 남지 않은 채
 *      첫째 기안(첫째 rid 의 `sourceRef`)이 둘째 요청의 답이 된다.
 *    - 같은 rid 의 재제출(브리지 재시도)은 위치가 같으므로 여전히 한 작업으로 접힌다.
 *    - 슬랙 위치가 없는 작업은 키 재료가 한 글자도 바뀌지 않는다 — 이 칸을 들이기 전에
 *      만들어진 키와 그대로 같다(계약 테스트가 고정값으로 지킨다).
 */
export function createAgentJobIdempotencyKey(payload: AgentJobPayload, now: Date): string {
  const bucket = Math.floor(now.getTime() / AGENT_JOB_IDEMPOTENCY_BUCKET_MS);
  const parts: Array<string | number> = [
    payload.schemaVersion,
    payload.operation,
    canonicalize(payload.input),
    payload.origin.requesterDigest,
    bucket,
  ];
  if (payload.origin.slack) {
    parts.push(`slack:${canonicalize(payload.origin.slack)}`);
  }

  return createHash("sha256").update(parts.join("|")).digest("hex");
}

/** Serializes only Zod-validated payload/result data and enforces the durable queue byte cap. */
export function serializeAgentJobJson<T extends AgentJobPayload | AgentJobResult>(
  value: T,
  useSqlite: boolean,
): T | string {
  const serialized = JSON.stringify(value);
  if (Buffer.byteLength(serialized, "utf8") > MAX_AGENT_JOB_JSON_BYTES) {
    throw new Error(`AgentJob JSON exceeds ${MAX_AGENT_JOB_JSON_BYTES} bytes`);
  }
  return useSqlite ? serialized : value;
}
