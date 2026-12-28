import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { groupBy, findMany } = vi.hoisted(() => ({ groupBy: vi.fn(), findMany: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  getPrisma: () => ({
    seller: { findMany },
    sellerAiProfile: { findMany: vi.fn().mockResolvedValue([]) },
    sellersHistory: { groupBy: vi.fn().mockResolvedValue([]) },
    salesCampaign: { groupBy },
  }),
}));

import { loadSellerSummaries } from "@/lib/seller-summary";
import { RUN_STATUSES } from "@/lib/recampaign-timing";

const NOW = new Date("2026-12-28T03:00:00.000Z");
const d = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const isSpanQuery = (args: { by: string[] }) => args.by.includes("endDate");
const seller = (id: string) => ({
  id,
  name: id,
  createdAt: NOW,
  snsType: "INSTAGRAM",
  snsHandle: id,
  histories: [],
  campaigns: [],
  _count: { campaigns: 0 },
});
const row = (over: Record<string, unknown>) => ({
  sellerId: "s1",
  groupId: null,
  startDate: d("2026-06-01"),
  endDate: d("2026-06-05"),
  status: "COMPLETED",
  periodPlaceholderAt: null,
  ...over,
});

describe("loadSellerSummaries — 최근 12개월 판매 기간(salesSpans)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    findMany.mockResolvedValue([seller("s1"), seller("s2")]);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    groupBy.mockReset();
  });

  it("기간 미정은 빼고 날짜·그룹·진행 여부만 싣는다, 판매 없는 셀러는 확인된 빈 배열", async () => {
    groupBy.mockImplementation(async (args) =>
      isSpanQuery(args)
        ? [
            row({ groupId: "g1" }),
            row({ status: "PREPARATION", startDate: d("2027-01-05"), endDate: d("2027-01-08") }),
            row({ status: "PREPARATION", startDate: d("2027-02-01"), endDate: d("2027-02-01"), periodPlaceholderAt: d("2027-02-01") }),
          ]
        : [],
    );
    const [s1, s2] = await loadSellerSummaries();
    expect(s1.salesSpans).toEqual([
      { startDate: "2026-06-01T00:00:00.000Z", endDate: "2026-06-05T00:00:00.000Z", groupId: "g1", run: true },
      { startDate: "2027-01-05T00:00:00.000Z", endDate: "2027-01-08T00:00:00.000Z", groupId: null, run: false },
    ]);
    expect(s2.salesSpans).toEqual([]);
  });

  it("질의 모양: groupBy 한 번 · 관계 필터 없음 · 지난 판매는 RUN_STATUSES, 앞으로는 드랍 아님", async () => {
    groupBy.mockResolvedValue([]);
    await loadSellerSummaries();
    const queries = groupBy.mock.calls.map(([args]) => args).filter(isSpanQuery);
    expect(queries).toHaveLength(1);
    expect(queries[0].where).toEqual({
      endDate: { gte: new Date(NOW.getTime() - 366 * 86_400_000) },
      OR: [{ status: { in: [...RUN_STATUSES] } }, { status: { not: "DROPPED" }, startDate: { gt: NOW } }],
    });
  });

  it("이 질의만 실패하면 필드를 싣지 않고 경고를 남긴다(빈 배열 금지) — 이웃 신호는 그대로", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    groupBy.mockImplementation(async (args) => {
      if (isSpanQuery(args)) throw new Error("boom");
      return [];
    });
    const [s1] = await loadSellerSummaries();
    expect(s1).not.toHaveProperty("salesSpans");
    expect(s1.runCount).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
