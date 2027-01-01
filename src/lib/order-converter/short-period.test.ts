import { describe, expect, it } from "vitest";
import { shortPeriod } from "./short-period";

describe("shortPeriod", () => {
  it("연도를 떼고 쓴다", () => expect(shortPeriod("2026.12.12 ~ 2026.12.28")).toBe("12.12 ~ 12.28"));
  it("끝난 캠페인은 연도를 두 자리로 남긴다", () =>
    expect(shortPeriod("2026.12.24 ~ 2027.01.03", { withYear: true })).toBe("26.12.24 ~ 27.01.03"));
  it("모양이 다르면 그대로 둔다", () => expect(shortPeriod("기간 미정")).toBe("기간 미정"));
});
