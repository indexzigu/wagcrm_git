import { beforeEach, describe, expect, it, vi } from "vitest";

const { askCategories, listUnconfirmed, learnedCategories, classifyAuto } = vi.hoisted(() => ({
  askCategories: vi.fn(),
  listUnconfirmed: vi.fn(),
  learnedCategories: vi.fn(),
  classifyAuto: vi.fn(),
}));
vi.mock("@/lib/ledger-ai", () => ({ askCategories }));
vi.mock("@/repositories/ledgerRepository", () => ({ ledgerRepository: { listUnconfirmed, learnedCategories, classifyAuto } }));
vi.mock("@/lib/prisma", () => ({
  getPrisma: () => ({
    seller: { findMany: async () => [{ name: "예시셀러", alias: "하나", realName: "김예시" }] },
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
    { counterparty: "가나상점", deposit: false, category: "SUPPLIES", evidence: "TAX_INVOICE", method: "체크" },
    { counterparty: "박예시 월세", deposit: false, category: "RENT", evidence: null, method: "인터넷" },
  ]);
  classifyAuto.mockImplementation(async (ids: string[]) => ids.length);
  askCategories.mockResolvedValue({ categories: ["AD", null], failed: false });
});

describe("autoClassifyLedger", () => {
  it("배운 것, 셀러·거래처, 이름 규칙으로 먼저 정하고 처음 보는 가게만 한 번씩 AI 에게 묻는다", async () => {
    listUnconfirmed.mockResolvedValue([
      row("1", "가나상점"),
      row("2", "김예시", { method: "인터넷" }),
      row("3", "예시브랜드", { amount: 5000, method: "" }),
      row("4", "동네약국"),
      row("5", "처음보는곳"),
      row("6", "처음보는곳"),
      // 셀러 별칭이 들어 있을 뿐인 카드 결제다.
      row("7", "하나"),
    ]);
    expect(await autoClassifyLedger()).toEqual({ classified: 6, aiFailed: false });
    expect(askCategories).toHaveBeenCalledTimes(1);
    const [shops, examples] = askCategories.mock.calls[0];
    expect(shops).toEqual(["처음보는곳", "하나"]);
    expect(examples.map((item: { counterparty: string }) => item.counterparty)).toEqual(["가나상점"]);
    expect(classifyAuto.mock.calls).toEqual([
      [["1"], { category: "SUPPLIES", evidence: "TAX_INVOICE" }],
      [["2"], { category: "SELLER_FEE", evidence: null }],
      [["3"], { category: "COMMISSION", evidence: null }],
      [["4"], { category: "PERSONAL", evidence: null }],
      [["5", "6"], { category: "AD", evidence: "CARD" }, { onlyEmpty: true }],
    ]);
  });

  it("이체한 사람 이름은 AI 에게 보내지 않는다", async () => {
    listUnconfirmed.mockResolvedValue([row("1", "홍길동 월세", { method: "인터넷" }), row("2", "남궁예시", { method: "인터넷" })]);
    expect(await autoClassifyLedger()).toEqual({ classified: 0, aiFailed: false });
    expect(askCategories).not.toHaveBeenCalled();
  });

  it("이미 자동으로 넣은 거래는 배운 분류가 다를 때만 바꾼다", async () => {
    listUnconfirmed.mockResolvedValue([
      row("1", "가나상점", { category: "AD", evidence: "CARD" }),
      row("2", "가나상점", { category: "SUPPLIES", evidence: "TAX_INVOICE" }),
      row("3", "처음보는곳", { category: "AD", evidence: "CARD" }),
    ]);
    expect((await autoClassifyLedger()).classified).toBe(1);
    expect(classifyAuto.mock.calls).toEqual([[["1"], { category: "SUPPLIES", evidence: "TAX_INVOICE" }]]);
    expect(askCategories).not.toHaveBeenCalled();
  });
});
