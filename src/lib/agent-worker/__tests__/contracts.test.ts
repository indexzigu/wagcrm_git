import { describe, expect, it } from "vitest";
import { SETTLEMENT_AMOUNT_FIELD_LABELS } from "@/lib/settlement-amount-fields";
import { RECORD_ENTITY_LABELS } from "@/lib/record-update-labels";
import {
  AgentJobOperationSchema,
  AgentJobPayloadSchema,
  AgentJobRecordEntityTypeSchema,
  AgentJobResultSchema,
  MAX_AGENT_JOB_JSON_BYTES,
  MAX_MAPPING_OPTION_NAME_CHARS,
  MAX_MAPPING_PRODUCT_NAME_CHARS,
  MAX_PRODUCT_MAPPING_ROWS,
  MAX_RECORD_UPDATE_FIELDS,
  AgentJobSettlementAmountFieldSchema,
  MAX_RESULT_SUMMARY_CHARS,
  MAX_STORE_STATUS_CLAIMS,
  MAX_STRUCTURED_DATA_BYTES,
  orderCampaignMappingsStructuredDataSchema,
  MAX_WORK_RECORDS_LIMIT,
  createActionProposalInputSchema,
  createAgentJobIdempotencyKey,
  createOrderCampaignArgsSchema,
  createSalesCampaignRoundArgsSchema,
  createSalesCampaignGroupRoundArgsSchema,
  isAgentJobTransitionAllowed,
  serializeAgentJobJson,
  upsertProductMappingsArgsSchema,
  updateCampaignItemsArgsSchema,
  type AgentJobPayload,
} from "../contracts";

const payload = {
  schemaVersion: 1,
  taskType: "routine",
  skill: "pipeline_status",
  operation: "get_pipeline_status",
  input: {},
  origin: {
    source: "hermes_slack",
    correlationId: "correlation-1",
    requesterDigest: "requester-digest",
    threadDigest: "thread-digest",
  },
} as const;

describe("AgentJob contracts", () => {
  it("accepts the bounded structured payload and produces a stable 10-minute idempotency key", () => {
    expect(AgentJobPayloadSchema.parse(payload)).toEqual(payload);

    const first = createAgentJobIdempotencyKey(payload, new Date("2026-09-02T00:01:00.000Z"));
    const sameBucket = createAgentJobIdempotencyKey(payload, new Date("2026-09-02T00:09:59.000Z"));
    expect(first).toBe(sameBucket);
  });

  it("rejects secret-like structured input instead of accepting it into the durable queue", () => {
    expect(
      AgentJobPayloadSchema.safeParse({
        ...payload,
        input: { apiToken: "not-for-storage" },
      }).success,
    ).toBe(false);
  });

  // 봉투가 깊이 2로 열리면서 시크릿 검사도 재귀(`inputKeyPaths`)로 함께 깊어졌다.
  // 최상위만 보던 검사를 그대로 두고 봉투만 열면 `input.partner.password` 가 통과한다.
  //
  // ⚠️ `success === false` 만 보면 이 테스트는 **헛돈다.** 모든 operation 스키마가
  // `.strict()` 라 시크릿 유사 키는 「모르는 칸」으로도 거부되기 때문에, 재귀 검사를
  // 통째로 지워도 초록으로 남는다. 그래서 거부됐다는 사실이 아니라 **그 경로에서 시크릿
  // 사유로 거부됐는지**를 짚는다. 배열 분기는 재귀에서 가장 빠뜨리기 쉬운 갈래라 따로 센다.
  it.each([
    [
      "중첩 객체 안",
      "create_action_proposal",
      { action: "create_partner", partner: { name: "테스트", type: "BRAND", password: "x" } },
      "input.partner.password",
    ],
    [
      "배열 안 객체",
      "create_action_proposal",
      {
        action: "create_partner",
        partner: { name: "테스트", type: "BRAND" },
        contacts: [{ name: "담당", api_key: "x" }],
      },
      "input.contacts.0.api_key",
    ],
    [
      "배열 안 객체(다른 operation)",
      "search_deals",
      { query: [{ authorization: "Bearer x" }] },
      "input.query.0.authorization",
    ],
  ])("flags a secret-like key nested %s at its own path", (_label, operation, input, path) => {
    const result = AgentJobPayloadSchema.safeParse({ ...payload, operation, input });
    expect(result.success).toBe(false);
    const secretIssues = result.success
      ? []
      : result.error.issues.filter((issue) => issue.message.includes("secret-like"));
    expect(secretIssues.map((issue) => issue.path.join("."))).toContain(path);
  });

  it("caps durable result summaries and evidence references", () => {
    expect(
      AgentJobResultSchema.safeParse({
        schemaVersion: 1,
        jobId: "job-1",
        status: "SUCCEEDED",
        route: "gemini",
        modelUsed: "gemini",
        validationResult: "pass",
        resultSummary: "x".repeat(MAX_RESULT_SUMMARY_CHARS + 1),
        actionProposalId: null,
        evidenceRefs: Array.from({ length: 11 }, (_, index) => `evidence-${index}`),
      }).success,
    ).toBe(false);
  });

  describe("structuredData (get_order_campaign_mappings only, 2026-10-16)", () => {
    const baseResult = {
      schemaVersion: 1,
      jobId: "job-1",
      status: "SUCCEEDED",
      route: "python",
      modelUsed: "none",
      validationResult: "pass",
      resultSummary: "get_order_campaign_mappings campaigns=1 first=oc-1 name=[샘플 공구] 테스트 기획전",
      actionProposalId: null,
      evidenceRefs: ["oc-1"],
    } as const;
    const campaign = {
      id: "oc-1",
      name: "[샘플 공구] 테스트 기획전",
      sellerName: "샘플셀러",
      isActive: true,
      startDate: "2026-10-01T00:00:00.000Z",
      endDate: null,
      salesCampaignIds: ["sc-1"],
      mappings: [{ productName: "샘플 상품", optionName: "1개", brandCode: "TC000101", price: 15000, linkedToDeal: false }],
      mappingsTruncated: false,
      storeOptions: [
        { label: "샘플 상품 · 1개", productName: "샘플 상품", optionName: "1개", split: "single", quantity: 3, mappingIndex: 0 },
        { label: "단독 옵션", productName: null, optionName: "단독 옵션", split: "none", quantity: 1, mappingIndex: null },
      ],
      storeOptionsTruncated: false,
      storeOptionsWindowTruncated: false,
    };
    const structured = { kind: "order_campaign_mappings", version: 1, campaigns: [campaign], truncated: false };

    it("caps structuredData at 12KB of UTF-8 JSON", () => {
      expect(MAX_STRUCTURED_DATA_BYTES).toBe(12 * 1024);
    });

    it("keeps results without structuredData valid (every other operation)", () => {
      expect(AgentJobResultSchema.safeParse(baseResult).success).toBe(true);
    });

    it("accepts the typed order_campaign_mappings shape and round-trips it unchanged", () => {
      const parsed = AgentJobResultSchema.parse({ ...baseResult, structuredData: structured });
      expect(parsed.structuredData).toEqual(structured);
      expect(orderCampaignMappingsStructuredDataSchema.safeParse(structured).success).toBe(true);
    });

    it.each([
      ["unknown kind", { ...structured, kind: "something_else" }],
      ["other version", { ...structured, version: 2 }],
      ["unknown key", { ...structured, extra: 1 }],
      ["bad split", { ...structured, campaigns: [{ ...campaign, storeOptions: [{ ...campaign.storeOptions[0], split: "maybe" }] }] }],
      ["free-form value", { anything: "goes" }],
    ])("rejects %s", (_label, value) => {
      expect(AgentJobResultSchema.safeParse({ ...baseResult, structuredData: value }).success).toBe(false);
    });

    it("rejects structuredData over the byte cap", () => {
      const big = {
        ...structured,
        campaigns: [
          {
            ...campaign,
            storeOptions: Array.from({ length: 100 }, (_, index) => ({
              label: `${"가".repeat(40)} · ${index}`,
              productName: "가".repeat(40),
              optionName: String(index),
              split: "single",
              quantity: 1,
              mappingIndex: null,
            })),
          },
        ],
      };
      expect(Buffer.byteLength(JSON.stringify(big), "utf8")).toBeGreaterThan(MAX_STRUCTURED_DATA_BYTES);
      expect(AgentJobResultSchema.safeParse({ ...baseResult, structuredData: big }).success).toBe(false);
    });
  });

  it("allows only the locked AgentJob state transitions", () => {
    expect(isAgentJobTransitionAllowed("QUEUED", "CLAIMED")).toBe(true);
    expect(isAgentJobTransitionAllowed("RUNNING", "QUEUED")).toBe(false);
    expect(isAgentJobTransitionAllowed("CLAIMED", "FAILED_SECURITY")).toBe(true);
    expect(isAgentJobTransitionAllowed("RUNNING", "FAILED_SECURITY")).toBe(true);
    expect(isAgentJobTransitionAllowed("SUCCEEDED", "QUEUED")).toBe(false);
    expect(isAgentJobTransitionAllowed("NEEDS_EXTERNAL_EXECUTOR", "RUNNING")).toBe(false);
  });

  it("uses bounded JSON text for the SQLite mirror without changing the payload shape", () => {
    expect(serializeAgentJobJson(payload, true)).toBe(JSON.stringify(payload));
  });
});

