import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectedMismatchRejection, lineItemGrossSalesRejection } from "../settlement-amount-guards";
import {
  precheckSettlementAmountDraft,
  type SettlementAmountDraftPrecheckClient,
} from "../settlement-amount-draft-precheck";

const campaignFindUnique = vi.fn();
const dealCount = vi.fn();
const client = {
  salesCampaign: { findUnique: campaignFindUnique },
  campaignDeal: { count: dealCount },
} as unknown as SettlementAmountDraftPrecheckClient;

const campaign = (overrides: Record<string, unknown> = {}) => ({
  id: "camp-1",
  actualSales: null,
  settlementSales: null,
  sellerExpense: null,
  taxExpense: null,
  operatingExpense: null,
  miscExpense: null,
  settlementSupplyCost: null,
  ...overrides,
});

beforeEach(() => {
  campaignFindUnique.mockReset();
  dealCount.mockReset();
});

describe("precheckSettlementAmountDraft — 승인해도 실패할 정산 금액 수정 기안은 기안 시점에 거절한다", () => {
  it("저장값이 기안자가 본 값과 같으면 통과한다(Decimal 비교)", async () => {
    campaignFindUnique.mockResolvedValue(campaign({ settlementSupplyCost: new Prisma.Decimal("1350000") }));
    const result = await precheckSettlementAmountDraft(client, {
      campaignId: "camp-1",
      field: "settlementSupplyCost",
      expectedCurrentKrw: 1_350_000,
    });
    expect(result).toEqual({ ok: true });
  });

  it("저장값이 다르면 승인 실행기와 같은 문구로 거절한다", async () => {
    const current = new Prisma.Decimal("900000");
    campaignFindUnique.mockResolvedValue(campaign({ settlementSales: current }));
    const result = await precheckSettlementAmountDraft(client, {
      campaignId: "camp-1",
      field: "settlementSales",
      expectedCurrentKrw: 1_000_000,
    });
    expect(result).toEqual({ ok: false, detail: expectedMismatchRejection("settlementSales", current, 1_000_000) });
    expect(result).toMatchObject({ detail: expect.stringContaining("현재 값이 기안 때와 다릅니다") });
  });

  it("비어 있음(null)을 0원으로 본 기안은 거절한다 — null ≠ 0", async () => {
    campaignFindUnique.mockResolvedValue(campaign({ settlementSupplyCost: null }));
    const result = await precheckSettlementAmountDraft(client, {
      campaignId: "camp-1",
      field: "settlementSupplyCost",
      expectedCurrentKrw: 0,
    });
    expect(result.ok).toBe(false);
  });

  it("0원을 비어 있음(null)으로 본 기안도 거절한다", async () => {
    campaignFindUnique.mockResolvedValue(campaign({ settlementSupplyCost: new Prisma.Decimal(0) }));
    const result = await precheckSettlementAmountDraft(client, {
      campaignId: "camp-1",
      field: "settlementSupplyCost",
      expectedCurrentKrw: null,
    });
    expect(result.ok).toBe(false);
  });

  it("품목이 있는 캠페인의 총 거래액 수정은 값이 맞아도 승인 실행기와 같은 문구로 거절한다", async () => {
    campaignFindUnique.mockResolvedValue(campaign({ actualSales: new Prisma.Decimal("5000000") }));
    dealCount.mockResolvedValue(2);
    const result = await precheckSettlementAmountDraft(client, {
      campaignId: "camp-1",
      field: "actualSales",
      expectedCurrentKrw: 5_000_000,
    });
    expect(result).toEqual({ ok: false, detail: lineItemGrossSalesRejection("actualSales", 2) });
    expect(dealCount).toHaveBeenCalledWith({ where: { campaignId: "camp-1" } });
  });

  it("품목 거절이 값 불일치보다 먼저다 — 승인 실행기와 같은 순서", async () => {
    campaignFindUnique.mockResolvedValue(campaign({ actualSales: new Prisma.Decimal("1") }));
    dealCount.mockResolvedValue(1);
    const result = await precheckSettlementAmountDraft(client, {
      campaignId: "camp-1",
      field: "actualSales",
      expectedCurrentKrw: 999,
    });
    expect(result).toEqual({ ok: false, detail: lineItemGrossSalesRejection("actualSales", 1) });
  });

  it("품목이 없는 캠페인의 총 거래액 수정은 값만 맞으면 통과한다", async () => {
    campaignFindUnique.mockResolvedValue(campaign({ actualSales: null }));
    dealCount.mockResolvedValue(0);
    const result = await precheckSettlementAmountDraft(client, {
      campaignId: "camp-1",
      field: "actualSales",
      expectedCurrentKrw: null,
    });
    expect(result).toEqual({ ok: true });
  });

  it("총 거래액이 아닌 칸은 품목 표를 읽지 않는다", async () => {
    campaignFindUnique.mockResolvedValue(campaign({ miscExpense: null }));
    await precheckSettlementAmountDraft(client, { campaignId: "camp-1", field: "miscExpense", expectedCurrentKrw: null });
    expect(dealCount).not.toHaveBeenCalled();
  });

  it("캠페인 조회는 명시 select 다 — 봇 역할에 닫힌 칸에 닿지 않게", async () => {
    campaignFindUnique.mockResolvedValue(campaign());
    await precheckSettlementAmountDraft(client, { campaignId: "camp-1", field: "taxExpense", expectedCurrentKrw: null });
    const [args] = campaignFindUnique.mock.calls[0] as [{ where: unknown; select?: Record<string, unknown> }];
    expect(args.where).toEqual({ id: "camp-1" });
    expect(args.select).toBeDefined();
    expect(Object.keys(args.select ?? {})).toContain("taxExpense");
  });

  it("캠페인이 없으면 거절한다", async () => {
    campaignFindUnique.mockResolvedValue(null);
    const result = await precheckSettlementAmountDraft(client, {
      campaignId: "camp-x",
      field: "settlementSales",
      expectedCurrentKrw: null,
    });
    expect(result).toMatchObject({ ok: false, detail: expect.stringContaining("찾을 수 없습니다") });
  });
});
