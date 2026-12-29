import { toKstYmd } from "@/lib/date-utils";

/**
 * 판매 조건 목록의 「앞으로 8주」 일정 — 날짜 계산만 하는 순수 모듈(화면·서버 공용).
 *
 * 한 주는 월요일부터 일요일까지(KST). 막대는 하루 단위로 놓고, 기간이 겹치면 아래 줄로 내린다.
 */
export const SCHEDULE_WEEKS = 8;
const DAYS = SCHEDULE_WEEKS * 7;
const DAY_MS = 86_400_000;

/** 막대에 그리는 캠페인. 날짜는 KST `YYYY-MM-DD`, 끝날 포함. */
export type DealScheduleItem = {
  campaignId: string;
  dealId: string;
  sellerName: string;
  roundNumber: number | null;
  status: "ACTIVE" | "PREPARATION" | "PROPOSAL";
  start: string;
  end: string;
};

export type DealScheduleResponse = { items: DealScheduleItem[] };

const toDay = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`) / DAY_MS;
const toYmd = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

export type ScheduleWeek = { start: string; end: string; label: string };

/** 이번 주(월요일 시작)부터 8주. */
export function scheduleWeeks(now: Date): ScheduleWeek[] {
  const today = toDay(toKstYmd(now));
  const weekday = new Date(today * DAY_MS).getUTCDay();
  const monday = today - ((weekday + 6) % 7);
  return Array.from({ length: SCHEDULE_WEEKS }, (_, i) => {
    const start = toYmd(monday + i * 7);
    return {
      start,
      end: toYmd(monday + i * 7 + 6),
      label: i === 0 ? "이번 주" : start.slice(5).replace("-", "."),
    };
  });
}

export type ScheduleBar = {
  item: DealScheduleItem;
  /** 8주 폭 안의 위치·길이(%). */
  leftPct: number;
  widthPct: number;
  lane: number;
};

export type DealScheduleRow = {
  bars: ScheduleBar[];
  lanes: number;
  /** 주마다 비었는가 — 하루라도 걸친 캠페인이 없으면 true. */
  empty: boolean[];
};

export function layoutDealSchedule(items: DealScheduleItem[], weeks: ScheduleWeek[]): DealScheduleRow {
  const first = toDay(weeks[0].start);
  const empty = weeks.map(() => true);
  const laneEnds: number[] = [];
  const bars: ScheduleBar[] = [];

  const sorted = [...items].sort(
    (a, b) => a.start.localeCompare(b.start) || a.campaignId.localeCompare(b.campaignId),
  );
  for (const item of sorted) {
    const from = Math.max(0, toDay(item.start) - first);
    const to = Math.min(DAYS - 1, toDay(item.end) - first);
    if (to < from) continue;
    for (let w = Math.floor(from / 7); w <= Math.floor(to / 7); w += 1) empty[w] = false;
    let lane = laneEnds.findIndex((end) => end < from);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = to;
    bars.push({ item, lane, leftPct: (from / DAYS) * 100, widthPct: ((to - from + 1) / DAYS) * 100 });
  }
  return { bars, lanes: Math.max(1, laneEnds.length), empty };
}

/** 「+」로 만들 캠페인의 기본 기간 — 그 주 월~일. 이번 주는 이미 지난 날을 빼고 오늘부터. */
export function defaultPeriodForWeek(week: ScheduleWeek, now: Date): { start: string; end: string } {
  const today = toKstYmd(now);
  return { start: today > week.start && today <= week.end ? today : week.start, end: week.end };
}
