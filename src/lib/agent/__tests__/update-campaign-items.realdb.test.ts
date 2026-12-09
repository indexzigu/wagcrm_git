/**
 * `update_campaign_items`(판매캠페인 품목 수정, 2026-12-06) — 초안(앱 내부 창구 본체) → 기안 → 승인 실행 전체를 **실 SQLite**
 * (격리 임시 파일)로 고정한다.
 *
 * 진짜로 도는 것: 초안 `buildCampaignItemsUpdateDraft`(지금 품목 값 읽기 + 계산) → 승인 SSOT(`approveProposal`) → 실행기
 * 가드(사람 승인 · 잠금 · 지금 값 대조 · 같은 함수로 재계산) → **화면 저장과 같은 본체**(`applyCampaignPatch` →
 * `campaignService.updateCampaign`)가 승인 트랜잭션 안에서. 그래서 「고치지 않은 줄은 그대로 · 캠페인 합계는 품목 합 ·
 * 셀러지급액은 품목 요율로(수동값 결정에 따라)」가 화면 저장의 결과 그 자체다.
 * 가짜: 커밋 뒤 후속 처리(캐시 무효화 — Next 런타임 없음).
 *
 * 이름·금액은 전부 지어낸 값이다(공개 레포).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pushSqliteTestSchema } from "@/test/sqlite-test-db";

const REPO_ROOT = process.cwd();

let tmpDir: string;
let realPrisma: any;

vi.mock("@/lib/prisma", () => ({ getPrisma: () => realPrisma }));
vi.mock("@/lib/prisma-client", () => ({ isSqliteDatabaseUrl: () => true }));
vi.mock("@/lib/agent/write-action-effects", () => ({ applyWriteActionEffects: () => undefined }));

const { approveProposal } = await import("../approve-proposal");
const { buildCampaignItemsUpdateDraft } = await import("@/lib/agent-internal/campaign-items-update-draft");
const { updateCampaignItemsArgsSchema } = await import("@/lib/agent-worker/contracts");

const APPROVER = "owner-approver";
let seq = 0;
const nextId = (prefix: string) => `${prefix}${++seq}`;

type Fixture = { campaignId: string; mainId: string; optionA: string; optionB: string; outsider: string };

/**
 * 판매 조건(판매가 10,000원) 밑 하위품목 A(10,000원)·B(19,000원). 품목 줄: A·B 는 수량 0(봇이 수량 0 으로 덧붙인 상태),
 * 판매 조건 자신은 수량 2 · 실매출 20,000원(고치지 않는 줄). 캠페인 실매출·수량은 품목 합과 같다.
 */
async function fixture(
  over: { manualSellerExpense?: number; settlementSales?: number; salesChannel?: string } = {},
): Promise<Fixture> {
  const partner = await realPrisma.partner.create({ data: { id: nextId("ptn"), name: "가상 브랜드사", type: "BRAND" } });
  const seller = await realPrisma.seller.create({
    data: { id: nextId("slr"), name: "가상셀러", snsType: "INSTAGRAM", snsHandle: `fake_${seq}` },
  });
  const deal = (name: string, price: number, parentDealId?: string) =>
    realPrisma.deal.create({
      data: {
        id: nextId("deal"),
        dealName: name,
        sellingPrice: price,
        costPrice: price * 0.8,
        totalCommissionRate: 20,
        partnerId: partner.id,
        baseMarginPolicy: "{}",
        ...(parentDealId ? { dealType: "OPTION", parentDealId } : {}),
      },
    });
  const main = await deal("가상 상품", 10_000);
  const optionA = await deal("가상 상품 - 1개", 10_000, main.id);
  const optionB = await deal("가상 상품 - 2개입", 19_000, main.id);
  const outsider = await deal("다른 상품", 5_000);
  const campaign = await realPrisma.salesCampaign.create({
    data: {
      id: nextId("camp"),
      dealId: main.id,
      sellerId: seller.id,
      startDate: new Date("2026-04-01T00:00:00.000Z"),
      endDate: new Date("2026-04-07T00:00:00.000Z"),
      salesChannel: over.salesChannel ?? "BRAND_MALL",
      baseNaverLink: "https://example.invalid/item",
      generatedTrackingLink: "https://example.invalid/t",
      status: "CLOSED",
      totalMarginRate: 25,
      sellerMarginRate: 10,
      actualSales: 20_000,
      quantity: 2,
      itemCount: 3,
      ...(over.manualSellerExpense !== undefined
        ? { isManualSellerExpense: true, sellerExpense: over.manualSellerExpense }
        : {}),
      ...(over.settlementSales !== undefined
        ? { isManualSettlementSales: true, settlementSales: over.settlementSales }
        : {}),
    },
  });
  const row = (dealId: string, quantity: number, sellingPrice: number) =>
    realPrisma.campaignDeal.create({
      data: {
        campaignId: campaign.id,
        dealId,
        quantity,
        actualSales: quantity * sellingPrice,
        feeRate: 20,
        sellerMarginRate: 10,
        sellingPrice,
        costPrice: sellingPrice * 0.8,
      },
    });
  await row(main.id, 2, 10_000);
  await row(optionA.id, 0, 10_000);
  await row(optionB.id, 0, 19_000);
  return { campaignId: campaign.id, mainId: main.id, optionA: optionA.id, optionB: optionB.id, outsider: outsider.id };
}