describe("get_settlement_report input (spec §3-E)", () => {
  const base = {
    schemaVersion: 1,
    taskType: "deterministic",
    skill: "none",
    origin: { source: "hermes_slack", correlationId: "c-1", requesterDigest: "r", threadDigest: "t" },
  } as const;

  // 파이썬 미러가 글자 순서를 대조하므로 새 operation 은 끝에만 붙는다 — 정산 리포트 **뒤**에는
  // Phase 3 ②⑧(2026-10-09)의 세 읽기, 세금계산서 대조(2026-10-14), 주문캠페인 매핑 조회(2026-10-15),
  // 봇 상품 매핑 2종(2026-10-16)만 있어야 한다.
  it("keeps its place in the enum; only later operations are appended after it (python mirror compares literal order)", () => {
    const options = AgentJobOperationSchema.options;
    expect(options.slice(options.indexOf("get_settlement_report"))).toEqual([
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
  });

  it.each([
    [{}],
    [{ month: "2026-09" }],
    [{ year: "2026", statusFilter: "COMPLETED" }],
    [{ sellerName: "홍" }],
  ])("accepts %j", (input) => {
    expect(AgentJobPayloadSchema.safeParse({ ...base, operation: "get_settlement_report", input }).success).toBe(true);
  });

  it.each([
    [{ month: "2026-9" }],
    [{ year: "26" }],
    [{ statusFilter: "PAID" }],
    [{ extra: "x" }],
    [{ sellerName: "" }],
  ])("rejects %j", (input) => {
    expect(AgentJobPayloadSchema.safeParse({ ...base, operation: "get_settlement_report", input }).success).toBe(false);
  });
});

describe("create_action_proposal — update_settlement_amount (정산 금액 수정)", () => {
  const base = {
    schemaVersion: 1,
    taskType: "deterministic",
    skill: "none",
    operation: "create_action_proposal",
    origin: { source: "hermes_slack", correlationId: "c-1", requesterDigest: "r", threadDigest: "t" },
  } as const;
  const valid = {
    action: "update_settlement_amount",
    campaignId: "camp-1",
    field: "settlementSales",
    expectedCurrentKrw: 1_200_000,
    newAmountKrw: 1_350_000,
  } as const;
  const accepts = (input: Record<string, unknown>) =>
    AgentJobPayloadSchema.safeParse({ ...base, input }).success;

  it("sits right before update_record in the union (new actions are appended at the end)", () => {
    const actions = createActionProposalInputSchema.options.map((option) => option.shape.action.value);
    expect(actions.slice(-8)).toEqual([
      "update_settlement_amount",
      "update_record",
      "upsert_product_mappings",
      "add_campaign_items",
      "create_order_campaign",
      "create_sales_campaign_round",
      "create_sales_campaign_group_round",
      "update_campaign_items",
    ]);
  });

  it("field enum matches the screen-label table key for key, in order", () => {
    expect([...AgentJobSettlementAmountFieldSchema.options]).toEqual(Object.keys(SETTLEMENT_AMOUNT_FIELD_LABELS));
  });

  it.each([
    ["기본", valid],
    ["현재 값이 비어 있음(null)", { ...valid, field: "settlementGoodsCost", expectedCurrentKrw: null, newAmountKrw: 0 }],
    ["메모 포함", { ...valid, memo: "10월 정산매출 정정" }],
    ["운영 비용 음수", { ...valid, field: "operatingExpense", expectedCurrentKrw: 0, newAmountKrw: -999_999_999 }],
    ["기타 비용 음수", { ...valid, field: "miscExpense", expectedCurrentKrw: -5_000, newAmountKrw: -1 }],
    ["상한 그대로", { ...valid, field: "actualSales", newAmountKrw: 999_999_999_999 }],
  ])("accepts %s", (_label, input) => {
    expect(accepts(input)).toBe(true);
  });

  it.each([
    ["파생 칸(영업이익)", { ...valid, field: "operatingProfit" }],
    ["모르는 칸 이름", { ...valid, field: "settlement_sales" }],
    ["음수 불가 칸의 음수", { ...valid, field: "settlementSales", newAmountKrw: -1 }],
    ["물품대금 음수", { ...valid, field: "settlementGoodsCost", newAmountKrw: -1 }],
    ["운영 비용 하한 밖", { ...valid, field: "operatingExpense", newAmountKrw: -1_000_000_000 }],
    ["기타 비용 상한 밖(±999,999,999)", { ...valid, field: "miscExpense", newAmountKrw: 1_000_000_000 }],
    ["전체 상한 밖", { ...valid, newAmountKrw: 1_000_000_000_000 }],
    ["현재 값 범위 밖", { ...valid, expectedCurrentKrw: 1_000_000_000_000 }],
    ["정수 아님", { ...valid, newAmountKrw: 1.5 }],
    ["숫자 문자열", { ...valid, newAmountKrw: "1350000" }],
    ["현재 값 누락", { action: "update_settlement_amount", campaignId: "camp-1", field: "settlementSales", newAmountKrw: 1 }],
    ["새 값 누락", { action: "update_settlement_amount", campaignId: "camp-1", field: "settlementSales", expectedCurrentKrw: 1 }],
    ["빈 캠페인 id", { ...valid, campaignId: "  " }],
    ["모르는 칸 추가", { ...valid, extra: "x" }],
    ["빈 메모", { ...valid, memo: "   " }],
    ["메모 500자 초과", { ...valid, memo: "가".repeat(501) }],
  ])("rejects %s", (_label, input) => {
    expect(accepts(input as Record<string, unknown>)).toBe(false);
  });
});

// Phase 2 묶음 A(2026-10-09): 작업 출처에 슬랙 위치를 선택 칸으로 싣는다. 이 칸은 기안의
// `sourceRef` 로 복사되고, CRM 이 슬랙 원문을 직접 읽어 대조할 **좌표**가 된다.
describe("origin.slack — 슬랙 원문 위치(선택 칸)", () => {
  const slack = {
    channelId: "C0ABCDEFGHI",
    threadTs: "1760000000.000100",
    messageTs: "1760000000.000200",
    rid: "01JABCDEFGHJKMNPQRSTVWXYZ0",
  } as const;
  const withSlack = (value: unknown) => ({ ...payload, origin: { ...payload.origin, slack: value } });
  const at = new Date("2026-09-02T00:01:00.000Z");

  it("accepts a job without slack exactly as before (backward compatible)", () => {
    expect(AgentJobPayloadSchema.parse(payload)).toEqual(payload);
  });

  it("accepts a job carrying a well-formed slack location and keeps it verbatim", () => {
    const parsed = AgentJobPayloadSchema.parse(withSlack(slack));
    expect(parsed.origin.slack).toEqual(slack);
  });

  it("accepts a private-channel id and a top-level message (threadTs = messageTs)", () => {
    expect(
      AgentJobPayloadSchema.safeParse(withSlack({ ...slack, channelId: "G01234567", threadTs: slack.messageTs })).success,
    ).toBe(true);
  });

  it.each([
    ["DM 채널", { ...slack, channelId: "D0ABCDEFGHI" }],
    ["소문자 채널", { ...slack, channelId: "c0abcdefghi" }],
    ["짧은 채널", { ...slack, channelId: "C0ABC" }],
    ["ts 소수점 없음", { ...slack, messageTs: "1760000000000200" }],
    ["ts 자리수 틀림", { ...slack, threadTs: "1760000000.0001" }],
    ["ts 전각 숫자", { ...slack, messageTs: "１760000000.000200" }],
    ["ts 앞뒤 공백", { ...slack, messageTs: " 1760000000.000200" }],
    ["rid 길이 25", { ...slack, rid: slack.rid.slice(0, 25) }],
    ["rid 첫 글자 8 이상", { ...slack, rid: `8${slack.rid.slice(1)}` }],
    ["rid 에 I·L·O·U", { ...slack, rid: `${slack.rid.slice(0, 25)}U` }],
    ["rid 소문자", { ...slack, rid: slack.rid.toLowerCase() }],
    ["rid 끝 줄바꿈", { ...slack, rid: `${slack.rid}\n` }],
    ["칸 누락(rid)", { channelId: slack.channelId, threadTs: slack.threadTs, messageTs: slack.messageTs }],
    ["모르는 칸 추가", { ...slack, userId: "U0ABCDEFGHI" }],
    ["숫자 ts", { ...slack, messageTs: 1760000000.0002 }],
    ["null", null],
    ["문자열", "C0ABCDEFGHI/1760000000.000200"],
  ])("rejects a malformed slack location: %s", (_label, value) => {
    expect(AgentJobPayloadSchema.safeParse(withSlack(value)).success).toBe(false);
  });

  it("still rejects unknown keys beside slack in origin (.strict() unchanged)", () => {
    expect(
      AgentJobPayloadSchema.safeParse({ ...payload, origin: { ...payload.origin, slack, channel: "C0ABCDEFGHI" } }).success,
    ).toBe(false);
  });

  // 고정값: 이 칸이 생기기 전 계약(origin/main 258fd346)이 같은 payload·시각에 낸 키다.
  // 슬랙 위치 없는 작업의 키가 바뀌면 배포 순간 진행 중이던 재제출이 중복 작업이 된다.
  it("leaves the idempotency key of a job without slack byte-for-byte unchanged", () => {
    expect(createAgentJobIdempotencyKey(payload, at)).toBe(
      "098ca58119599c2f7562a3488ca52273473ee304230ed0e9b141ed2c0155e541",
    );
  });

  it("separates two different Slack requests with identical input, but folds a resubmit of the same one", () => {
    const first = AgentJobPayloadSchema.parse(withSlack(slack));
    const resubmit = AgentJobPayloadSchema.parse(withSlack({ ...slack }));
    const other = AgentJobPayloadSchema.parse(
      withSlack({ ...slack, messageTs: "1760000000.000300", rid: "01JABCDEFGHJKMNPQRSTVWXYZ1" }),
    );
    expect(createAgentJobIdempotencyKey(first, at)).toBe(createAgentJobIdempotencyKey(resubmit, at));
    expect(createAgentJobIdempotencyKey(first, at)).not.toBe(createAgentJobIdempotencyKey(other, at));
    expect(createAgentJobIdempotencyKey(first, at)).not.toBe(createAgentJobIdempotencyKey(payload, at));
  });
});

describe("Phase 3 store / Kakao read inputs (get_store_status · list_work_record_rooms · get_work_records)", () => {
  const base = {
    schemaVersion: 1,
    taskType: "deterministic",
    skill: "none",
    origin: { source: "hermes_slack", correlationId: "c-1", requesterDigest: "r", threadDigest: "t" },
  } as const;
  const parse = (operation: string, input: unknown) =>
    AgentJobPayloadSchema.safeParse({ ...base, operation, input }).success;

  it.each([
    [{}],
    [{ claimsLimit: 1 }],
    [{ claimsLimit: MAX_STORE_STATUS_CLAIMS }],
    [{ since: "2026-10-01T00:00:00+09:00" }],
    [{ since: "2026-10-01T00:00:00.000Z", claimsLimit: 20 }],
  ])("get_store_status accepts %j", (input) => {
    expect(parse("get_store_status", input)).toBe(true);
  });

  it.each([
    [{ claimsLimit: 0 }],
    [{ claimsLimit: MAX_STORE_STATUS_CLAIMS + 1 }],
    [{ claimsLimit: 2.5 }],
    [{ claimsLimit: "20" }],
    [{ since: "2026-10-01" }],
    [{ since: "yesterday" }],
    [{ storeId: "x" }],
  ])("get_store_status rejects %j", (input) => {
    expect(parse("get_store_status", input)).toBe(false);
  });

  it("list_work_record_rooms takes no input at all", () => {
    expect(parse("list_work_record_rooms", {})).toBe(true);
    expect(parse("list_work_record_rooms", { roomKey: "123" })).toBe(false);
    expect(parse("list_work_record_rooms", { includeExcluded: true })).toBe(false);
  });

  const valid = { roomKey: "18273645", since: "2026-10-01T00:00:00+09:00" };

  it.each([
    [valid],
    [{ ...valid, roomKey: "TXT:0123456789abcdef" }],
    [{ ...valid, until: "2026-10-09T00:00:00+09:00", limit: 1 }],
    [{ ...valid, limit: MAX_WORK_RECORDS_LIMIT }],
    // 오프셋이 달라도 **시각**으로 비교한다: 문자열로는 since 가 더 늦어 보이지만 실제로는 같은 순간이다.
    [{ roomKey: "1", since: "2026-10-01T09:00:00+09:00", until: "2026-10-01T00:00:00Z" }],
  ])("get_work_records accepts %j", (input) => {
    expect(parse("get_work_records", input)).toBe(true);
  });

  it.each([
    ["no since", { roomKey: "1" }],
    ["no roomKey", { since: valid.since }],
    ["empty roomKey", { ...valid, roomKey: "" }],
    ["roomKey with a space", { ...valid, roomKey: "a b" }],
    ["roomKey with a quote", { ...valid, roomKey: "1'--" }],
    ["roomKey over 128", { ...valid, roomKey: "1".repeat(129) }],
    ["date-only since", { ...valid, since: "2026-10-01" }],
    ["since after until", { ...valid, until: "2026-09-30T00:00:00+09:00" }],
    ["limit 0", { ...valid, limit: 0 }],
    ["limit over max", { ...valid, limit: MAX_WORK_RECORDS_LIMIT + 1 }],
    ["fractional limit", { ...valid, limit: 1.5 }],
    ["unknown key", { ...valid, roomName: "x" }],
  ])("get_work_records rejects %s", (_label, input) => {
    expect(parse("get_work_records", input)).toBe(false);
  });
});

describe("get_tax_invoice_status input (2026-10-14)", () => {
  const base = {
    schemaVersion: 1,
    taskType: "deterministic",
    skill: "none",
    origin: { source: "hermes_slack", correlationId: "c-1", requesterDigest: "r", threadDigest: "t" },
  } as const;
  const parse = (input: unknown) =>
    AgentJobPayloadSchema.safeParse({ ...base, operation: "get_tax_invoice_status", input }).success;

  // 2026-10-15 부터 끝자리는 get_order_campaign_mappings 다 — 이 자리는 그 바로 앞으로 고정된다.
  it("keeps its place right after get_work_records", () => {
    const options = AgentJobOperationSchema.options;
    expect(options.indexOf("get_tax_invoice_status")).toBe(options.indexOf("get_work_records") + 1);
  });

  it.each([[{}], [{ month: "2026-10" }], [{ month: "2026-01" }], [{ month: "2025-12" }]])("accepts %j", (input) => {
    expect(parse(input)).toBe(true);
  });

  it.each([
    ["month 13", { month: "2026-13" }],
    ["month 00", { month: "2026-00" }],
    ["date instead of month", { month: "2026-10-01" }],
    ["single-digit month", { month: "2026-1" }],
    ["numeric month", { month: 202610 }],
    ["unknown key", { month: "2026-10", sellerName: "x" }],
    ["year key", { year: "2026" }],
  ])("rejects %s", (_label, input) => {
    expect(parse(input)).toBe(false);
  });
});

describe("create_action_proposal — update_record (기록 수정)", () => {
  const base = {
    schemaVersion: 1,
    taskType: "deterministic",
    skill: "none",
    operation: "create_action_proposal",
    origin: { source: "hermes_slack", correlationId: "c-1", requesterDigest: "r", threadDigest: "t" },
  } as const;
  const valid = {
    action: "update_record",
    entityType: "CAMPAIGN",
    entityId: "camp-1",
    changes: { salesChannel: "BRAND_MALL", supplierInvoiceIssuedAt: "2026-04-23" },
    expected: { salesChannel: "UNSPECIFIED", supplierInvoiceIssuedAt: null },
  } as const;
  const accepts = (input: Record<string, unknown>) => AgentJobPayloadSchema.safeParse({ ...base, input }).success;

  it("keeps its place in the union; only later actions are appended after it (python mirror compares literal order)", () => {
    const actions = createActionProposalInputSchema.options.map((option) => option.shape.action.value);
    expect(actions.slice(actions.indexOf("update_record"))).toEqual([
      "update_record",
      "upsert_product_mappings",
      "add_campaign_items",
      "create_order_campaign",
      "create_sales_campaign_round",
      "create_sales_campaign_group_round",
      "update_campaign_items",
    ]);
  });

  it("entity enum matches the screen-label table key for key, in order", () => {
    expect([...AgentJobRecordEntityTypeSchema.options]).toEqual(Object.keys(RECORD_ENTITY_LABELS));
  });

  it.each([
    ["기본(채널·계산서일)", valid],
    ["메모 포함", { ...valid, memo: "오너 확인 후 반영" }],
    ["숫자·참거짓 값", { ...valid, changes: { quantity: 3, isManualMargin: true }, expected: { quantity: 1, isManualMargin: false } }],
    ["비우기(null)", { ...valid, changes: { expectedDepositDate: null }, expected: { expectedDepositDate: "2026-05-01" } }],
    ["딜", { action: "update_record", entityType: "DEAL", entityId: "d-1", changes: { sellingPrice: 1 }, expected: { sellingPrice: 2 } }],
    [
      "상한 그대로",
      {
        ...valid,
        changes: Object.fromEntries(Array.from({ length: MAX_RECORD_UPDATE_FIELDS }, (_, i) => [`f${i}`, i])),
        expected: Object.fromEntries(Array.from({ length: MAX_RECORD_UPDATE_FIELDS }, (_, i) => [`f${i}`, null])),
      },
    ],
  ])("accepts %s (the envelope fits: an object of scalars is depth 1)", (_label, input) => {
    expect(accepts(input as Record<string, unknown>)).toBe(true);
  });

  it.each([
    ["모르는 엔티티", { ...valid, entityType: "ORDER" }],
    ["빈 changes", { ...valid, changes: {}, expected: {} }],
    ["expected 칸 빠짐", { ...valid, expected: { salesChannel: "UNSPECIFIED" } }],
    ["expected 칸 남음", { ...valid, expected: { ...valid.expected, startDate: null } }],
    ["바꿀 값 = 지금 값", { ...valid, changes: { salesChannel: "BRAND_MALL" }, expected: { salesChannel: "BRAND_MALL" } }],
    ["객체 값", { ...valid, changes: { salesTask: { a: 1 } }, expected: { salesTask: null } }],
    ["배열 값", { ...valid, changes: { campaignDeals: [1] }, expected: { campaignDeals: null } }],
    ["칸 이름 모양(밑줄)", { ...valid, changes: { sales_channel: "X" }, expected: { sales_channel: null } }],
    [
      "상한 초과",
      {
        ...valid,
        changes: Object.fromEntries(Array.from({ length: MAX_RECORD_UPDATE_FIELDS + 1 }, (_, i) => [`f${i}`, i])),
        expected: Object.fromEntries(Array.from({ length: MAX_RECORD_UPDATE_FIELDS + 1 }, (_, i) => [`f${i}`, null])),
      },
    ],
    ["빈 대상 id", { ...valid, entityId: "  " }],
    ["모르는 칸 추가", { ...valid, extra: "x" }],
    ["빈 메모", { ...valid, memo: "   " }],
  ])("rejects %s", (_label, input) => {
    expect(accepts(input as Record<string, unknown>)).toBe(false);
  });
});

describe("get_order_campaign_mappings input (2026-10-15)", () => {
  const base = {
    schemaVersion: 1,
    taskType: "deterministic",
    skill: "none",
    origin: { source: "hermes_slack", correlationId: "c-1", requesterDigest: "r", threadDigest: "t" },
  } as const;
  const parse = (input: unknown) =>
    AgentJobPayloadSchema.safeParse({ ...base, operation: "get_order_campaign_mappings", input }).success;

  it("keeps get_order_campaign_mappings right before the 2026-10-16 mapping operations", () => {
    expect(AgentJobOperationSchema.options.slice(-7)).toEqual([
      "get_order_campaign_mappings",
      "get_store_product_options",
      "apply_product_mappings",
      "get_campaign_items",
      "get_settlement_reconciliation",
      "search_sellers",
      "get_campaign_brief",
    ]);
  });

  it("requires exactly one of orderCampaignId / query", () => {
    expect(parse({})).toBe(false);
    expect(parse({ orderCampaignId: "c1", query: "샘플 공구" })).toBe(false);
    expect(parse({ query: "샘플 공구" })).toBe(true);
    expect(parse({ orderCampaignId: "c1" })).toBe(true);
  });

  it.each([
    ["blank query", { query: "   " }],
    ["query over 160 chars", { query: "가".repeat(161) }],
    ["blank id", { orderCampaignId: "  " }],
    ["id over 128 chars", { orderCampaignId: "x".repeat(129) }],
    ["numeric id", { orderCampaignId: 1 }],
    ["unknown key", { query: "샘플 공구", sellerName: "x" }],
  ])("rejects %s", (_label, input) => {
    expect(parse(input)).toBe(false);
  });

  it("accepts a query of exactly 160 chars", () => {
    expect(parse({ query: "가".repeat(160) })).toBe(true);
  });
});

describe("create_action_proposal — upsert_product_mappings (상품 매핑 등록·수정, 2026-10-15)", () => {
  // 봇이 보내는 줄에는 지금 값(expected)이 없다 — 기안 시점에 CRM 이 DB 에서 채운다(2026-10-16).
  const row = {
    optionName: "샘플 상품 A 3개",
    brandCode: "TC000102",
    price: 20000,
  };
  const base = {
    action: "upsert_product_mappings",
    orderCampaignId: "cmtestordercampaign000000001",
    orderCampaignName: "[샘플 공구] 테스트 기획전",
    mappings: [row],
  };
  // 이 파일에는 봉투 헬퍼가 없어서 위 describe 들이 쓰는 봉투 리터럴을 함수로 뽑았다.
  const makeEnvelope = (operation: AgentJobPayload["operation"], input: unknown) => ({
    schemaVersion: 1,
    taskType: "deterministic",
    skill: "none",
    operation,
    input,
    origin: { source: "hermes_slack", correlationId: "c-1", requesterDigest: "r", threadDigest: "t" },
  });
  const envelopeBytes = (input: unknown) =>
    Buffer.byteLength(JSON.stringify(makeEnvelope("create_action_proposal", input)), "utf8");
  const accepts = (input: unknown) => createActionProposalInputSchema.safeParse(input).success;

  it("sits right before add_campaign_items in the union (python mirror compares literal order)", () => {
    const actions = createActionProposalInputSchema.options.map((option) => option.shape.action.value);
    expect(actions.slice(-6)).toEqual([
      "upsert_product_mappings",
      "add_campaign_items",
      "create_order_campaign",
      "create_sales_campaign_round",
      "create_sales_campaign_group_round",
      "update_campaign_items",
    ]);
  });

  it("accepts a new row (also through the AgentJob envelope: an array of scalar objects is depth 2)", () => {
    expect(accepts(base)).toBe(true);
    expect(AgentJobPayloadSchema.safeParse(makeEnvelope("create_action_proposal", base)).success).toBe(true);
  });

  it("rejects bot rows that carry expected keys (the worker snapshots them; strict row)", () => {
    expect(accepts({ ...base, mappings: [{ ...row, expectedBrandCode: null, expectedPrice: null }] })).toBe(false);
    expect(accepts({ ...base, mappings: [{ ...row, expectedBrandCode: "TC000101", expectedPrice: 15000 }] })).toBe(false);
    expect(accepts({ ...base, mappings: [{ ...row, expectedPrice: 0 }] })).toBe(false);
  });

  it("accepts a bot row with an optional productName", () => {
    expect(accepts({ ...base, mappings: [{ ...row, productName: "샘플 공구 상품 A" }] })).toBe(true);
  });

  it("rejects duplicate optionName within one proposal (after trim + inner-space collapse)", () => {
    const dup = { ...base, mappings: [row, { ...row, optionName: " 샘플 상품 A  3개 " }] };
    expect(accepts(dup)).toBe(false);
  });

  it("rejects an NFC/NFD pair of the same optionName within one proposal as a duplicate", () => {
    const nfc = { ...row, optionName: "샘플 상품 B 1개".normalize("NFC") };
    const nfd = { ...row, optionName: "샘플 상품 B 1개".normalize("NFD") };
    expect(nfc.optionName).not.toBe(nfd.optionName);
    expect(accepts({ ...base, mappings: [nfc, nfd] })).toBe(false);
  });

  describe("stored args (ActionProposal.payload.args — expected snapshotted by the worker)", () => {
    const { action: _action, ...storedBase } = base;
    const storedRow = { ...row, expectedBrandCode: null, expectedPrice: null };
    const storedAccepts = (args: unknown) => upsertProductMappingsArgsSchema.safeParse(args).success;

    it("accepts new (null/null) and update rows, including an empty stored brandCode", () => {
      expect(storedAccepts({ ...storedBase, mappings: [storedRow] })).toBe(true);
      expect(storedAccepts({ ...storedBase, mappings: [{ ...storedRow, expectedBrandCode: "", expectedPrice: 0 }] })).toBe(true);
    });

    it("requires the expected keys", () => {
      expect(storedAccepts({ ...storedBase, mappings: [row] })).toBe(false);
    });

    it("rejects half-null expected", () => {
      expect(storedAccepts({ ...storedBase, mappings: [{ ...storedRow, expectedBrandCode: "TC0" }] })).toBe(false);
      expect(storedAccepts({ ...storedBase, mappings: [{ ...storedRow, expectedPrice: 100 }] })).toBe(false);
    });

    it("still rejects duplicate optionName", () => {
      const dup = { ...storedBase, mappings: [storedRow, { ...storedRow, optionName: " 샘플 상품 A  3개 " }] };
      expect(storedAccepts(dup)).toBe(false);
    });
  });

  it.each([
    ["빈 상품코드", { ...base, mappings: [{ ...row, brandCode: "  " }] }],
    ["음수 가격", { ...base, mappings: [{ ...row, price: -1 }] }],
    ["소수 가격", { ...base, mappings: [{ ...row, price: 1.5 }] }],
    [
      `${MAX_PRODUCT_MAPPING_ROWS + 1}줄`,
      {
        ...base,
        mappings: Array.from({ length: MAX_PRODUCT_MAPPING_ROWS + 1 }, (_, i) => ({ ...row, optionName: `옵션 ${i}` })),
      },
    ],
    ["빈 줄 목록", { ...base, mappings: [] }],
    ["빈 캠페인 이름", { ...base, orderCampaignName: "   " }],
    ["모르는 줄 칸", { ...base, mappings: [{ ...row, campaignDealId: "cd-1" }] }],
    ["모르는 칸", { ...base, extra: "x" }],
  ])("rejects %s", (_label, input) => {
    expect(accepts(input)).toBe(false);
  });

  it("fits 50 realistic rows (22-char option, 12-char product) in the 16KB envelope", () => {
    const real = {
      ...base,
      mappings: Array.from({ length: 50 }, (_, i) => ({
        optionName: `샘플 상품 A 3개 3개월분 옵션 ${String(i).padStart(2, "0")}`.slice(0, 22),
        productName: "샘플 공구 상품 A 세트",
        brandCode: "TC000102",
        price: 20000,
      })),
    };
    expect(accepts(real)).toBe(true);
    expect(envelopeBytes(real)).toBeLessThan(MAX_AGENT_JOB_JSON_BYTES);
  });

  // 계약 스키마는 바이트를 재지 않는다 — 16KB 상한은 큐 저장 직전 `serializeAgentJobJson` 이 건다
  // (`agentJobRepository`). 그래서 스키마는 통과하고 저장이 거절되는 것을 함께 고정한다.
  it("rejects 50 max-length rows at the byte cap (the bot must split)", () => {
    const big = {
      ...base,
      mappings: Array.from({ length: 50 }, (_, i) => ({
        ...row,
        optionName: `${"가".repeat(MAX_MAPPING_OPTION_NAME_CHARS - 3)}${String(i).padStart(3, "0")}`,
        productName: "나".repeat(MAX_MAPPING_PRODUCT_NAME_CHARS),
      })),
    };
    expect(envelopeBytes(big)).toBeGreaterThan(MAX_AGENT_JOB_JSON_BYTES);
    const parsed = AgentJobPayloadSchema.parse(makeEnvelope("create_action_proposal", big));
    expect(() => serializeAgentJobJson(parsed, false)).toThrow(/exceeds/);
  });
});

describe("봇 상품 매핑 작업 입력 (2026-10-16)", () => {
  const base = {
    schemaVersion: 1,
    taskType: "deterministic",
    skill: "none",
    origin: { source: "hermes_slack", correlationId: "c-1", requesterDigest: "r", threadDigest: "t" },
  } as const;
  const parse = (operation: "get_store_product_options" | "apply_product_mappings", input: unknown) =>
    AgentJobPayloadSchema.safeParse({ ...base, operation, input }).success;
  const row = { optionName: "구성: 1박스", brandCode: "TC-001", price: 10000 };

  it("get_store_product_options 는 orderCampaignId 하나만 받는다", () => {
    expect(parse("get_store_product_options", { orderCampaignId: "c1" })).toBe(true);
    expect(parse("get_store_product_options", {})).toBe(false);
    expect(parse("get_store_product_options", { orderCampaignId: "c1", query: "x" })).toBe(false);
  });

  it("apply_product_mappings 는 옵션명·상품코드·가격 줄만 받는다 — 상품명 칸은 거절한다", () => {
    expect(parse("apply_product_mappings", { orderCampaignId: "c1", mappings: [row] })).toBe(true);
    expect(parse("apply_product_mappings", { orderCampaignId: "c1", mappings: [{ ...row, productName: "코드표 이름" }] })).toBe(false);
    expect(parse("apply_product_mappings", { orderCampaignId: "c1", mappings: [{ ...row, expectedBrandCode: null }] })).toBe(false);
  });

  it.each([
    ["빈 줄 목록", { orderCampaignId: "c1", mappings: [] }],
    ["51줄", { orderCampaignId: "c1", mappings: Array.from({ length: 51 }, (_, i) => ({ ...row, optionName: `옵션 ${i}` })) }],
    ["비교 키가 같은 옵션 두 줄", { orderCampaignId: "c1", mappings: [row, { ...row, optionName: ` ${row.optionName}  ` }] }],
    ["음수 가격", { orderCampaignId: "c1", mappings: [{ ...row, price: -1 }] }],
    ["빈 상품코드", { orderCampaignId: "c1", mappings: [{ ...row, brandCode: " " }] }],
  ])("apply_product_mappings 는 %s 를 거절한다", (_label, input) => {
    expect(parse("apply_product_mappings", input)).toBe(false);
  });
});

describe("create_action_proposal — create_order_campaign (주문캠페인 새로 만들기, 2026-11-13)", () => {
  const accepts = (input: unknown) => createActionProposalInputSchema.safeParse(input).success;
  const envelope = (input: unknown) => ({
    schemaVersion: 1,
    taskType: "deterministic",
    skill: "none",
    operation: "create_action_proposal",
    input,
    origin: { source: "hermes_slack", correlationId: "c-1", requesterDigest: "r", threadDigest: "t" },
  });

  it("keeps its place before create_sales_campaign_round (python mirror compares literal order)", () => {
    const actions = createActionProposalInputSchema.options.map((option) => option.shape.action.value);
    expect(actions.slice(-4)).toEqual([
      "create_order_campaign",
      "create_sales_campaign_round",
      "create_sales_campaign_group_round",
      "update_campaign_items",
    ]);
  });

  it("takes exactly one of productQuery / productId, plus optional sellerName·orderBrand·memo", () => {
    const query = { action: "create_order_campaign", productQuery: "샘플 상품", sellerName: "샘플셀러", orderBrand: "샘플거래처" };
    expect(accepts(query)).toBe(true);
    expect(AgentJobPayloadSchema.safeParse(envelope(query)).success).toBe(true);
    expect(accepts({ action: "create_order_campaign", productId: "12345678" })).toBe(true);
    expect(accepts({ action: "create_order_campaign" })).toBe(false);
    expect(accepts({ action: "create_order_campaign", productQuery: "샘플", productId: "1" })).toBe(false);
  });

  it("rejects bot-supplied Naver values (name·mappings come from the CRM draft, not the bot)", () => {
    expect(accepts({ action: "create_order_campaign", productId: "1", name: "봇이 쓴 이름" })).toBe(false);
    expect(accepts({ action: "create_order_campaign", productId: "1", mappings: [] })).toBe(false);
    expect(accepts({ action: "create_order_campaign", productId: "12a" })).toBe(false);
    expect(accepts({ action: "create_order_campaign", productQuery: "a" })).toBe(false);
  });

  it("stored args require a seller and at least one mapping row; same-product list is bounded", () => {
    const stored = {
      productId: "123",
      channelProductNo: "456",
      name: "[샘플셀러 X 샘플브랜드] 샘플 상품",
      sellerName: "샘플셀러",
      template: null,
      templateName: null,
      toEmail: null,
      ccEmail: null,
      thumbnailUrl: null,
      category: null,
      productStatus: "SALE",
      salePeriod: "2026.11.20 ~ 2026.11.26",
      mappings: [{ productName: "샘플 상품", optionName: "", price: 0 }],
      sameProductCampaigns: [],
    };
    expect(createOrderCampaignArgsSchema.safeParse(stored).success).toBe(true);
    expect(createOrderCampaignArgsSchema.safeParse({ ...stored, sellerName: " " }).success).toBe(false);
    expect(createOrderCampaignArgsSchema.safeParse({ ...stored, mappings: [] }).success).toBe(false);
    // 상품코드 이어받기(2026-11-14) — 옛 기안(칸 없음)은 위에서 통과, 새 칸은 코드가 비면 안 된다.
    const withCodes = {
      ...stored,
      mappings: [{ productName: "샘플 상품", optionName: "구성: 1박스", price: 0, brandCode: "CODE-1" }],
      brandCodeSource: { kind: "SAME_PRODUCT", orderCampaignId: "oc-prev", orderCampaignName: "지난 회차", inheritedRows: 1 },
    };
    expect(createOrderCampaignArgsSchema.safeParse(withCodes).success).toBe(true);
    expect(createOrderCampaignArgsSchema.safeParse({ ...withCodes, brandCodeSource: null }).success).toBe(true);
    expect(
      createOrderCampaignArgsSchema.safeParse({ ...withCodes, mappings: [{ ...withCodes.mappings[0], brandCode: " " }] }).success,
    ).toBe(false);
    const many = Array.from({ length: 11 }, (_, i) => ({ id: `c${i}`, name: "n", isActive: true }));
    expect(createOrderCampaignArgsSchema.safeParse({ ...stored, sameProductCampaigns: many }).success).toBe(false);
  });
});

describe("create_action_proposal — create_sales_campaign_round (판매캠페인 다음 회차, 2026-11-14)", () => {
  const accepts = (input: unknown) => createActionProposalInputSchema.safeParse(input).success;

  it("keeps its place before create_sales_campaign_group_round (python mirror compares literal order)", () => {
    const actions = createActionProposalInputSchema.options.map((option) => option.shape.action.value);
    expect(actions.slice(-3)).toEqual(["create_sales_campaign_round", "create_sales_campaign_group_round", "update_campaign_items"]);
  });

  it("needs the previous round; product target is optional but at most one; dates come as a pair", () => {
    const base = { action: "create_sales_campaign_round", previousCampaignId: "camp-1" };
    expect(accepts(base)).toBe(true);
    expect(accepts({ ...base, productQuery: "샘플 상품", memo: "다음 회차" })).toBe(true);
    expect(accepts({ ...base, productId: "12345" })).toBe(true);
    expect(accepts({ ...base, startDate: "2026-12-01", endDate: "2026-12-07" })).toBe(true);
    expect(accepts({ action: "create_sales_campaign_round" })).toBe(false);
    expect(accepts({ ...base, productQuery: "샘플", productId: "1" })).toBe(false);
    expect(accepts({ ...base, startDate: "2026-12-01" })).toBe(false);
    expect(accepts({ ...base, startDate: "2026-12-07", endDate: "2026-12-01" })).toBe(false);
    expect(accepts({ ...base, startDate: "2026-02-30", endDate: "2026-03-01" })).toBe(false);
  });

  it("rejects bot-supplied campaign values (deal·seller·margins come from the previous round in the CRM draft)", () => {
    const base = { action: "create_sales_campaign_round", previousCampaignId: "camp-1" };
    expect(accepts({ ...base, dealId: "d1" })).toBe(false);
    expect(accepts({ ...base, campaignName: "봇이 쓴 이름" })).toBe(false);
    expect(accepts({ ...base, status: "ACTIVE" })).toBe(false);
  });

  it("stored args are strict and keep the period ordered", () => {
    const stored = {
      previousCampaignId: "camp-1",
      previousCampaignName: "샘플딜 - 샘플셀러 1차",
      dealId: "d1",
      dealName: "샘플딜",
      sellerId: "s1",
      sellerName: "샘플셀러",
      salesChannel: "OWN_MALL_NAVER",
      isManualMargin: false,
      totalMarginRate: 30,
      sellerMarginRate: 15,
      campaignItems: [],
      product: {
        productId: "123",
        channelProductNo: "456",
        name: "샘플 상품",
        productStatus: "SALE",
        salePeriod: "2026.12.01 ~ 2026.12.07",
        source: "INPUT",
      },
      baseNaverLink: "https://smartstore.naver.com/ygrd/products/456",
      startDate: "2026-12-01",
      endDate: "2026-12-07",
      dateSource: "STORE",
      status: "PREPARATION",
      expectedRoundNumber: 2,
      expectedCampaignName: "샘플딜 - 샘플셀러 2차",
      existingRounds: [],
      linkOrderCampaign: null,
    };
    expect(createSalesCampaignRoundArgsSchema.safeParse(stored).success).toBe(true);
    expect(createSalesCampaignRoundArgsSchema.safeParse({ ...stored, endDate: "2026-11-30" }).success).toBe(false);
    expect(createSalesCampaignRoundArgsSchema.safeParse({ ...stored, campaignName: "x" }).success).toBe(false);
    expect(createSalesCampaignRoundArgsSchema.safeParse({ ...stored, salesChannel: "TIKTOK" }).success).toBe(false);
  });
});

describe("create_action_proposal — create_sales_campaign_group_round (판매캠페인 그룹 다음 회차, 2026-11-14)", () => {
  const accepts = (input: unknown) => createActionProposalInputSchema.safeParse(input).success;

  it("keeps its place before update_campaign_items (python mirror compares literal order)", () => {
    const actions = createActionProposalInputSchema.options.map((option) => option.shape.action.value);
    expect(actions.slice(-2)).toEqual(["create_sales_campaign_group_round", "update_campaign_items"]);
  });

  it("needs a previous campaign or a product target; product target at most one; dates come as a pair", () => {
    const action = "create_sales_campaign_group_round";
    expect(accepts({ action, previousCampaignId: "camp-1" })).toBe(true);
    expect(accepts({ action, productQuery: "샘플 상품" })).toBe(true);
    expect(accepts({ action, productId: "12345", memo: "다음 회차" })).toBe(true);
    expect(accepts({ action, previousCampaignId: "camp-1", productId: "12345", startDate: "2026-12-01", endDate: "2026-12-07" })).toBe(true);
    expect(accepts({ action })).toBe(false);
    expect(accepts({ action, startDate: "2026-12-01", endDate: "2026-12-07" })).toBe(false);
    expect(accepts({ action, productQuery: "샘플", productId: "1" })).toBe(false);
    expect(accepts({ action, productId: "1", startDate: "2026-12-01" })).toBe(false);
    expect(accepts({ action, productId: "1", groupId: "g1" })).toBe(false);
  });

  it("stored args are strict: 2..10 members, ordered period, bounded already-linked list", () => {
    const member = (dealId: string) => ({
      previousCampaignId: `prev-${dealId}`,
      previousCampaignName: null,
      dealId,
      dealName: "샘플딜",
      salesChannel: "OWN_MALL_NAVER",
      isManualMargin: false,
      totalMarginRate: 0,
      sellerMarginRate: 0,
      campaignItems: [],
      expectedRoundNumber: null,
      expectedCampaignName: null,
    });
    const stored = {
      previousGroupId: "g1",
      previousGroupName: null,
      sellerId: "s1",
      sellerName: "샘플셀러",
      members: [member("d1"), member("d2")],
      product: {
        productId: "123",
        channelProductNo: "456",
        name: "샘플 상품",
        productStatus: "SALE",
        salePeriod: "2026.12.01 ~ 2026.12.07",
        source: "INPUT",
      },
      baseNaverLink: "https://smartstore.naver.com/ygrd/products/456",
      startDate: "2026-12-01",
      endDate: "2026-12-07",
      dateSource: "STORE",
      status: "PREPARATION",
      linkOrderCampaign: null,
      otherLinkedCampaigns: [],
    };
    expect(createSalesCampaignGroupRoundArgsSchema.safeParse(stored).success).toBe(true);
    expect(createSalesCampaignGroupRoundArgsSchema.safeParse({ ...stored, members: [member("d1")] }).success).toBe(false);
    const eleven = Array.from({ length: 11 }, (_, i) => member(`d${i}`));
    expect(createSalesCampaignGroupRoundArgsSchema.safeParse({ ...stored, members: eleven }).success).toBe(false);
    expect(createSalesCampaignGroupRoundArgsSchema.safeParse({ ...stored, endDate: "2026-11-30" }).success).toBe(false);
    expect(createSalesCampaignGroupRoundArgsSchema.safeParse({ ...stored, groupName: "x" }).success).toBe(false);
    const linked = Array.from({ length: 11 }, (_, i) => ({ id: `c${i}`, name: null, startDate: "2026-12-01", endDate: "2026-12-07" }));
    expect(createSalesCampaignGroupRoundArgsSchema.safeParse({ ...stored, otherLinkedCampaigns: linked }).success).toBe(false);
  });
});

describe("판매캠페인 회차 계약의 채널 목록", () => {
  it("CRM 판매 채널 라벨 표와 같은 값을 같은 순서로 가진다(채널이 늘면 여기서 깨진다)", async () => {
    const { SALES_ROUND_CHANNELS } = await import("../contracts");
    const { salesChannelLabels } = await import("@/lib/crm-types");
    // 워커 계약은 화면 타입 모듈을 import 하지 않는다 — 대신 이 테스트가 두 목록을 묶는다.
    // 어긋나면 기안 빌더가 모르는 채널을 UNSPECIFIED 로 떨어뜨려 이전 회차 채널이 승인자 모르게 바뀐다.
    expect([...SALES_ROUND_CHANNELS]).toEqual(Object.keys(salesChannelLabels));
  });
});

describe("get_settlement_reconciliation (2026-11-23 v1)", () => {
  const base = {
    schemaVersion: 1,
    taskType: "deterministic",
    skill: "none",
    origin: { source: "hermes_slack", correlationId: "c-1", requesterDigest: "r", threadDigest: "t" },
  } as const;
  const parse = (input: unknown) =>
    AgentJobPayloadSchema.safeParse({ ...base, operation: "get_settlement_reconciliation", input }).success;

  // 파이썬 미러가 글자 순서를 대조한다 — 이 작업은 get_campaign_items 바로 뒤다(뒤에 search_sellers 가 붙었다).
  it("sits right after get_campaign_items in the operation enum", () => {
    const options = AgentJobOperationSchema.options;
    expect(options.indexOf("get_settlement_reconciliation")).toBe(options.indexOf("get_campaign_items") + 1);
  });

  it("takes exactly one campaignId and nothing else", () => {
    expect(parse({ campaignId: "sc-1" })).toBe(true);
    expect(parse({})).toBe(false);
    expect(parse({ campaignId: "" })).toBe(false);
    expect(parse({ campaignId: "x".repeat(129) })).toBe(false);
    expect(parse({ campaignId: "sc-1", sinceDays: 60 })).toBe(false);
    expect(parse({ campaignId: 1 })).toBe(false);
  });
});

describe("create_action_proposal — update_campaign_items (판매캠페인 품목 수정, 2026-12-06)", () => {
  const accepts = (input: unknown) => createActionProposalInputSchema.safeParse(input).success;
  const action = "update_campaign_items";

  it("is the last action in the union (python mirror compares literal order)", () => {
    const actions = createActionProposalInputSchema.options.map((option) => option.shape.action.value);
    expect(actions.at(-1)).toBe("update_campaign_items");
  });

  it("each row takes exactly one of supplyPrice, commissionPerUnit or feeRate; dealIds are distinct; decision is KEEP or RELEASE", () => {
    const row = { dealId: "d1", quantity: 3, commissionPerUnit: 7_000 };
    expect(accepts({ action, campaignId: "c1", items: [row] })).toBe(true);
    expect(accepts({ action, campaignId: "c1", items: [{ dealId: "d1", quantity: 0, feeRate: 30 }] })).toBe(true);
    expect(accepts({ action, campaignId: "c1", items: [row], manualSellerExpense: "RELEASE", memo: "정산서" })).toBe(true);
    expect(accepts({ action, campaignId: "c1", items: [{ dealId: "d1", quantity: 3 }] })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [{ ...row, feeRate: 30 }] })).toBe(false);
    // 우리가 내는 단가(supplyPrice)도 받는다 — 머리글이 아니라 돈의 방향으로 칸을 고른다.
    expect(accepts({ action, campaignId: "c1", items: [{ dealId: "d1", quantity: 3, supplyPrice: 7_000 }] })).toBe(true);
    expect(accepts({ action, campaignId: "c1", items: [{ ...row, supplyPrice: 7_000 }] })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [row, { ...row, quantity: 1 }] })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [row], manualSellerExpense: "SET" })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [] })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [{ ...row, quantity: 1.5 }] })).toBe(false);
    // 지금 값·바뀔 값은 봇이 싣지 못한다(앱 초안이 채운다).
    expect(accepts({ action, campaignId: "c1", items: [{ ...row, expected: {} }] })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [row], sellerExpense: 100 })).toBe(false);
  });

  it("a row names its item by exactly one of dealId or dealName (the bot never sees option ids)", () => {
    const byName = { dealName: "3개입", quantity: 3, commissionPerUnit: 7_000 };
    expect(accepts({ action, campaignId: "c1", items: [byName] })).toBe(true);
    expect(accepts({ action, campaignId: "c1", items: [byName, { dealId: "d2", quantity: 1, feeRate: 20 }] })).toBe(true);
    expect(accepts({ action, campaignId: "c1", items: [{ ...byName, dealId: "d1" }] })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [{ quantity: 3, commissionPerUnit: 7_000 }] })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [{ ...byName, dealName: "   " }] })).toBe(false);
    // 같은 이름(비교 키: 앞뒤·안쪽 공백 무시) 두 줄은 거절.
    expect(accepts({ action, campaignId: "c1", items: [byName, { ...byName, dealName: " 3개입 " }] })).toBe(false);
  });

  it("stored args require the seller-expense decision exactly when the manual flag was on", () => {
    const values = { quantity: 3, actualSales: 30_000, feeRate: 30, sellerMarginRate: 10, costPrice: 7_000 };
    const stored = (isManualSellerExpense: boolean, manualSellerExpense?: "KEEP" | "RELEASE") =>
      updateCampaignItemsArgsSchema.safeParse({
        campaignId: "c1",
        items: [{ dealId: "d1", quantity: 3, commissionPerUnit: 7_000, dealName: "가상 품목", sellingPrice: 10_000, expected: { ...values, quantity: 0, actualSales: 0 }, next: values }],
        expectedCampaign: {
          itemCount: 1,
          quantity: 0,
          actualSales: 0,
          isManualSellerExpense,
          isManualSettlementSales: false,
          hasSellerFeeBasisOverride: false,
        },
        nextCampaign: { quantity: 3, actualSales: 30_000 },
        ...(manualSellerExpense ? { manualSellerExpense } : {}),
      }).success;
    expect(stored(false)).toBe(true);
    expect(stored(true, "KEEP")).toBe(true);
    expect(stored(true)).toBe(false);
    expect(stored(false, "RELEASE")).toBe(false);
  });

  it("takes sheet salePrice, explicit sellerMarginRate and brandDeductions within bounds (2026-12-09)", () => {
    const row = { dealId: "d1", quantity: 3, commissionPerUnit: 3_000 };
    const deduction = { note: "유상샘플", amount: 700 };
    expect(accepts({ action, campaignId: "c1", items: [{ ...row, salePrice: 12_000, sellerMarginRate: 15 }] })).toBe(true);
    expect(accepts({ action, campaignId: "c1", items: [{ ...row, sellerMarginRate: 0 }] })).toBe(true);
    expect(accepts({ action, campaignId: "c1", items: [row], brandDeductions: [deduction] })).toBe(true);
    expect(accepts({ action, campaignId: "c1", items: [{ ...row, salePrice: 0 }] })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [{ ...row, salePrice: 1.5 }] })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [{ ...row, sellerMarginRate: -1 }] })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [{ ...row, sellerMarginRate: 100 }] })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [row], brandDeductions: [] })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [row], brandDeductions: [deduction, { ...deduction, amount: 1 }] })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [row], brandDeductions: [{ ...deduction, note: "  " }] })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [row], brandDeductions: [{ ...deduction, amount: 0 }] })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [row], brandDeductions: [{ ...deduction, invoiceMode: "SALES_ISSUE" }] })).toBe(false);
    expect(accepts({ action, campaignId: "c1", items: [row], brandDeductions: Array.from({ length: 6 }, (_, i) => ({ note: `n${i}`, amount: 1 })) })).toBe(false);
  });

  it("stored args with brandDeductions require the settlement-item baseline", () => {
    const values = { quantity: 3, actualSales: 36_000, feeRate: 25, sellerMarginRate: 15, costPrice: 9_000 };
    const stored = (baseline: boolean) =>
      updateCampaignItemsArgsSchema.safeParse({
        campaignId: "c1",
        items: [{ dealId: "d1", quantity: 3, commissionPerUnit: 3_000, dealName: "가상 품목", sellingPrice: 12_000, previousSellingPrice: 10_000, expected: { ...values, quantity: 0, actualSales: 0 }, next: values }],
        expectedCampaign: {
          itemCount: 1,
          quantity: 0,
          actualSales: 0,
          isManualSellerExpense: false,
          isManualSettlementSales: false,
          hasSellerFeeBasisOverride: false,
          ...(baseline ? { settlementItemCount: 0, settlementItemsTotal: 0 } : {}),
        },
        nextCampaign: { quantity: 3, actualSales: 36_000 },
        brandDeductions: [{ note: "유상샘플", amount: 700 }],
      }).success;
    expect(stored(true)).toBe(true);
    expect(stored(false)).toBe(false);
  });
});

