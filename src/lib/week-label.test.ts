import { describe, expect, it } from "vitest";
import { formatMonthDay, formatWeekRange } from "./week-label";

describe("week-label", () => {
  const monday = new Date("2026-12-28T00:00:00Z");
  it("월.일로 쓴다", () => expect(formatMonthDay(monday)).toBe("12.28"));
  it("해를 넘기는 주도 월요일부터 일요일까지 쓴다", () => expect(formatWeekRange(monday)).toBe("12.28 ~ 1.3"));
});
