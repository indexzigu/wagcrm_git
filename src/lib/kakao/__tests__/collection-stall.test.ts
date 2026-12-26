import { describe, expect, it } from "vitest";
import { COLLECTION_STALL_HOURS, buildCollectionStallAlert } from "../collection-stall";

const now = new Date("2026-01-10T00:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();

describe("buildCollectionStallAlert", () => {
  it("아침 회차에서 어젯밤 대화가 있으면 알리지 않는다", () => {
    expect(buildCollectionStallAlert({ syncOk: true, latestMessageAt: hoursAgo(7) }, now)).toBeNull();
  });

  it("기준 시간 직전은 조용하고, 기준 시간부터 몇 시간째인지 알린다", () => {
    expect(buildCollectionStallAlert({ syncOk: true, latestMessageAt: hoursAgo(COLLECTION_STALL_HOURS - 0.1) }, now)).toBeNull();
    expect(buildCollectionStallAlert({ syncOk: true, latestMessageAt: hoursAgo(COLLECTION_STALL_HOURS) }, now)).toContain("20시간째");
    expect(buildCollectionStallAlert({ syncOk: true, latestMessageAt: hoursAgo(40.5) }, now)).toContain("40시간째");
  });

  it("읽어 오기에 실패했거나 마지막 시각을 모르면 따로 알린다", () => {
    expect(buildCollectionStallAlert({ syncOk: false, latestMessageAt: hoursAgo(1) }, now)).toContain("읽어 오지 못했어요");
    expect(buildCollectionStallAlert({ syncOk: true, latestMessageAt: null }, now)).toContain("읽어 오지 못했어요");
  });
});
