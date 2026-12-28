import { describe, expect, it } from "vitest";
import { toKstYmd } from "@/lib/date-utils";
import { campaignRecency } from "@/lib/partner-seller-display";
import {
  buildSalesTrack,
  salesTrackMonthTicks,
  SALES_TRACK_MIN_WIDTH_PCT,
  SALES_TRACK_TODAY_PCT,
  type SellerSalesSpan,
} from "@/lib/seller-sales-track";

// KST 2026-12-28 12:00. 캠페인 날짜는 앱이 저장하는 대로 UTC 0시(= KST 09:00)다.
const NOW = new Date("2026-12-28T03:00:00.000Z");
const span = (start: string, end: string, over: Partial<SellerSalesSpan> = {}): SellerSalesSpan => ({
  startDate: `${start}T00:00:00.000Z`,
  endDate: `${end}T00:00:00.000Z`,
  groupId: null,
  run: true,
  ...over,
});
const DAY_PCT = 100 / 400;

describe("buildSalesTrack — 종류와 위치", () => {
  it("끝난 판매·판매중·시작예정을 나누고 시작일 순으로 놓는다", () => {
    const track = buildSalesTrack(
      [span("2027-01-05", "2027-01-10"), span("2026-12-20", "2027-01-02"), span("2026-03-02", "2026-03-08")],
      NOW,
    );
    expect(track.map((s) => s.kind)).toEqual(["ended", "active", "upcoming"]);
    expect(track.map((s) => s.nextStartLabel)).toEqual([null, null, "01.05"]);
  });

  it("종료일 하루를 포함한 날짜 폭으로 그린다", () => {
    // 20일 판매 = 20 × 0.25% = 5% (최소 폭보다 넓어 그대로)
    const [s] = buildSalesTrack([span("2026-06-01", "2026-06-20")], NOW);
    expect(s.widthPct).toBeCloseTo(20 * DAY_PCT, 6);
    const daysAgo = (Date.parse("2026-12-28") - Date.parse("2026-06-01")) / 86_400_000;
    expect(s.leftPct).toBeCloseTo(SALES_TRACK_TODAY_PCT - daysAgo * DAY_PCT, 6);
  });

  it("진행 상태가 아닌 줄은 시작 전일 때만 그린다(제안만 하고 지나간 기간은 판매가 아니다)", () => {
    expect(buildSalesTrack([span("2026-10-01", "2026-10-05", { run: false })], NOW)).toEqual([]);
    expect(buildSalesTrack([span("2026-12-20", "2027-01-05", { run: false })], NOW)).toEqual([]);
    expect(buildSalesTrack([span("2027-01-05", "2027-01-08", { run: false })], NOW)[0].kind).toBe("upcoming");
  });

  it("날짜가 깨진 줄은 건너뛴다", () => {
    expect(buildSalesTrack([{ ...span("2026-10-01", "2026-10-05"), endDate: "없음" }], NOW)).toEqual([]);
  });
});

describe("buildSalesTrack — 창 경계", () => {
  it("365일 전 마지막 날에 끝난 판매는 보이고 하루 더 전이면 빠진다", () => {
    expect(buildSalesTrack([span("2025-12-20", "2025-12-28")], NOW)).toHaveLength(1);
    expect(buildSalesTrack([span("2025-12-20", "2025-12-27")], NOW)).toHaveLength(0);
  });

  it("창 시작 전에 시작한 판매는 왼쪽 끝에서 잘린다", () => {
    const [s] = buildSalesTrack([span("2025-11-01", "2026-01-31")], NOW);
    expect(s.leftPct).toBe(0);
    expect(s.widthPct).toBeCloseTo(35 * DAY_PCT, 6);
  });

  it("창보다 먼 시작예정은 오른쪽 끝에 최소 폭으로 남는다", () => {
    const [s] = buildSalesTrack([span("2027-06-01", "2027-06-07")], NOW);
    expect(s.widthPct).toBe(SALES_TRACK_MIN_WIDTH_PCT);
    expect(s.leftPct + s.widthPct).toBeCloseTo(100, 6);
  });

  it("최소 폭으로 늘려도 끝난 판매는 오늘 선을 넘지 않고 시작예정은 오늘 선 앞으로 오지 않는다", () => {
    const [ended] = buildSalesTrack([span("2026-12-27", "2026-12-27")], NOW);
    expect(ended.leftPct + ended.widthPct).toBeLessThanOrEqual(SALES_TRACK_TODAY_PCT + 1e-9);
    const [upcoming] = buildSalesTrack([span("2026-12-29", "2026-12-29")], NOW);
    expect(upcoming.leftPct).toBeGreaterThanOrEqual(SALES_TRACK_TODAY_PCT);
    expect(upcoming.widthPct).toBe(SALES_TRACK_MIN_WIDTH_PCT);
  });

  it("날짜 경계는 KST 0시다(toKstYmd 와 같은 날)", () => {
    const before = new Date("2026-12-27T14:59:59.000Z"); // KST 27일 23:59
    const after = new Date("2026-12-27T15:00:00.000Z"); // KST 28일 00:00
    expect([toKstYmd(before), toKstYmd(after)]).toEqual(["2026-12-27", "2026-12-28"]);
    const s = [span("2026-06-01", "2026-06-20")];
    const shift = buildSalesTrack(s, before)[0].leftPct - buildSalesTrack(s, after)[0].leftPct;
    expect(shift).toBeCloseTo(DAY_PCT, 6);
  });
});

