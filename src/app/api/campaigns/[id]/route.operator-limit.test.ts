import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_ONLY_REASON } from "@/lib/auth-roles";
import { PATCH } from "./route";

/** operator 의 PATCH 는 현재 상태를 읽은 직후, 무엇이든 쓰기 전에 걸러진다(판정 표는 `operator-limits.test.ts`). */
const findUniqueMock = vi.fn();
const transactionMock = vi.fn();
const updateMock = vi.fn();

vi.mock("@/lib/prisma", () => ({
  getPrisma: () => ({
    salesCampaign: { findUnique: (...args: unknown[]) => findUniqueMock(...args), findMany: async () => [{ status: "COMPLETED" }], update: (...args: unknown[]) => updateMock(...args) },
    $transaction: (...args: unknown[]) => transactionMock(...args),
  }),
}));
vi.mock("@/lib/auth-context", () => ({
  getAuthContext: vi.fn().mockResolvedValue({ userId: "user-2", email: "staff@example.com", role: "operator" }),
}));

const patch = (body: unknown) =>
  PATCH(
    new Request("http://localhost/api/campaigns/c1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "c1" }) },
  );

beforeEach(() => {
  [transactionMock, updateMock].forEach((mock) => mock.mockReset());
  findUniqueMock.mockReset().mockResolvedValue({ id: "c1", status: "SETTLEMENT_IN_PROGRESS", campaignDeals: [] });
});

describe("PATCH /api/campaigns/[id] — operator", () => {
  it.each([{ status: "COMPLETED" }, { isPayoutCompleted: true }, { expectedPayoutDate: "2026-03-05" }, { sellerExpense: 1 }])(
    "%o 는 403 이고 아무것도 쓰지 않는다",
    async (body) => {
      const response = await patch(body);
      expect(response.status).toBe(403);
      expect((await response.json()).reason).toBe(ADMIN_ONLY_REASON);
      expect(transactionMock).not.toHaveBeenCalled();
      expect(updateMock).not.toHaveBeenCalled();
    },
  );

  it("조합의 다른 캠페인이 끝났으면 일정·상태를 바꿀 수 없다", async () => {
    findUniqueMock.mockResolvedValue({ id: "c1", status: "ACTIVE", groupId: "g1", campaignDeals: [] });
    expect((await patch({ status: "SETTLEMENT_WAIT" })).status).toBe(403);
    expect((await patch({ startDate: "2026-03-05" })).status).toBe(403);
    expect(transactionMock).not.toHaveBeenCalled();
  });

  it("끝난 캠페인은 일정도 고칠 수 없다", async () => {
    findUniqueMock.mockResolvedValue({ id: "c1", status: "COMPLETED", campaignDeals: [] });
    expect((await patch({ startDate: "2026-03-05" })).status).toBe(403);
    expect(transactionMock).not.toHaveBeenCalled();
  });
});