describe("봇 수수료율 칸은 % 숫자만 받는다 (2026-12-10)", () => {
  const accepts = (input: unknown) => createActionProposalInputSchema.safeParse(input).success;
  const update = (row: Record<string, unknown>) => ({
    action: "update_campaign_items",
    campaignId: "c1",
    items: [{ dealId: "d1", quantity: 3, ...row }],
  });
  const add = (row: Record<string, unknown>) => ({
    action: "add_campaign_items",
    campaignId: "c1",
    items: [{ dealName: "3개입", sellingPrice: 10_000, ...row }],
  });

  it("rejects a fraction (0 < rate < 1) in sellerMarginRate, feeRate and totalCommissionRate", () => {
    // 실사고: 셀러 15% 를 0.15 로, 수수료율 23.5% 를 0.235 로 보내 범위 검사(0~99.99)를 통과했다.
    expect(accepts(update({ commissionPerUnit: 7_000, sellerMarginRate: 0.15 }))).toBe(false);
    expect(accepts(update({ feeRate: 0.235 }))).toBe(false);
    expect(accepts(add({ totalCommissionRate: 0.235 }))).toBe(false);
  });

  it("accepts percent numbers, 0 and the 1% boundary", () => {
    expect(accepts(update({ commissionPerUnit: 7_000, sellerMarginRate: 15 }))).toBe(true);
    expect(accepts(update({ commissionPerUnit: 7_000, sellerMarginRate: 0 }))).toBe(true);
    expect(accepts(update({ feeRate: 23.5 }))).toBe(true);
    expect(accepts(update({ feeRate: 1 }))).toBe(true);
    expect(accepts(add({ totalCommissionRate: 23.5 }))).toBe(true);
    expect(accepts(add({ totalCommissionRate: 0 }))).toBe(true);
  });

  it("tells the bot which unit to use", () => {
    const result = createActionProposalInputSchema.safeParse(update({ commissionPerUnit: 7_000, sellerMarginRate: 0.15 }));
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain("15% → 15");
  });
});