describe("buildSalesTrack — 상태 글자(campaignRecency)와 같은 판정", () => {
  it.each([
    ["마지막 날 오전 9시 전", "2026-12-27T23:59:00.000Z", "active"],
    ["마지막 날 오후", "2026-12-28T06:00:00.000Z", "ended"],
  ] as const)("%s", (_, nowIso, kind) => {
    const now = new Date(nowIso);
    const s = span("2026-12-20", "2026-12-28");
    const recency = campaignRecency([{ ...s, status: "ACTIVE" }], now.getTime());
    expect(buildSalesTrack([s], now)[0].kind).toBe(kind);
    expect(recency?.kind).toBe(kind === "ended" ? "past" : kind);
  });
});

describe("buildSalesTrack — 그룹 접기", () => {
  it("같은 그룹의 딜은 감싼 기간 막대 하나, 그룹 없는 줄은 각각", () => {
    const track = buildSalesTrack(
      [
        span("2026-06-01", "2026-06-10", { groupId: "g1" }),
        span("2026-06-05", "2026-06-30", { groupId: "g1" }),
        span("2026-09-01", "2026-09-05"),
      ],
      NOW,
    );
    expect(track).toHaveLength(2);
    expect(track[0].widthPct).toBeCloseTo(30 * DAY_PCT, 6);
  });

  it("상태가 섞인 그룹은 자격 있는 딜만 접는다", () => {
    const track = buildSalesTrack(
      [
        span("2026-06-01", "2026-06-20", { groupId: "g1" }),
        span("2026-05-01", "2026-07-30", { groupId: "g1", run: false }),
      ],
      NOW,
    );
    expect(track).toHaveLength(1);
    expect(track[0].widthPct).toBeCloseTo(20 * DAY_PCT, 6);
  });

  it("한 딜은 끝나고 한 딜은 시작 전이면 글자와 같이 시작예정, 한 딜이라도 판매중이면 판매중", () => {
    const ended = span("2026-12-10", "2026-12-15", { groupId: "g1" });
    const upcoming = span("2027-01-03", "2027-01-05", { groupId: "g1" });
    const active = span("2026-12-26", "2026-12-30", { groupId: "g1" });
    const mixed = buildSalesTrack([ended, upcoming], NOW);
    expect(mixed.map((s) => s.kind)).toEqual(["upcoming"]);
    // 태그 날짜는 끝난 딜의 지난 시작일(12.10)이 아니라 앞으로 시작할 날이다.
    expect(mixed[0].nextStartLabel).toBe("01.03");
    expect(buildSalesTrack([upcoming, active, ended], NOW).map((s) => s.kind)).toEqual(["active"]);
  });
});

describe("salesTrackMonthTicks", () => {
  it("20일 이후면 지난달부터, 그 전이면 지지난달부터 두 달 간격", () => {
    expect(salesTrackMonthTicks(NOW).map((t) => t.label)).toEqual(["1월", "3월", "5월", "7월", "9월", "11월"]);
    expect(salesTrackMonthTicks(new Date("2026-12-05T03:00:00.000Z")).map((t) => t.label)).toEqual([
      "2월",
      "4월",
      "6월",
      "8월",
      "10월",
    ]);
  });

  it("일 년 내내 눈금이 창 안에 있고 「오늘」 글자와 떨어져 있다", () => {
    for (let d = 0; d < 366 * 3; d++) {
      const ticks = salesTrackMonthTicks(new Date(Date.UTC(2027, 0, 1 + d, 3)));
      expect(ticks.length).toBeGreaterThanOrEqual(5);
      expect(ticks[0].leftPct).toBeGreaterThanOrEqual(0);
      expect(SALES_TRACK_TODAY_PCT - ticks[ticks.length - 1].leftPct).toBeGreaterThan(11);
    }
  });
});
