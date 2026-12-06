import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedOrderLine } from "./parse-order-sheet";

const calls: { op: string; args: unknown }[] = [];
const record = (op: string) => (args: unknown) => {
  calls.push({ op, args });
  return Promise.resolve({ count: Array.isArray((args as { data?: unknown[] })?.data) ? (args as { data: unknown[] }).data.length : 0 });
};
const tx = {
  externalOrderLine: { deleteMany: record("lines.delete"), createMany: record("lines.create") },
  buyerIdentity: { deleteMany: record("ids.delete"), createMany: record("ids.create") },
  buyerMatchKey: { createMany: record("keys.create") },
};
vi.mock("@/lib/prisma", () => ({
  getPrisma: () => ({ $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) }),
}));

const ORIGINAL_KEY = process.env.ENCRYPTION_KEY;
beforeAll(() => {
  process.env.ENCRYPTION_KEY = "test-key-for-buyer-identity-0000";
});
afterAll(() => {
  if (ORIGINAL_KEY === undefined) delete process.env.ENCRYPTION_KEY;
  else process.env.ENCRYPTION_KEY = ORIGINAL_KEY;
});
beforeEach(() => {
  calls.length = 0;
});

const line = (n: number): ParsedOrderLine => ({
  orderKey: `O-${n}`,
  lineKey: `O-${n}#a`,
  orderedAt: new Date("2026-09-01T01:00:00Z"),
  optionLabel: "옵션A",
  quantity: 1,
  amount: 1000,
  rawStatus: null,
  excluded: false,
  identity: { buyerName: "가", buyerPhone: "010-1111-2222", address: "서울 테스트로 1" },
});

describe("replaceCampaignExternalOrders", () => {
  it("deletes the previous upload before inserting, so re-upload replaces instead of doubling", async () => {
    const { replaceCampaignExternalOrders } = await import("./store");
    await replaceCampaignExternalOrders("c1", [line(1), line(2)]);
    const first = calls.map((c) => c.op);
    calls.length = 0;
    await replaceCampaignExternalOrders("c1", [line(1), line(2)]);
    expect(calls.map((c) => c.op)).toEqual(first);
    expect(first.indexOf("lines.delete")).toBeLessThan(first.indexOf("lines.create"));
    expect(first.indexOf("ids.delete")).toBeLessThan(first.indexOf("ids.create"));
    const created = calls.find((c) => c.op === "lines.create")?.args as { data: unknown[] };
    expect(created.data).toHaveLength(2);
  });

  it("stores identity only encrypted and keys only as hashes", async () => {
    const { replaceCampaignExternalOrders } = await import("./store");
    await replaceCampaignExternalOrders("c1", [line(1)]);
    const payload = JSON.stringify(calls.filter((c) => c.op !== "lines.delete" && c.op !== "ids.delete"));
    expect(payload).not.toContain("010-1111-2222");
    expect(payload).not.toContain("01011112222");
    expect(payload).not.toContain("서울 테스트로");
    const keys = calls.find((c) => c.op === "keys.create")?.args as { data: { keyType: string; salesCampaignId: string }[] };
    expect(keys.data.map((k) => k.keyType).sort()).toEqual(["ADDR", "NAME_ADDR", "NAME_PHONE", "PHONE"]);
    expect(keys.data.every((k) => k.salesCampaignId === "c1")).toBe(true);
  });

  it("keeps cancelled lines as order rows but gives them no buyer identity", async () => {
    const { replaceCampaignExternalOrders } = await import("./store");
    await replaceCampaignExternalOrders("c1", [line(1), { ...line(2), excluded: true }]);
    const ids = calls.find((c) => c.op === "ids.create")?.args as { data: unknown[] };
    const lines = calls.find((c) => c.op === "lines.create")?.args as { data: { excluded: boolean; identityId: string | null }[] };
    expect(ids.data).toHaveLength(1);
    expect(lines.data).toHaveLength(2);
    expect(lines.data.find((l) => l.excluded)?.identityId).toBeNull();
  });
});