describe("search_sellers (2026-12-09)", () => {
  const base = {
    schemaVersion: 1,
    taskType: "deterministic",
    skill: "none",
    origin: { source: "hermes_slack", correlationId: "c-1", requesterDigest: "r", threadDigest: "t" },
  } as const;
  const parse = (input: unknown) => AgentJobPayloadSchema.safeParse({ ...base, operation: "search_sellers", input });

  // 파이썬 미러가 글자 순서를 대조한다 — 새 작업은 맨 끝에 붙는다.
  it("comes right after get_settlement_reconciliation in the operation enum", () => {
    const options = AgentJobOperationSchema.options;
    expect(options.indexOf("search_sellers")).toBe(options.indexOf("get_settlement_reconciliation") + 1);
  });

  it("takes exactly one non-empty name of at most 160 characters", () => {
    expect(parse({ name: "셀러 가" }).success).toBe(true);
    expect(parse({ name: "x".repeat(160) }).success).toBe(true);
    expect(parse({ name: "x".repeat(161) }).success).toBe(false);
    expect(parse({ name: "   " }).success).toBe(false);
    expect(parse({}).success).toBe(false);
    expect(parse({ name: "a", type: "SELLER" }).success).toBe(false);
  });
});

describe("get_campaign_brief (2026-12-28)", () => {
  const accepts = (input: unknown) =>
    AgentJobPayloadSchema.safeParse({
      schemaVersion: 1,
      taskType: "deterministic",
      skill: "none",
      origin: { source: "hermes_slack", correlationId: "c-1", requesterDigest: "r", threadDigest: "t" },
      operation: "get_campaign_brief",
      input,
    }).success;

  it("is appended at the very end of the operation enum", () => {
    expect(AgentJobOperationSchema.options.at(-1)).toBe("get_campaign_brief");
  });

  it("takes exactly one campaign id", () => {
    expect(accepts({ campaignId: "sc-1" })).toBe(true);
    expect(accepts({})).toBe(false);
    expect(accepts({ campaignId: "" })).toBe(false);
    expect(accepts({ campaignId: "sc-1", query: "셀러" })).toBe(false);
  });
});
