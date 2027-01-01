/** 시트 → 장부 연동이 끊겼는지 판정하는 순수 함수 계약. 값은 전부 가공 데이터다. */
import { describe, expect, it } from "vitest";
import { judgeSheetFeedStall, NO_ARRIVAL_HOURS } from "../sheet-feed-stall";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const now = new Date("2026-12-20T03:00:00.000Z");
const ago = (ms: number) => new Date(now.getTime() - ms);

describe("judgeSheetFeedStall", () => {
  it("도착 20시간 전 · 최신 거래 하루 전이면 정상이다", () => {
    expect(judgeSheetFeedStall({ lastArrivalAt: ago(20 * HOUR), latestOccurredAt: ago(DAY), now })).toBeNull();
  });

  it("도착 기록 자체가 없으면(한 번도 안 왔다) 판정하지 않는다", () => {
    expect(judgeSheetFeedStall({ lastArrivalAt: null, latestOccurredAt: null, now })).toBeNull();
    expect(judgeSheetFeedStall({ lastArrivalAt: null, latestOccurredAt: ago(30 * DAY), now })).toBeNull();
  });

  it("도착 55시간 전이면 no-arrival 이고 마지막 도착 시각을 돌려준다", () => {
    const lastArrivalAt = ago(55 * HOUR);
    expect(judgeSheetFeedStall({ lastArrivalAt, latestOccurredAt: ago(DAY), now })).toEqual({ kind: "no-arrival", since: lastArrivalAt });
  });

  it("경계: 50시간 정각은 정상, 1밀리초 넘으면 no-arrival", () => {
    expect(NO_ARRIVAL_HOURS).toBe(50);
    expect(judgeSheetFeedStall({ lastArrivalAt: ago(50 * HOUR), latestOccurredAt: ago(DAY), now })).toBeNull();
    expect(judgeSheetFeedStall({ lastArrivalAt: ago(50 * HOUR + 1), latestOccurredAt: ago(DAY), now })?.kind).toBe("no-arrival");
  });

  it("도착 2시간 전이지만 최신 거래가 8일 전이면 stale-data", () => {
    const latestOccurredAt = ago(8 * DAY);
    expect(judgeSheetFeedStall({ lastArrivalAt: ago(2 * HOUR), latestOccurredAt, now })).toEqual({ kind: "stale-data", latest: latestOccurredAt });
  });

  it("경계: 최신 거래가 KST 날짜로 7일 전이면 정상, 8일 전이면 stale-data", () => {
    expect(judgeSheetFeedStall({ lastArrivalAt: ago(HOUR), latestOccurredAt: new Date("2026-12-13T01:00:00.000Z"), now })).toBeNull();
    expect(judgeSheetFeedStall({ lastArrivalAt: ago(HOUR), latestOccurredAt: new Date("2026-12-12T01:00:00.000Z"), now })?.kind).toBe("stale-data");
  });

  it("최신 거래 날짜를 모르면(null) 거래 나이는 판정하지 않는다", () => {
    expect(judgeSheetFeedStall({ lastArrivalAt: ago(HOUR), latestOccurredAt: null, now })).toBeNull();
  });

  it("두 조건이 겹치면 no-arrival 이 먼저다", () => {
    expect(judgeSheetFeedStall({ lastArrivalAt: ago(60 * HOUR), latestOccurredAt: ago(30 * DAY), now })?.kind).toBe("no-arrival");
  });
});
