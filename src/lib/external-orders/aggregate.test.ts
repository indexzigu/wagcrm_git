import { describe, expect, it } from "vitest";
import { aggregateExternalOrderLines } from "./aggregate";

const at = (iso: string) => new Date(iso);
const LINES = [
  { orderKey: "O1", orderedAt: at("2026-09-01T01:00:00Z"), optionLabel: "A", quantity: 2, amount: 2000, excluded: false },
  { orderKey: "O1", orderedAt: at("2026-09-01T01:00:00Z"), optionLabel: "B", quantity: 1, amount: 500, excluded: false },
  // 2026-09-01 23:30 KST belongs to 09-01 even though it is 14:30Z
  { orderKey: "O2", orderedAt: at("2026-09-01T14:30:00Z"), optionLabel: "A", quantity: 1, amount: 1000, excluded: false },
  // 2026-09-02 00:30 KST
  { orderKey: "O3", orderedAt: at("2026-09-01T15:30:00Z"), optionLabel: "A", quantity: 1, amount: 1000, excluded: false },
  { orderKey: "O4", orderedAt: at("2026-09-02T02:00:00Z"), optionLabel: "A", quantity: 5, amount: 5000, excluded: true },
];

describe("aggregateExternalOrderLines", () => {
  it("counts distinct orders per KST day and skips excluded lines", () => {
    const agg = aggregateExternalOrderLines(LINES, at("2026-09-02T03:00:00Z"));
    expect(agg.daily).toEqual([
      { date: "2026-09-01", orders: 2, revenue: 3500 },
      { date: "2026-09-02", orders: 1, revenue: 1000 },
    ]);
    expect(agg.cumulative).toEqual({ orders: 3, quantity: 5, revenue: 4500 });
    expect(agg.today).toEqual({ orders: 1, quantity: 1, revenue: 1000 });
    expect(agg.items).toEqual([
      { name: "A", orders: 3, quantity: 4, revenue: 4000 },
      { name: "B", orders: 1, quantity: 1, revenue: 500 },
    ]);
  });
});
