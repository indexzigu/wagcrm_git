// 봇 정산 확정 기안 시점 사전 점검 — 승인해도 적용될 수 없는 요청은 기안(승인 대기)을 아예 만들지 않는다.
// 승인 시점 검사(write-actions/confirm-settlement.ts)는 그대로 안전망으로 남는다(케이스 4).
import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";

vi.mock("@/lib/activity-log", () => ({ recordActivityChange: vi.fn() }));
vi.mock("@/lib/agent/write-actions/types", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agent/write-actions/types")>()),
  assertEntityExists: vi.fn(),
}));
vi.mock("@/services/campaignInvoiceService", () => ({
  campaignInvoiceService: {
    gateAutoCompletion: vi.fn(async (_db: unknown, _id: string, _prev: string, status: string | null | undefined) => ({
      status: status ?? undefined,
      blockedReason: null,
    })),
  },
}));
vi.mock("@/lib/settlement-flag-write", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/settlement-flag-write")>()),
  writeSettlementFlags: vi.fn(async () => ({ ok: true })),
}));

import { precheckSettlementDraft } from "../settlement-draft-precheck";
import { confirmSettlementAction } from "../write-actions/confirm-settlement";
import { resolveSettlementConfirmPlan } from "@/lib/settlement-confirm-preview";

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: "camp-1",
    groupId: null,
    group: null,
    salesChannel: "OWN_MALL_NAVER",
    status: "SETTLEMENT_IN_PROGRESS",
    startDate: new Date("2026-10-01T00:00:00.000Z"),
    endDate: new Date("2026-10-07T00:00:00.000Z"),
    periodPlaceholderAt: null,
    isDepositReceived: false,
    isPayoutCompleted: false,
    isSupplierPayoutCompleted: false,
    actualSales: 100000,
    sellerExpense: 0,
    settlementSales: 100000,
    actualPayoutAmount: 100000,
    settlementGoodsCost: 50000,
    ...overrides,
  };
}

function txFor(current: () => ReturnType<typeof row> | null) {
  return {
    salesCampaign: {
      findUnique: vi.fn(async () => current()),
      findMany: vi.fn(async () => [current()].filter(Boolean)),
    },
  } as unknown as Prisma.TransactionClient;
}

describe("precheckSettlementDraft", () => {
  it("자사몰에서 공급사 지급 전에 셀러 지급(payout)을 요청하면 상태기계 사유로 거절한다", async () => {
    const tx = txFor(() => row());
    const result = await precheckSettlementDraft(tx, { campaignId: "camp-1", target: "payout" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.detail).toContain("공급사 지급 완료가 선행되어야 처리할 수 있습니다.");
    expect(result.detail).toContain("CRM 화면에서");
  });

  it("공급사 지급이 끝났으면 셀러 지급 요청은 통과한다", async () => {
    const tx = txFor(() => row({ isSupplierPayoutCompleted: true }));
    await expect(precheckSettlementDraft(tx, { campaignId: "camp-1", target: "payout" })).resolves.toEqual({ ok: true });
  });

  it("이미 지급 완료된 정산은 거절한다", async () => {
    const tx = txFor(() => row({ isSupplierPayoutCompleted: true, isPayoutCompleted: true }));
    const result = await precheckSettlementDraft(tx, { campaignId: "camp-1", target: "payout" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.detail).toContain("이미 지급 완료된 정산입니다.");
  });

  it("자사몰에는 입금 확정 칸이 없어 deposit 요청은 거절한다", async () => {
    const tx = txFor(() => row());
    const result = await precheckSettlementDraft(tx, { campaignId: "camp-1", target: "deposit" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.detail).toContain("이 판매채널에는 입금 확정 절차가 없습니다.");
  });

  it("공급사 지급(supplierPayout)은 미완료면 통과하고 이미 완료면 거절한다", async () => {
    const open = txFor(() => row());
    await expect(precheckSettlementDraft(open, { campaignId: "camp-1", target: "supplierPayout" })).resolves.toEqual({ ok: true });
    const done = txFor(() => row({ isSupplierPayoutCompleted: true }));
    const result = await precheckSettlementDraft(done, { campaignId: "camp-1", target: "supplierPayout" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.detail).toContain("이미 공급사 지급 완료된 정산입니다.");
  });

  it("캠페인이 없으면 거절한다", async () => {
    const tx = txFor(() => null);
    const result = await precheckSettlementDraft(tx, { campaignId: "camp-none", target: "payout" });
    expect(result.ok).toBe(false);
  });

  it("사전 점검을 통과한 뒤 승인 전에 상태가 바뀌면 승인 시점 검사가 여전히 거절한다(안전망 유지)", async () => {
    let current = row({ isSupplierPayoutCompleted: true });
    const tx = txFor(() => current);
    await expect(precheckSettlementDraft(tx, { campaignId: "camp-1", target: "payout" })).resolves.toEqual({ ok: true });

    // 승인 전에 오너가 화면에서 이미 지급을 끝냈다.
    current = row({ isSupplierPayoutCompleted: true, isPayoutCompleted: true });
    await expect(
      confirmSettlementAction.handler({ campaignId: "camp-1", target: "payout" }, "tester", tx),
    ).rejects.toThrow(/이미 지급 완료된 정산입니다/);
  });

  it("묶음 캠페인: 멤버 행 플래그가 낡아도 묶음 스칼라 스냅샷으로 판정하고, 승인 시점 계획과 같은 판정을 낸다", async () => {
    const group = {
      id: "group-1",
      isDepositReceived: false,
      isPayoutCompleted: false,
      isSupplierPayoutCompleted: true,
    };
    // 멤버 행은 낡은 false, 묶음은 공급사 지급 완료.
    const tx = txFor(() => row({ groupId: "group-1", group, isSupplierPayoutCompleted: false }));
    const pre = await precheckSettlementDraft(tx, { campaignId: "camp-1", target: "payout" });
    const plan = await resolveSettlementConfirmPlan(tx, "camp-1", "payout");
    expect(pre.ok).toBe(true);
    expect(plan?.validity.ok).toBe(true);

    // 반대로 묶음이 아직 미지급이면 멤버 행이 true 여도 둘 다 거절한다.
    const stale = txFor(() =>
      row({ groupId: "group-1", group: { ...group, isSupplierPayoutCompleted: false }, isSupplierPayoutCompleted: true }),
    );
    const preStale = await precheckSettlementDraft(stale, { campaignId: "camp-1", target: "payout" });
    const planStale = await resolveSettlementConfirmPlan(stale, "camp-1", "payout");
    expect(preStale.ok).toBe(false);
    expect(planStale?.validity.ok).toBe(false);
    if (!preStale.ok && planStale && !planStale.validity.ok) {
      expect(preStale.detail).toContain(planStale.validity.reason);
    }
  });
});
