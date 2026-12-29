import { describe, expect, it } from "vitest";
import { defaultPeriodForWeek, layoutDealSchedule, scheduleWeeks, type DealScheduleItem } from "../deal-schedule";

const NOW = new Date("2026-12-30T03:00:00Z"); // 수요일 12:00 KST
const weeks = scheduleWeeks(NOW);
const item = (over: Partial<DealScheduleItem>): DealScheduleItem => ({
  campaignId: "c1", dealId: "d1", sellerName: "하늘무드", roundNumber: 1, status: "ACTIVE",
  start: "2026-12-28", end: "2027-01-03", ...over,
});

describe("판매 조건 8주 일정", () => {
  it("주는 월요일에 시작하고 이번 주부터 8개다", () => {
    expect(weeks).toHaveLength(8);
    expect(weeks[0]).toEqual({ start: "2026-12-28", end: "2027-01-03", label: "이번 주" });
    expect(weeks[1].label).toBe("01.04");
    expect(weeks[7].end).toBe("2027-02-21");
  });

  it("한국 날짜로 주를 가른다 — UTC 로는 아직 일요일인 월요일 새벽도 새 주다", () => {
    expect(scheduleWeeks(new Date("2027-01-03T16:00:00Z"))[0].start).toBe("2027-01-04");
    expect(scheduleWeeks(new Date("2027-01-03T14:00:00Z"))[0].start).toBe("2026-12-28");
  });

  it("8주 밖은 자르고, 하루라도 걸친 주는 비지 않은 주다", () => {
    const row = layoutDealSchedule([item({ start: "2026-12-20", end: "2027-01-04" })], weeks);
    expect(row.bars[0].leftPct).toBe(0);
    expect(row.bars[0].widthPct).toBeCloseTo((8 / 56) * 100);
    expect(row.empty).toEqual([false, false, true, true, true, true, true, true]);
  });

  it("기간이 겹치면 아래 줄로 내리고, 끝난 다음 날부터는 같은 줄을 쓴다", () => {
    const row = layoutDealSchedule([
      item({ campaignId: "a" }),
      item({ campaignId: "b", start: "2027-01-03", end: "2027-01-05" }),
      item({ campaignId: "c", start: "2027-01-04", end: "2027-01-08" }),
    ], weeks);
    expect(row.bars.map((bar) => [bar.item.campaignId, bar.lane])).toEqual([["a", 0], ["b", 1], ["c", 0]]);
    expect(row.lanes).toBe(2);
  });

  it("8주에 닿지 않는 기간은 그리지 않는다", () => {
    const row = layoutDealSchedule([item({ start: "2026-12-01", end: "2026-12-27" }), item({ start: "2027-02-22", end: "2027-02-25" })], weeks);
    expect(row.bars).toEqual([]);
    expect(row.empty.every(Boolean)).toBe(true);
  });

  it("기본 기간은 그 주 월~일, 이번 주는 오늘부터다", () => {
    expect(defaultPeriodForWeek(weeks[2], NOW)).toEqual({ start: "2027-01-11", end: "2027-01-17" });
    expect(defaultPeriodForWeek(weeks[0], NOW)).toEqual({ start: "2026-12-30", end: "2027-01-03" });
  });
});