/** 정산서 두 줄 — A 3개 · 단위당 수수료 3,000원(수수료율 30% · 셀러 10% · 원가 7,000원), B 2개 · 수수료율 35%(셀러 15%). */
const sheetItems = (f: Fixture) => [
  { dealId: f.optionA, quantity: 3, commissionPerUnit: 3_000 },
  { dealId: f.optionB, quantity: 2, feeRate: 35 },
];

/** 작업 실행기와 같은 순서: 초안 → 메모를 붙여 저장 스키마로 → 기안 행. */
async function draftAndPropose(request: Record<string, unknown>, memo?: string) {
  const drafted = await buildCampaignItemsUpdateDraft(request as never);
  if (!drafted.ok) throw new Error(`draft refused: ${drafted.code} ${drafted.message}`);
  const args = updateCampaignItemsArgsSchema.parse({ ...drafted.data, ...(memo ? { memo } : {}) });
  const created = await realPrisma.actionProposal.create({
    data: {
      requestType: "crm_mutation",
      kind: "WRITE",
      status: "PENDING_APPROVAL",
      title: "판매캠페인 품목 수정",
      createdBy: "AGENT_WORKER",
      targetEntityType: "CAMPAIGN",
      targetEntityId: args.campaignId,
      payload: JSON.stringify({ action: "update_campaign_items", args }),
    },
  });
  return { id: created.id as string, args };
}

const proposal = (id: string) => realPrisma.actionProposal.findUniqueOrThrow({ where: { id } });
const campaignOf = (id: string) => realPrisma.salesCampaign.findUniqueOrThrow({ where: { id } });
const rowOf = (campaignId: string, dealId: string) =>
  realPrisma.campaignDeal.findUniqueOrThrow({ where: { campaignId_dealId: { campaignId, dealId } } });

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), "update-campaign-items-realdb-"));
  const dbPath = join(tmpDir, "test.db");
  pushSqliteTestSchema(dbPath, REPO_ROOT);
  const generatedClientPath = join(REPO_ROOT, "prisma", "generated", "prisma-sqlite", "index.js");
  const { PrismaClient } = await import(/* @vite-ignore */ generatedClientPath);
  realPrisma = new PrismaClient({ datasources: { db: { url: `file:${dbPath}` } } });
}, 120_000);

