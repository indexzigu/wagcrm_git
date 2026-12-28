import { describe, expect, it } from "vitest";
import { getSaleRemaining, summarizeCampaignAction } from "@/lib/campaign-actions";
import { getTimelineRow, getTimelineWindow, TIMELINE_DAYS, type TimelineRow } from "@/lib/campaign-timeline";
import type { CampaignRow } from "@/lib/crm-types";

/** 2026-12-27(일) 정오 — 창은 12.07(월)~2027.01.24(일). 모든 판정에 이 시각을 넘긴다(시스템 시각 미사용). */
const NOW = new Date(2026, 11, 27, 12);

function row(over: Partial<CampaignRow>): CampaignRow {
  return {
    id: "c1",
    status: "ACTIVE",
    startDate: "2026-12-11",
    endDate: "2026-12-29",
    updatedAt: NOW.toISOString(),
    actualSales: 1000,
    ...over,
  } as unknown as CampaignRow;
}

type Bar = Extract<TimelineRow, { kind: "bar" }>;
function bar(over: Partial<CampaignRow>): Bar {
  const result = getTimelineRow(row(over), NOW);
  expect(result.kind).toBe("bar");
  return result as Bar;
}

describe("getSaleRemaining — 판매중 남은 날", () => {
  it("기간 경과와 남은 날을 센다(시작일 = 1일째)", () => {
    expect(getSaleRemaining(row({}), NOW)).toEqual({ daysLeft: 2, totalDays: 19, dayNumber: 17, isSoon: true });
  });

  it("주의 기준은 3일 이하다", () => {
    expect(getSaleRemaining(row({ endDate: "2026-12-30" }), NOW)?.isSoon).toBe(true);
    expect(getSaleRemaining(row({ endDate: "2026-12-31" }), NOW)?.isSoon).toBe(false);
  });

  it("오늘 마감·지남·기간 미정·다른 상태는 남은 날로 말하지 않는다", () => {
    expect(getSaleRemaining(row({ endDate: "2026-12-27" }), NOW)).toBeNull();
    expect(getSaleRemaining(row({ endDate: "2026-12-26" }), NOW)).toBeNull();
    expect(getSaleRemaining(row({ periodUnset: true }), NOW)).toBeNull();
    expect(getSaleRemaining(row({ status: "PREPARATION" }), NOW)).toBeNull();
  });

  it("시작 전에 판매중으로 옮긴 캠페인은 경과 0일째다", () => {
    expect(getSaleRemaining(row({ startDate: "2026-12-29", endDate: "2027-01-05" }), NOW)?.dayNumber).toBe(0);
  });
});

describe("summarizeCampaignAction — 다음 할 일 한 줄", () => {
  it.each([
    [{}, "판매마감 2일 남음", "soon"],
    [{ endDate: "2027-01-04" }, "판매마감 8일 남음", "plain"],
    [{ endDate: "2026-12-27" }, "판매마감 오늘", "soon"],
    [{ endDate: "2026-12-26" }, "판매마감 12.26 지연", "overdue"],
    [{ status: "PREPARATION", startDate: "2026-12-30" }, "오픈준비 12.29", "plain"],
    [{ status: "SETTLEMENT_WAIT", endDate: "2026-12-19" }, "정산확인 12.29", "plain"],
  ] as const)("%o → %s", (over, text, tone) => {
    expect(summarizeCampaignAction(row(over as Partial<CampaignRow>), NOW)).toEqual({ text, tone });
  });

  it("할 일이 끝난 상태와 기간 미정은 null", () => {
    expect(summarizeCampaignAction(row({ status: "COMPLETED" }), NOW)).toBeNull();
    expect(summarizeCampaignAction(row({ periodUnset: true }), NOW)).toBeNull();
  });
});

describe("getTimelineWindow", () => {
  it("월요일에서 시작하는 7주 창이고 오늘은 셋째 주에 있다", () => {
    const w = getTimelineWindow(NOW);
    expect(w.todayIndex).toBe(20);
    expect(w.weeks.map((x) => x.label)).toEqual(["12.07", "12.14", "12.21", "12.28", "01.04", "01.11", "01.18"]);
    expect(w.todayLabel).toBe("오늘 12.27");
    // 「오늘」 글자 옆 눈금은 글자를 숨긴다(선은 남는다).
    expect(w.weeks.filter((x) => !x.showLabel).map((x) => x.label)).toEqual(["12.28"]);
  });

  it.each([21, 22, 23, 24, 25, 26, 27])("12월 %i일에도 첫날은 월요일이고 오늘이 14~20번째 칸이다", (day) => {
    const w = getTimelineWindow(new Date(2026, 11, day, 12));
    expect(w.weeks[0].label).toBe("12.07");
    expect(w.todayIndex).toBe(day - 7);
    expect(w.weeks.filter((x) => x.showLabel).length).toBeGreaterThanOrEqual(5);
  });
});

