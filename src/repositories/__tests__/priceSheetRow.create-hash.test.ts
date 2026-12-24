import { beforeEach, describe, expect, it, vi } from "vitest";

const createMock = vi.hoisted(() => vi.fn());
const createManyMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({
  getPrisma: () => ({ priceSheetRow: { create: createMock, createMany: createManyMock } }),
}));

import { PriceSheetRowRepository } from "../priceSheetRepository";

type SavedRow = { rowHash: string; rawCells: unknown };
// sqlite 는 행마다 create, postgres 는 createMany 로 저장한다 — 어느 쪽이든 저장된 행만 본다.
const savedRows = (): SavedRow[] => [
  ...createMock.mock.calls.map(([arg]) => (arg as { data: SavedRow }).data),
  ...createManyMock.mock.calls.flatMap(([arg]) => (arg as { data: SavedRow[] }).data),
];

describe("PriceSheetRowRepository.createMany — 지문", () => {
  beforeEach(() => {
    createMock.mockReset().mockResolvedValue({});
    createManyMock.mockReset().mockResolvedValue({ count: 1 });
  });

  it("hashCells 가 있으면 지문만 그 값으로 내고 원본 셀은 그대로 저장한다", async () => {
    const rawCells = { "0": "새 값" };
    const hashCells = { "0": "옛 값" };
    await PriceSheetRowRepository.createMany("sheet-1", [
      { rowIndex: 1, rawCells, hashCells },
      { rowIndex: 2, rawCells },
    ]);
    const [withHashCells, without] = savedRows();
    expect(withHashCells.rowHash).toBe(PriceSheetRowRepository.computeRowHash("sheet-1", hashCells));
    expect(JSON.stringify(withHashCells.rawCells)).toContain("새 값");
    expect(without.rowHash).toBe(PriceSheetRowRepository.computeRowHash("sheet-1", rawCells));
  });
});
