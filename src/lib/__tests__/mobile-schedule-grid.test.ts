import { describe, expect, it } from "vitest";
import {
  getMonthGridWeeks,
  getWeekSpanUnion,
  layoutWeekLanes,
  type MobileCalendarEvent,
} from "../mobile-schedule-grid";

function event(id: string, startDate: string, endDate: string): MobileCalendarEvent {
  return { id, startDate, endDate };
}

const YEAR = 2026;
const JULY = 6;

describe("getMonthGridWeeks", () => {
  it("builds July 2026 as 5 sunday-start weeks with leading/trailing fill", () => {
    const weeks = getMonthGridWeeks(YEAR, JULY);
    expect(weeks).toHaveLength(5);
    expect(weeks[0][0].ymd).toBe("2026-06-28");
    expect(weeks[0][0].inMonth).toBe(false);
    expect(weeks[0][3].ymd).toBe("2026-07-01");
    expect(weeks[0][3].inMonth).toBe(true);
    expect(weeks[1][3].ymd).toBe("2026-07-08");
    expect(weeks[4][6].ymd).toBe("2026-08-01");
    expect(weeks[4][6].inMonth).toBe(false);
  });

  it("handles a month starting on sunday without a leading fill week", () => {
    const weeks = getMonthGridWeeks(2026, 2);
    expect(weeks[0][0].ymd).toBe("2026-03-01");
    expect(weeks[0][0].inMonth).toBe(true);
  });
});

describe("getWeekSpanUnion (스팬 바 2겹 겹침 버그 회귀)", () => {
  const weeks = getMonthGridWeeks(YEAR, JULY);
  // weeks[1] = 2026-07-05(일) ~ 2026-07-11(토)

  it("날짜가 겹치는 이벤트를 하나의 세그먼트로 병합한다", () => {
    const merged = getWeekSpanUnion(
      [event("a", "2026-07-06", "2026-07-08"), event("b", "2026-07-07", "2026-07-10")],
      weeks[1],
    );
    expect(merged).toEqual([
      { colStart: 2, colSpan: 5, continuesLeft: false, continuesRight: false },
    ]);
  });

  it("맞닿기만 한(인접) 이벤트는 별도 세그먼트로 유지한다", () => {
    const merged = getWeekSpanUnion(
      [event("a", "2026-07-06", "2026-07-07"), event("b", "2026-07-08", "2026-07-10")],
      weeks[1],
    );
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ colStart: 2, colSpan: 2 });
    expect(merged[1]).toMatchObject({ colStart: 4, colSpan: 3 });
  });

  it("주 경계를 넘는 이벤트는 클램프하고 continues 플래그를 병합에 보존한다", () => {
    const merged = getWeekSpanUnion(
      [event("a", "2026-07-01", "2026-07-08"), event("b", "2026-07-07", "2026-07-14")],
      weeks[1],
    );
    expect(merged).toEqual([
      { colStart: 1, colSpan: 7, continuesLeft: true, continuesRight: true },
    ]);
  });

  it("주와 무관한 이벤트는 제외하고, 입력 순서와 무관하게 colStart 오름차순으로 정렬한다", () => {
    const merged = getWeekSpanUnion(
      [
        event("later", "2026-07-09", "2026-07-10"),
        event("earlier", "2026-07-05", "2026-07-06"),
        event("outside", "2026-07-20", "2026-07-22"),
      ],
      weeks[1],
    );
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ colStart: 1, colSpan: 2 });
    expect(merged[1]).toMatchObject({ colStart: 5, colSpan: 2 });
  });
});