afterAll(async () => {
  await realPrisma?.$disconnect();
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("판매캠페인 품목 수정 — 초안", () => {
  it("줄마다 지금 값·바뀔 값을 채우고 캠페인 합계 전후를 계산한다", async () => {
    const f = await fixture();
    const drafted = await buildCampaignItemsUpdateDraft({ campaignId: f.campaignId, items: sheetItems(f) });
    expect(drafted.ok).toBe(true);
    if (!drafted.ok) return;
    const [a, b] = drafted.data.items;
    expect(a).toMatchObject({
      dealName: "가상 상품 - 1개",
      sellingPrice: 10_000,
      expected: { quantity: 0, actualSales: 0, feeRate: 20, sellerMarginRate: 10, costPrice: 8_000 },
      next: { quantity: 3, actualSales: 30_000, feeRate: 30, sellerMarginRate: 10, costPrice: 7_000 },
    });
    expect(b.next).toEqual({ quantity: 2, actualSales: 38_000, feeRate: 35, sellerMarginRate: 15, costPrice: 12_350 });
    expect(drafted.data.expectedCampaign).toEqual({
      itemCount: 3,
      quantity: 2,
      actualSales: 20_000,
      isManualSellerExpense: false,
      isManualSettlementSales: false,
      hasSellerFeeBasisOverride: false,
    });
    expect(drafted.data.nextCampaign).toEqual({ quantity: 7, actualSales: 88_000 });
  });

  it("판매대행비 수동값이 켜졌는데 결정이 없으면 거절하고, 꺼졌는데 결정이 있어도 거절한다", async () => {
    const manual = await fixture({ manualSellerExpense: 9_999 });
    const noDecision = await buildCampaignItemsUpdateDraft({ campaignId: manual.campaignId, items: sheetItems(manual) });
    expect(noDecision).toMatchObject({ ok: false, code: "SELLER_EXPENSE_DECISION_REQUIRED" });

    const plain = await fixture();
    const stray = await buildCampaignItemsUpdateDraft({
      campaignId: plain.campaignId,
      items: sheetItems(plain),
      manualSellerExpense: "KEEP",
    });
    expect(stray).toMatchObject({ ok: false, code: "SELLER_EXPENSE_DECISION_REQUIRED" });
  });

  it("품목 줄에 없는 품목·없는 캠페인·바뀌는 값 없음·셀러 수수료율 음수는 거절한다", async () => {
    const f = await fixture();
    expect(
      await buildCampaignItemsUpdateDraft({ campaignId: f.campaignId, items: [{ dealId: f.outsider, quantity: 1, commissionPerUnit: 1 }] }),
    ).toMatchObject({ ok: false, code: "ITEM_NOT_IN_CAMPAIGN" });
    expect(
      await buildCampaignItemsUpdateDraft({ campaignId: "nope", items: [{ dealId: f.optionA, quantity: 1, commissionPerUnit: 1 }] }),
    ).toMatchObject({ ok: false, code: "CAMPAIGN_NOT_FOUND" });
    // 규칙(셀러 = 수수료율 − 20%p)대로 이미 채워진 줄에 같은 값을 보내면 바꿀 것이 없다.
    await realPrisma.campaignDeal.update({
      where: { campaignId_dealId: { campaignId: f.campaignId, dealId: f.optionA } },
      data: { quantity: 3, actualSales: 30_000, feeRate: 30, sellerMarginRate: 10, costPrice: 7_000 },
    });
    expect(
      await buildCampaignItemsUpdateDraft({ campaignId: f.campaignId, items: [{ dealId: f.optionA, quantity: 3, commissionPerUnit: 3_000 }] }),
    ).toMatchObject({ ok: false, code: "NO_CHANGE" });
    expect(
      await buildCampaignItemsUpdateDraft({ campaignId: f.campaignId, items: [{ dealId: f.optionA, quantity: 1, commissionPerUnit: 1_000 }] }),
    ).toMatchObject({ ok: false, code: "OUT_OF_RANGE" });
  });
});

describe("판매캠페인 품목 수정 — 품목 이름으로 고르기(봇은 하위품목 id 를 모른다)", () => {
  it("옵션 이름만·전체 이름·공백이 달라도 그 품목 줄 하나를 골라 dealId 로 저장한다", async () => {
    const f = await fixture();
    const drafted = await buildCampaignItemsUpdateDraft({
      campaignId: f.campaignId,
      items: [
        { dealName: " 1개 ", quantity: 3, commissionPerUnit: 3_000 },
        { dealName: "가상  상품 - 2개입", quantity: 2, feeRate: 35 },
      ],
    });
    expect(drafted.ok).toBe(true);
    if (!drafted.ok) return;
    expect(drafted.data.items.map((row) => [row.dealId, row.dealName])).toEqual([
      [f.optionA, "가상 상품 - 1개"],
      [f.optionB, "가상 상품 - 2개입"],
    ]);
  });

  it("맞는 줄이 없거나 둘 이상이면 짐작하지 않고 후보 이름을 돌려주고, 두 줄이 같은 품목을 가리키면 거절한다", async () => {
    const f = await fixture();
    const missing = await buildCampaignItemsUpdateDraft({
      campaignId: f.campaignId,
      items: [{ dealName: "3개입", quantity: 1, commissionPerUnit: 1 }],
    });
    expect(missing).toMatchObject({ ok: false, code: "ITEM_NOT_IN_CAMPAIGN" });
    if (!missing.ok) {
      expect(missing.message).toContain("「3개입」 없음");
      expect(missing.message).toContain("「가상 상품 - 2개입」");
    }
    // 판매 조건 자신과 같은 이름의 하위품목이 또 있으면(이름 끝이 겹침) 둘에 걸린다.
    await realPrisma.deal.update({ where: { id: f.optionA }, data: { dealName: "가상 상품 - 가상 상품" } });
    const ambiguous = await buildCampaignItemsUpdateDraft({
      campaignId: f.campaignId,
      items: [{ dealName: "가상 상품", quantity: 1, commissionPerUnit: 1 }],
    });
    expect(ambiguous).toMatchObject({ ok: false, code: "ITEM_NOT_IN_CAMPAIGN" });
    if (!ambiguous.ok) expect(ambiguous.message).toContain("2줄에 걸림");

    const twice = await buildCampaignItemsUpdateDraft({
      campaignId: f.campaignId,
      items: [
        { dealId: f.optionB, quantity: 1, commissionPerUnit: 1 },
        { dealName: "2개입", quantity: 1, commissionPerUnit: 1 },
      ],
    });
    expect(twice).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });
});

describe("판매캠페인 품목 수정 — 승인 반영", () => {
  it("고칠 줄만 바뀌고 나머지 줄은 그대로, 캠페인 합계는 품목 합, 셀러지급액은 품목 셀러 수수료율로 다시 계산된다", async () => {
    const f = await fixture();
    const before = await campaignOf(f.campaignId);
    const { id } = await draftAndPropose({ campaignId: f.campaignId, items: sheetItems(f) }, "정산서 반영");

    const outcome = await approveProposal(id, APPROVER);
    expect(outcome.ok).toBe(true);
    expect((await proposal(id)).status).toBe("EXECUTED");

    const a = await rowOf(f.campaignId, f.optionA);
    expect([a.quantity, Number(a.actualSales), Number(a.feeRate), Number(a.sellerMarginRate), Number(a.costPrice)]).toEqual([
      3, 30_000, 30, 10, 7_000,
    ]);
    const b = await rowOf(f.campaignId, f.optionB);
    expect([b.quantity, Number(b.actualSales), Number(b.feeRate), Number(b.sellerMarginRate), Number(b.costPrice)]).toEqual([
      2, 38_000, 35, 15, 12_350,
    ]);
    const kept = await rowOf(f.campaignId, f.mainId);
    expect([kept.quantity, Number(kept.actualSales), Number(kept.feeRate), Number(kept.sellerMarginRate)]).toEqual([2, 20_000, 20, 10]);

    const after = await campaignOf(f.campaignId);
    expect([after.quantity, Number(after.actualSales), after.itemCount]).toEqual([7, 88_000, 3]);
    // 셀러지급액은 화면 저장의 파생이 품목 요율로 다시 쓴다 — 값 산식은 정본(`campaign-financials`)의 몫이라 바뀌었다는 것만 본다.
    expect(Number(after.sellerExpense ?? 0)).not.toBe(Number(before.sellerExpense ?? 0));
    expect(after.status).toBe("CLOSED");
    const memo = await realPrisma.activityLog.findFirst({
      where: { entityType: "CAMPAIGN", entityId: f.campaignId, type: "MEMO", content: { contains: "정산서 반영" } },
    });
    expect(memo).not.toBeNull();
  });

  it("RELEASE 면 수동 셀러지급액을 풀어 품목 요율로 다시 계산하고, KEEP 이면 수동값을 그대로 둔다", async () => {
    const released = await fixture({ manualSellerExpense: 9_999 });
    const r = await draftAndPropose({ campaignId: released.campaignId, items: sheetItems(released), manualSellerExpense: "RELEASE" });
    expect((await approveProposal(r.id, APPROVER)).ok).toBe(true);
    const afterRelease = await campaignOf(released.campaignId);
    expect(afterRelease.isManualSellerExpense).toBe(false);
    expect(Number(afterRelease.sellerExpense)).not.toBe(9_999);

    const kept = await fixture({ manualSellerExpense: 9_999 });
    const k = await draftAndPropose({ campaignId: kept.campaignId, items: sheetItems(kept), manualSellerExpense: "KEEP" });
    expect((await approveProposal(k.id, APPROVER)).ok).toBe(true);
    const afterKeep = await campaignOf(kept.campaignId);
    expect(afterKeep.isManualSellerExpense).toBe(true);
    expect(Number(afterKeep.sellerExpense)).toBe(9_999);
    expect(Number(afterKeep.actualSales)).toBe(88_000);
  });
});

describe("판매캠페인 품목 수정 — 거절(아무것도 쓰지 않음)", () => {
  it("기안 뒤 화면에서 품목 값이 바뀌었으면 실행하지 않는다", async () => {
    const f = await fixture();
    const { id } = await draftAndPropose({ campaignId: f.campaignId, items: sheetItems(f) });
    await realPrisma.campaignDeal.update({
      where: { campaignId_dealId: { campaignId: f.campaignId, dealId: f.optionA } },
      data: { feeRate: 22 },
    });

    const outcome = await approveProposal(id, APPROVER);
    expect(outcome.ok).toBe(false);
    const saved = await proposal(id);
    expect(saved.status).toBe("FAILED");
    expect(saved.executionError ?? JSON.stringify(saved)).toMatch(/기안 뒤 캠페인 품목이 바뀌었습니다/);
    expect((await rowOf(f.campaignId, f.optionA)).quantity).toBe(0);
    expect(Number((await campaignOf(f.campaignId)).actualSales)).toBe(20_000);
  });

  it("고치지 않는 줄이 바뀌어 캠페인 합계가 달라져도 실행하지 않는다", async () => {
    const f = await fixture();
    const { id } = await draftAndPropose({ campaignId: f.campaignId, items: sheetItems(f) });
    await realPrisma.salesCampaign.update({ where: { id: f.campaignId }, data: { quantity: 5, actualSales: 50_000 } });

    expect((await approveProposal(id, APPROVER)).ok).toBe(false);
    expect((await proposal(id)).status).toBe("FAILED");
    expect((await rowOf(f.campaignId, f.optionB)).quantity).toBe(0);
  });

  it("판매가가 그사이 바뀌어 다시 계산한 값이 달라지면 실행하지 않는다", async () => {
    const f = await fixture();
    const { id } = await draftAndPropose({ campaignId: f.campaignId, items: sheetItems(f) });
    // 지금 값 대조 칸(수량·매출·요율·원가)은 그대로 두고 판매가만 바꾼다 — 재계산 대조가 잡아야 한다.
    await realPrisma.campaignDeal.update({
      where: { campaignId_dealId: { campaignId: f.campaignId, dealId: f.optionA } },
      data: { sellingPrice: 12_000 },
    });

    expect((await approveProposal(id, APPROVER)).ok).toBe(false);
    expect(JSON.stringify(await proposal(id))).toMatch(/판매가가 기안 때와 달라/);
    expect((await rowOf(f.campaignId, f.optionA)).quantity).toBe(0);
  });
});

describe("판매캠페인 품목 수정 — 정산서 판매가 · 셀러 수수료율 직접 지정 · 차감 줄(2026-12-09)", () => {
  /** A: 정산서 판매가 12,000원(지금 10,000원) · 단위당 수수료 3,000원 · 셀러 15% 일괄. */
  const sheetWithPrice = (f: Fixture) => [{ dealId: f.optionA, quantity: 3, commissionPerUnit: 3_000, salePrice: 12_000, sellerMarginRate: 15 }];

  it("초안: 정산서 판매가로 계산하고 셀러 수수료율은 받은 값 그대로, 지금 판매가를 함께 싣는다", async () => {
    const f = await fixture();
    const drafted = await buildCampaignItemsUpdateDraft({ campaignId: f.campaignId, items: sheetWithPrice(f) });
    expect(drafted.ok).toBe(true);
    if (!drafted.ok) return;
    expect(drafted.data.items[0]).toMatchObject({
      sellingPrice: 12_000,
      previousSellingPrice: 10_000,
      next: { quantity: 3, actualSales: 36_000, feeRate: 25, sellerMarginRate: 15, costPrice: 9_000 },
    });
  });

  it("초안: 셀러 수수료율이 총수수료율보다 크면 거절한다", async () => {
    const f = await fixture();
    const refused = await buildCampaignItemsUpdateDraft({
      campaignId: f.campaignId,
      items: [{ dealId: f.optionA, quantity: 3, commissionPerUnit: 3_000, sellerMarginRate: 31 }],
    });
    expect(refused).toMatchObject({ ok: false, code: "OUT_OF_RANGE" });
  });

  it("승인: 판매가·요율이 바뀌고 차감 줄이 정산 부가 항목 뒤에 음수로 붙으며 있던 부가 항목은 그대로다", async () => {
    const f = await fixture();
    await realPrisma.campaignSettlementItem.create({
      data: { campaignId: f.campaignId, invoiceMode: "PURCHASE_RECEIVE", counterparty: "BRAND", amount: 1_000, note: "가상 광고비", sortOrder: 0 },
    });
    const { id, args } = await draftAndPropose({
      campaignId: f.campaignId,
      items: sheetWithPrice(f),
      brandDeductions: [{ note: "유상샘플", amount: 700 }],
    });
    expect(args.expectedCampaign).toMatchObject({ settlementItemCount: 1, settlementItemsTotal: 1_000 });

    expect((await approveProposal(id, APPROVER)).ok).toBe(true);
    const a = await rowOf(f.campaignId, f.optionA);
    expect([Number(a.sellingPrice), a.quantity, Number(a.actualSales), Number(a.feeRate), Number(a.sellerMarginRate), Number(a.costPrice)]).toEqual([
      12_000, 3, 36_000, 25, 15, 9_000,
    ]);
    const items = await realPrisma.campaignSettlementItem.findMany({
      where: { campaignId: f.campaignId },
      orderBy: { sortOrder: "asc" },
    });
    expect(items.map((row: any) => [row.invoiceMode, row.counterparty, Number(row.amount), row.note])).toEqual([
      ["PURCHASE_RECEIVE", "BRAND", 1_000, "가상 광고비"],
      ["SALES_ISSUE", "BRAND", -700, "유상샘플"],
    ]);
  });

  it("차감 줄은 브랜드몰이 아니면 거절하고, 같은 차감이 이미 있으면 거절한다", async () => {
    const ownMall = await fixture({ salesChannel: "OWN_MALL" });
    expect(
      await buildCampaignItemsUpdateDraft({
        campaignId: ownMall.campaignId,
        items: sheetItems(ownMall),
        brandDeductions: [{ note: "유상샘플", amount: 700 }],
      }),
    ).toMatchObject({ ok: false, code: "OUT_OF_RANGE" });

    const f = await fixture();
    await realPrisma.campaignSettlementItem.create({
      data: { campaignId: f.campaignId, invoiceMode: "SALES_ISSUE", counterparty: "BRAND", amount: -700, note: "유상샘플", sortOrder: 0 },
    });
    const duplicate = await buildCampaignItemsUpdateDraft({
      campaignId: f.campaignId,
      items: sheetItems(f),
      brandDeductions: [{ note: "유상샘플", amount: 700 }],
    });
    expect(duplicate).toMatchObject({ ok: false, code: "OUT_OF_RANGE" });
    if (!duplicate.ok) expect(duplicate.message).toContain("이미 있습니다");
  });

  it("정산서 판매가를 줬을 때 기안 뒤 지금 판매가가 바뀌었으면 실행하지 않는다(카드에 보인 「지금」 값 재확인)", async () => {
    const f = await fixture();
    const { id } = await draftAndPropose({ campaignId: f.campaignId, items: sheetWithPrice(f) });
    // 바뀔 값은 정산서 판매가(12,000원)로 같으므로 재계산 대조로는 안 잡힌다 — 지금 판매가 대조가 잡아야 한다.
    await realPrisma.campaignDeal.update({
      where: { campaignId_dealId: { campaignId: f.campaignId, dealId: f.optionA } },
      data: { sellingPrice: 11_000 },
    });

    expect((await approveProposal(id, APPROVER)).ok).toBe(false);
    expect(JSON.stringify(await proposal(id))).toMatch(/판매가가 기안 때와 달라/);
    expect((await rowOf(f.campaignId, f.optionA)).quantity).toBe(0);
  });

  it("기안 뒤 정산 부가 항목이 바뀌었으면 실행하지 않는다", async () => {
    const f = await fixture();
    const { id } = await draftAndPropose({
      campaignId: f.campaignId,
      items: sheetItems(f),
      brandDeductions: [{ note: "유상샘플", amount: 700 }],
    });
    await realPrisma.campaignSettlementItem.create({
      data: { campaignId: f.campaignId, invoiceMode: "SALES_ISSUE", counterparty: "BRAND", amount: 500, note: "가상 항목", sortOrder: 0 },
    });
    expect((await approveProposal(id, APPROVER)).ok).toBe(false);
    expect(JSON.stringify(await proposal(id))).toMatch(/정산 부가 항목/);
    expect((await rowOf(f.campaignId, f.optionA)).quantity).toBe(0);
  });
});
