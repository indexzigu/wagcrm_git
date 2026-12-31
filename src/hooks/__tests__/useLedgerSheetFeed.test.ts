import { describe, expect, it } from "vitest";
import { parseSheetFeedBody } from "../useLedgerSheetFeed";

describe("parseSheetFeedBody", () => {
  it("끊김 없음과 올바른 끊김은 그대로 돌려준다", () => {
    expect(parseSheetFeedBody({ stall: null })).toBeNull();
    expect(parseSheetFeedBody({ stall: { kind: "stale-data", at: "2026-12-10T01:00:00.000Z" } })).toEqual({ kind: "stale-data", at: "2026-12-10T01:00:00.000Z" });
  });

  it("봉투나 칸이 어긋나면 던진다(정상으로 위장하지 않는다)", () => {
    for (const bad of [null, undefined, "x", {}, { stall: undefined }, { stall: "no-arrival" }, { stall: { kind: "other", at: "2026-12-10T01:00:00.000Z" } }, { stall: { kind: "no-arrival", at: 5 } }, { stall: { kind: "no-arrival", at: "not-a-date" } }]) {
      expect(() => parseSheetFeedBody(bad)).toThrow();
    }
  });
});
