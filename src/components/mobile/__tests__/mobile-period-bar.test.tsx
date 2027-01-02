import { describe, expect, it } from "vitest";
import { periodProgress } from "../mobile-period-bar";

describe("periodProgress", () => {
  it.each([
    ["시작 전", "2026-07-15", 0],
    ["첫날", "2026-07-20", 0.1],
    ["가운데", "2026-07-24", 0.5],
    ["마지막 날", "2026-07-29", 1],
    ["끝난 뒤", "2026-08-10", 1],
  ])("%s", (_label, on, expected) => {
    expect(periodProgress("2026-07-20T00:00:00.000Z", "2026-07-29T00:00:00.000Z", on)).toBeCloseTo(expected);
  });

  it("하루짜리 판매는 그날 다 찬다", () => {
    expect(periodProgress("2026-07-20", "2026-07-20", "2026-07-20")).toBe(1);
  });
});