describe("getTimelineRow", () => {
  it("판매중: 지난 부분과 남은 날", () => {
    const r = bar({});
    expect(r.left).toBeCloseTo((4 / TIMELINE_DAYS) * 100);
    expect(r.width).toBeCloseTo((19 / TIMELINE_DAYS) * 100);
    expect(r.elapsed).toBeCloseTo((16.5 / 19) * 100);
    expect(r.label).toEqual({ text: "12.29 종료 · ", strong: "2일 남음", tone: "soon", side: "after" });
  });

  it("판매중인데 마감이 오늘이거나 지났으면 남은 날 대신 그 말을 쓴다", () => {
    expect(bar({ endDate: "2026-12-27" }).label).toMatchObject({ text: "오늘 종료", strong: null, tone: "soon" });
    expect(bar({ endDate: "2026-12-25" }).label).toMatchObject({ text: "12.25 종료 · 판매마감 지연", tone: "overdue" });
    expect(bar({ endDate: "2026-12-25" }).elapsed).toBe(100);
  });

  it("창 양끝에 걸치면 자르고, 경과는 보이는 부분 기준이다", () => {
    const r = bar({ startDate: "2026-11-20", endDate: "2027-03-01" });
    expect(r).toMatchObject({ left: 0, width: 100, clippedStart: true, clippedEnd: true });
    expect(r.elapsed).toBeCloseTo((20.5 / TIMELINE_DAYS) * 100);
    // 양옆에 자리가 없으면 막대 위에 얹는다.
    expect(r.label?.side).toBe("inside");
  });

  it("세팅대기: 시작까지 남은 날, 시작일이 지났으면 지연", () => {
    const prep = (startDate: string, endDate = "2027-01-06") => bar({ status: "PREPARATION", startDate, endDate });
    expect(prep("2027-01-02").label).toMatchObject({ text: "01.02 시작 · 6일 뒤", tone: "plain", side: "after" });
    // 할 일이 3일 안이면 그 할 일을 말한다.
    expect(prep("2026-12-31").label).toMatchObject({ text: "12.31 시작 · 오픈준비 12.30", tone: "plain" });
    expect(prep("2026-12-28").label).toMatchObject({ text: "12.28 시작 · 오픈준비 오늘", tone: "soon" });
    expect(prep("2026-12-27").label).toMatchObject({ text: "12.27 시작 · 오늘 · 오픈준비 지연", tone: "overdue" });
    expect(prep("2026-12-24").label).toMatchObject({ text: "12.24 시작 · 3일 지남 · 오픈준비 지연" });
    expect(prep("2026-12-30").elapsed).toBeNull();
  });

  it("오른쪽에 글자 자리가 없으면 막대 왼쪽에 쓴다", () => {
    expect(bar({ status: "PREPARATION", startDate: "2027-01-15", endDate: "2027-01-22" }).label?.side).toBe("before");
  });

  it("판매마감: 종료일과 매출수집 기한", () => {
    expect(bar({ status: "CLOSED", endDate: "2026-12-26" }).label).toMatchObject({
      text: "12.26 종료 · 매출수집 오늘",
      tone: "soon",
    });
  });

  it("정산대기: 정산확인일에 점을 찍고, 오른쪽 끝에서는 글자를 점 왼쪽에 둔다", () => {
    const r = bar({ status: "SETTLEMENT_WAIT", startDate: "2026-12-12", endDate: "2026-12-19" });
    expect(r.label).toBeNull();
    expect(r.marker).toMatchObject({ text: "정산확인 12.29", tone: "plain", side: "after" });
    expect(r.marker?.at).toBeCloseTo((22.5 / TIMELINE_DAYS) * 100);
    expect(bar({ status: "SETTLEMENT_WAIT", endDate: "2027-01-10" }).marker?.side).toBe("before");
    // 점이 창 밖이면 글자로만 말한다.
    const far = bar({ status: "SETTLEMENT_WAIT", endDate: "2027-01-20" });
    expect(far.marker).toBeNull();
    expect(far.label?.text).toBe("01.20 종료 · 정산확인 01.30");
  });

  it("창 밖은 막대 없이 글자로만", () => {
    expect(getTimelineRow(row({ status: "SETTLEMENT_WAIT", startDate: "2026-08-23", endDate: "2026-08-30" }), NOW)).toEqual({
      kind: "text",
      side: "left",
      text: "← 08.30 종료 · 정산확인 09.09 지연",
      tone: "overdue",
    });
    expect(getTimelineRow(row({ status: "PREPARATION", startDate: "2027-03-01", endDate: "2027-03-08" }), NOW)).toEqual({
      kind: "text",
      side: "right",
      text: "03.01 시작 · 64일 뒤 →",
      tone: "plain",
    });
  });

  it("기간 미정·날짜 없음·거꾸로 된 기간은 막대를 그리지 않는다", () => {
    const unset = { kind: "text", text: "기간 미정" };
    expect(getTimelineRow(row({ periodUnset: true }), NOW)).toMatchObject(unset);
    expect(getTimelineRow(row({ startDate: "" }), NOW)).toMatchObject(unset);
    expect(getTimelineRow(row({ startDate: "2027-01-05", endDate: "2027-01-01" }), NOW)).toMatchObject(unset);
  });
});
