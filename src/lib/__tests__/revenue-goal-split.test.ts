import { describe, expect, it } from "vitest";
import { parseAmount, remainingMonthlyTarget, splitRemainingEvenly, sumMonthlyTargets } from "../revenue-goal-split";

const year = (filled: Record<number, number>) => Array.from({ length: 12 }, (_, i) => filled[i + 1] ?? null);

describe("매출 목표 나누기", () => {
  it("빈 달에만 만원 단위로 나누고 합계가 연간 목표와 정확히 맞는다", () => {
    const annual = 100_000_001;
    const result = splitRemainingEvenly(annual, year({ 1: 30_000_000 }))!;
    expect(result[0]).toBe(30_000_000);
    expect(result.slice(1, 11).every((v) => v! % 10_000 === 0)).toBe(true);
    expect(sumMonthlyTargets(result)).toBe(annual);
  });

  it("0 으로 적은 달은 빈 달이 아니다", () => {
    expect(splitRemainingEvenly(1_200_000, year({ 3: 0 }))![2]).toBe(0);
  });

  it("나눌 것이 없으면 null — 연간 목표 없음 · 이미 넘침 · 빈 달 없음", () => {
    expect(splitRemainingEvenly(null, year({}))).toBeNull();
    expect(splitRemainingEvenly(100, year({ 1: 200 }))).toBeNull();
    expect(splitRemainingEvenly(100, Array(12).fill(1))).toBeNull();
    expect(remainingMonthlyTarget(100, year({ 1: 200 }))).toBe(-100);
  });

  it("달마다 만원이 안 되면 마지막 빈 달에만 넣는다", () => {
    const result = splitRemainingEvenly(50_000, year({}))!;
    expect(result[11]).toBe(50_000);
    expect(result.slice(0, 11).every((v) => v === null)).toBe(true);
  });

  it("친 금액을 읽는다 — 쉼표는 빼고 소수점 뒤는 버리며, 빈 칸은 0 이 아니라 미정이다", () => {
    expect(parseAmount("250,000,000")).toBe(250_000_000);
    expect(parseAmount("12,000.50")).toBe(12_000);
    expect(parseAmount("0")).toBe(0);
    expect(parseAmount("")).toBeNull();
  });
});
