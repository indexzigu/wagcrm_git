/** 시트에서 옮긴 옛 거래(잔액 모름)는 거래내역에만 나오고, 옛 달을 보아도 일정과 잔액은 그대로다. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { listRange, findCampaigns } = vi.hoisted(() => ({ listRange: vi.fn(), findCampaigns: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  getPrisma: () => ({ naverSettlementCase: { findMany: async () => [] }, salesCampaign: { findMany: findCampaigns } }),
}));
vi.mock("@/repositories/cashBalanceRepository", () => ({ cashBalanceRepository: { findLatest: async () => null } }));
vi.mock("@/repositories/ledgerRepository", () => ({
  hasBalance: (move: { balance: number | null }) => move.balance != null,
  ledgerRepository: { listRange, balanceBefore: async () => null, learnedCategories: async () => [], listLinkedBefore: async () => [] },
}));

import * as plan from "../cash-flow-plan";
import { getCashFlowPageData } from "../cash-flow-data";

const now = new Date("2026-12-29T03:00:00Z");
const move = (id: string, at: string, balance: number | null) => ({
  id, at, date: at.slice(0, 10), amount: -100, balance, counterparty: id, method: "", category: null, evidence: null,
  confirmed: false, spentBy: null, campaignId: null, moneySlot: null,
});

beforeEach(() => {
  findCampaigns.mockReset().mockResolvedValue([]);
  listRange.mockReset().mockResolvedValue([move("옛것", "2026-12-28T00:00:00.000Z", null), move("통장", "2026-12-28T00:00:01.000Z", 900)]);
});

describe("getCashFlowPageData", () => {
  it("잔액을 모르는 거래는 일정에 넘기지 않고 거래내역에는 보인다", async () => {
    const build = vi.spyOn(plan, "buildCashFlowPlan");
    const data = await getCashFlowPageData(now);
    const { bank } = build.mock.calls[0][0];
    expect([bank.moves, bank.olderUnlinked].map((moves) => moves.map(({ id }) => id))).toEqual([["통장"], ["통장"]]);
    expect(data.plan.balance).toBe(900);
    expect(data.ledger.items.map((item) => [item.counterparty, item.balance])).toEqual([["통장", 900], ["옛것", null]]);
  });

  it("옛 달을 보아도 일정에 쓰는 캠페인은 이번 달을 볼 때와 같다", async () => {
    // 이번 달 초의 거래에 이어 둔 캠페인도 빠지지 않는다.
    const early = { ...move("월초", "2026-12-02T00:00:00.000Z", 1000), campaignId: "c1", moneySlot: "payout" };
    const at = new Date(early.at);
    listRange.mockImplementation(async (from: Date, to: Date) => (at >= from && at < to ? [early] : []));
    await getCashFlowPageData(now);
    const current = findCampaigns.mock.calls[0][0];
    findCampaigns.mockClear();
    await getCashFlowPageData(now, "2024-11");
    expect(findCampaigns).toHaveBeenCalledTimes(2);
    expect(findCampaigns.mock.calls[1][0]).toEqual(current);
    expect(JSON.stringify(current)).toContain('"c1"');
  });
});
