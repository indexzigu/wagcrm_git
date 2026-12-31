/** 두 탭의 거래가 날짜로 나뉘어 한 번만 들어간다. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { addNew, sourceEdges } = vi.hoisted(() => ({ addNew: vi.fn(), sourceEdges: vi.fn() }));
vi.mock("@/repositories/ledgerRepository", () => ({ ledgerRepository: { addNew, sourceEdges } }));
vi.mock("@/services/ledgerAutoClassifyService", () => ({ autoClassifyLedger: async () => ({ classified: 0, aiFailed: false }) }));

import { importBankRows, importOldRows } from "../bankRowImportService";

const sheet = (day: string) => `출금\t\t가게\t\t카드\t\t\t${day}\t100\t`;
const bank = (day: string) => `${day}\t09:00:00\t100\t\t900\t가게\t체크\t\t가게`;
const added = () => addNew.mock.calls[0][0].map((row: { bankKey: string }) => row.bankKey.split("|").find((part) => /^\d{4}-/.test(part)));

beforeEach(() => {
  addNew.mockReset().mockImplementation(async (rows: unknown[]) => rows.length);
  sourceEdges.mockReset().mockResolvedValue({ firstBankDay: "2026-09-26", lastSheetDay: null });
});

describe("시트의 두 탭 넣기", () => {
  it("거래내역 탭은 통장 거래가 시작되기 전날까지만 넣고, 장부를 만들기 전 해도 넣는다", async () => {
    const result = await importOldRows([sheet("25-08-01"), sheet("26-09-25"), sheet("26-09-26"), sheet("26-12-01")].join("\n"), "a");
    expect(added()).toEqual(["2025-08-01", "2026-09-25"]);
    expect(result).toMatchObject({ added: 2, skipped: 0, overlapped: 2, unreadable: [] });
  });

  it("통장 거래가 아직 없으면 거래내역 탭을 넣지 않는다 — 나중에 통장 거래와 겹친다", async () => {
    sourceEdges.mockResolvedValue({ firstBankDay: null, lastSheetDay: null });
    expect(await importOldRows(sheet("25-08-01"), "a")).toHaveProperty("error");
    expect(addNew).not.toHaveBeenCalled();
  });

  it("거래내역 탭에 못 읽는 줄이나 볼 수 없는 달의 줄이 있으면 아무것도 넣지 않는다", async () => {
    for (const bad of ["", "20-08-01"]) expect(await importOldRows([sheet("25-08-01"), sheet(bad)].join("\n"), "a")).toHaveProperty("error");
    expect(addNew).not.toHaveBeenCalled();
  });

  it("옛 거래를 옮긴 날짜의 통장 거래는 다시 넣지 않는다", async () => {
    sourceEdges.mockResolvedValue({ firstBankDay: "2026-09-26", lastSheetDay: "2026-09-25" });
    const result = await importBankRows([bank("2026-09-25"), bank("2026-09-26")].join("\n"), "a");
    expect(added()).toEqual(["2026-09-26"]);
    expect(result).toMatchObject({ added: 1, skipped: 0, overlapped: 1 });
  });

  it("넣은 거래와 건너뛴 거래를 통틀어 가장 늦은 거래 시각을 돌려준다", async () => {
    sourceEdges.mockResolvedValue({ firstBankDay: null, lastSheetDay: "2026-09-26" });
    const result = await importBankRows([bank("2026-09-25"), bank("2026-09-27"), bank("2026-09-26")].join("\n"), "a");
    expect(result?.latestOccurredAt).toEqual(new Date("2026-09-27T09:00:00+09:00"));
    expect(result).toMatchObject({ added: 1, overlapped: 2 });
  });

  it("내일보다 먼 날짜(오타)의 거래는 최신 거래 시각으로 치지 않는다", async () => {
    sourceEdges.mockResolvedValue({ firstBankDay: null, lastSheetDay: null });
    const result = await importBankRows([bank("2026-09-27"), bank("2099-01-01")].join("\n"), "a");
    expect(result?.latestOccurredAt).toEqual(new Date("2026-09-27T09:00:00+09:00"));
  });
});
