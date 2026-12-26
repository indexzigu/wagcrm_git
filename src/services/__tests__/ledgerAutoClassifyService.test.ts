import { beforeEach, describe, expect, it, vi } from "vitest";

const { askCategories, listUnconfirmed, learnedCategories, classifyAuto } = vi.hoisted(() => ({
  askCategories: vi.fn(),
  listUnconfirmed: vi.fn(),
  learnedCategories: vi.fn(),
  classifyAuto: vi.fn(),
}));
vi.mock("@/lib/ledger-ai", async (original) => ({ ...(await original<object>()), askCategories }));
vi.mock("@/repositories/ledgerRepository", () => ({ ledgerRepository: { listUnconfirmed, learnedCategories, classifyAuto } }));
vi.mock("@/lib/prisma", () => ({
  getPrisma: () => ({
    seller: { findMany: async () => [{ name: "예시셀러", alias: null, realName: "김예시" }] },
    partner: { findMany: async () => [{ name: "예시브랜드" }] },
  }),
}));

import type { LedgerRow } from "@/lib/ledger-book";
import { autoClassifyLedger } from "../ledgerAutoClassifyService";

const row = (id: string, counterparty: string, over: Partial<LedgerRow> = {}): LedgerRow => ({
  id, date: "2026-12-01", amount: -1000, counterparty, method: "체크", category: null, evidence: null, confirmed: false, ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  learnedCategories.mockResolvedValue([
    { counterparty: "가나상점", deposit: false, category: "SUPPLIES", evidence: "TAX_INVOICE" },
    { counterparty: "박예시", deposit: false, category: "PERSONAL", evidence: null },
  ]);
  classifyAuto.mockImplementation(async (ids: string[]) => ids.length);
  askCategories.mockResolvedValue(["AD"]);
});

describe("autoClassifyLedger", () => {
  it("배운 것, 셀러·거래처, 이름 규칙으로 먼저 정하고 처음 보는 곳만 한 번씩 AI 에게 묻는다", async () => {
    listUnconfirmed.mockResolvedValue([
      row("1", "가나상점"),
      row("2", "김예시", { method: "인터넷" }),
      row("3", "예시브랜드", { amount: 5000, method: "" }),
      row("4", "동네약국"),
      row("5", "처음보는곳"),
      row("6", "처음보는곳"),
      row("7", "홍길동", { method: "인터넷" }),
    ]);
    expect(await autoClassifyLedger({ ai: true })).toBe(6);
    expect(askCategories.mock.calls).toEqual([
      [
        [{ counterparty: "처음보는곳", method: "체크", deposit: false }],
        [{ counterparty: "가나상점", deposit: false, category: "SUPPLIES", evidence: "TAX_INVOICE" }],
      ],
    ]);
    expect(classifyAuto.mock.calls).toEqual([
      [["1"], { category: "SUPPLIES", evidence: "TAX_INVOICE" }],
      [["2"], { category: "SELLER_FEE", evidence: null }],
      [["3"], { category: "COMMISSION", evidence: null }],
      [["4"], { category: "PERSONAL", evidence: null }],
      [["5", "6"], { category: "AD", evidence: "CARD" }],
    ]);
  });

  it("고친 분류는 확인 전 거래가 따라가고, 이미 같으면 그대로 둔다", async () => {
    listUnconfirmed.mockResolvedValue([
      row("1", "가나상점", { category: "AD", evidence: "CARD" }),
      row("2", "가나상점", { category: "SUPPLIES", evidence: "TAX_INVOICE" }),
      row("3", "처음보는곳", { category: "AD", evidence: "CARD" }),
      row("4", "처음보는곳"),
    ]);
    expect(await autoClassifyLedger({ ai: false })).toBe(1);
    expect(classifyAuto.mock.calls).toEqual([[["1"], { category: "SUPPLIES", evidence: "TAX_INVOICE" }]]);
    expect(askCategories).not.toHaveBeenCalled();
  });
});