describe("layoutWeekLanes (데스크톱 — 주마다 레인을 새로 채운다)", () => {
  const weeks = getMonthGridWeeks(YEAR, JULY);
  type Layout = ReturnType<typeof layoutWeekLanes>;

  const laneOf = (layout: Layout, id: string) =>
    layout.segments.find((s) => s.event.id === id)?.lane;

  /** 같은 레인에서 겹치는 바가 없고, 레인 번호가 0부터 빈 곳 없이 이어진다. */
  function expectPacked({ segments, laneCount }: Layout) {
    const taken = new Set<string>();
    for (const s of segments) {
      expect(s.colSpan).toBeGreaterThan(0);
      for (let col = s.colStart; col < s.colStart + s.colSpan; col++) {
        const cell = `${s.lane}:${col}`;
        expect(taken.has(cell), `겹침 ${cell}`).toBe(false);
        taken.add(cell);
      }
    }
    expect([...new Set(segments.map((s) => s.lane))].sort((a, b) => a - b)).toEqual(
      Array.from({ length: laneCount }, (_, i) => i),
    );
  }

  it("다른 주의 바 때문에 이 주에 빈 층이 남지 않는다 (월 전체 배정과의 차이)", () => {
    // 긴 바 셋이 앞 레인을 잡은 뒤 끝나고, 짧은 바 하나만 다음 주로 이어진다.
    const all = [
      event("a", "2026-07-01", "2026-07-11"),
      event("b", "2026-07-01", "2026-07-10"),
      event("tail", "2026-07-09", "2026-07-14"),
    ];
    expect(laneOf(layoutWeekLanes(all, weeks[1]), "tail")).toBe(2);

    const next = layoutWeekLanes(all, weeks[2]);
    expect(laneOf(next, "tail")).toBe(0);
    expect(next.laneCount).toBe(1);
  });

  it("시작일 → 긴 것 → id 순으로 가장 낮은 빈 레인에 놓는다 (입력 순서 무관)", () => {
    const all = [
      event("late", "2026-07-09", "2026-07-11"),
      event("z-same", "2026-07-06", "2026-07-07"),
      event("a-same", "2026-07-06", "2026-07-07"),
      event("long", "2026-07-06", "2026-07-10"),
      event("early", "2026-07-05", "2026-07-08"),
    ];
    for (const input of [all, [...all].reverse()]) {
      const layout = layoutWeekLanes(input, weeks[1]);
      expect(
        ["early", "long", "a-same", "z-same", "late"].map((id) => laneOf(layout, id)),
      ).toEqual([0, 1, 2, 3, 0]);
      expectPacked(layout);
    }
  });

  it("앞 주에서 이어진 바끼리는 이 주를 채우는 바가 위, 주 중간에 끝나는 바가 아래다", () => {
    const all = [
      event("ends-mid", "2026-06-30", "2026-07-08"),
      event("full-later", "2026-07-03", "2026-07-20"),
      event("full-earlier", "2026-07-02", "2026-07-15"),
    ];
    const layout = layoutWeekLanes(all, weeks[1]);
    // 둘 다 한 주를 채우면 먼저 시작한 쪽이 위(주 밖의 길이는 보지 않는다).
    expect(["full-earlier", "full-later", "ends-mid"].map((id) => laneOf(layout, id))).toEqual([0, 1, 2]);
  });

  it("맞닿은 날짜는 같은 레인을 이어 쓰고, 하루라도 겹치면 레인을 나눈다", () => {
    const adjacent = layoutWeekLanes(
      [event("a", "2026-07-05", "2026-07-07"), event("b", "2026-07-08", "2026-07-11")],
      weeks[1],
    );
    expect(adjacent.laneCount).toBe(1);
    const touching = layoutWeekLanes(
      [event("a", "2026-07-05", "2026-07-08"), event("b", "2026-07-08", "2026-07-11")],
      weeks[1],
    );
    expect(touching.laneCount).toBe(2);
  });

  it("여러 주에 걸친 캠페인은 주마다 잘리고 이어짐 표시를 단다", () => {
    const spanning = event("spanning", "2026-07-01", "2026-07-15");
    const pick = (i: number) => layoutWeekLanes([spanning], weeks[i]).segments[0];
    expect(pick(0)).toMatchObject({ colStart: 4, colSpan: 4, continuesLeft: false, continuesRight: true });
    expect(pick(1)).toMatchObject({ colStart: 1, colSpan: 7, continuesLeft: true, continuesRight: true });
    expect(pick(2)).toMatchObject({ colStart: 1, colSpan: 4, continuesLeft: true, continuesRight: false });
    expect(layoutWeekLanes([spanning], weeks[3])).toEqual({ segments: [], laneCount: 0 });
  });

  it("앞뒤 달 채움 칸에만 걸친 캠페인도 그린다 (월 전체 배정에서는 빠졌다)", () => {
    const lead = event("lead", "2026-06-20", "2026-06-29");
    const trail = event("trail", "2026-08-01", "2026-08-05");
    expect(layoutWeekLanes([lead, trail], weeks[0]).segments).toMatchObject([
      { colStart: 1, colSpan: 2, lane: 0, continuesLeft: true, continuesRight: false },
    ]);
    expect(layoutWeekLanes([lead, trail], weeks[4]).segments).toMatchObject([
      { colStart: 7, colSpan: 1, lane: 0, continuesLeft: false, continuesRight: true },
    ]);
  });

  it("동시에 20건이 넘어도 하나도 빠지지 않는다 (종전 상한 20 은 초과분을 숨겼다)", () => {
    const all = Array.from({ length: 25 }, (_, i) =>
      event(`c${String(i).padStart(2, "0")}`, "2026-07-06", "2026-07-08"),
    );
    const layout = layoutWeekLanes(all, weeks[1]);
    expect(layout.segments).toHaveLength(25);
    expect(layout.laneCount).toBe(25);
    expectPacked(layout);
  });

  it("종료일이 시작일보다 앞선 값도 하루짜리 바로 남긴다", () => {
    const layout = layoutWeekLanes([event("bad", "2026-07-08", "2026-07-06")], weeks[1]);
    expect(layout.segments).toMatchObject([{ colStart: 4, colSpan: 1, lane: 0 }]);
  });

  it("뒤섞인 배치 여러 벌에서 겹침·빈 층·누락이 없고, 레인 수는 하루 최대 겹침과 같다", () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    const ymd = (offset: number) => {
      const d = new Date(2026, 5, 20 + offset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    };
    for (let round = 0; round < 40; round++) {
      const all = Array.from({ length: 30 }, (_, i) => {
        const start = rand(45);
        return event(`e${i}`, ymd(start), ymd(start + rand(16)));
      });
      for (const week of weeks) {
        const layout = layoutWeekLanes(all, week);
        expectPacked(layout);
        const perDay = week.map(
          (day) => all.filter((e) => e.startDate <= day.ymd && e.endDate >= day.ymd).length,
        );
        const inWeek = all.filter((e) => e.startDate <= week[6].ymd && e.endDate >= week[0].ymd);
        expect(layout.segments).toHaveLength(inWeek.length);
        expect(layout.laneCount).toBe(Math.max(...perDay));
      }
    }
  });
});
