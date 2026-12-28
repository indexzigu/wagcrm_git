/**
 * 모바일 캘린더 홈의 월 그리드 날짜 계산 + 캠페인 스팬 바 레인 배치 순수 함수.
 *
 * 데스크톱은 주마다 레인을 새로 채우고(`layoutWeekLanes`), 모바일은 겹치는 기간을 한 줄로 합친다
 * (`getWeekSpanUnion`). date-fns 는 쓰지 않는다(네이티브 Date — tremor 전이 의존 직접 참조 금지 규칙).
 */

export type MobileCalendarEvent = {
  id: string;
  /** "YYYY-MM-DD" 또는 ISO 문자열 — 앞 10자리만 로컬 자정 기준으로 해석 */
  startDate: string;
  endDate: string;
};

export type MonthGridDay = {
  date: Date;
  ymd: string;
  inMonth: boolean;
};

export type WeekLaneSegment = {
  event: MobileCalendarEvent;
  lane: number;
  /** 1-based, CSS grid-column 시작(1~7) */
  colStart: number;
  colSpan: number;
  continuesLeft: boolean;
  continuesRight: boolean;
};


export function parseYmdLocal(value: string): Date {
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

export function toYmd(date: Date): string {
  const m = `${date.getMonth() + 1}`.padStart(2, "0");
  const d = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${m}-${d}`;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function dayDiff(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / 86_400_000);
}

function maxDate(a: Date, b: Date): Date {
  return a.getTime() >= b.getTime() ? a : b;
}

function minDate(a: Date, b: Date): Date {
  return a.getTime() <= b.getTime() ? a : b;
}

/** 일요일 시작 월 그리드. 앞뒤 달 채움 셀 포함, 주 단위 배열로 반환. */
export function getMonthGridWeeks(year: number, monthIndex: number): MonthGridDay[][] {
  const first = new Date(year, monthIndex, 1);
  const lastDate = new Date(year, monthIndex + 1, 0).getDate();
  const offset = first.getDay();
  const weekCount = Math.ceil((offset + lastDate) / 7);
  const gridStart = addDays(first, -offset);

  const weeks: MonthGridDay[][] = [];
  for (let w = 0; w < weekCount; w++) {
    const week: MonthGridDay[] = [];
    for (let d = 0; d < 7; d++) {
      const date = addDays(gridStart, w * 7 + d);
      week.push({ date, ymd: toYmd(date), inMonth: date.getMonth() === monthIndex });
    }
    weeks.push(week);
  }
  return weeks;
}

export type WeekSpanUnionSegment = {
  /** 1-based, CSS grid-column 시작(1~7) */
  colStart: number;
  colSpan: number;
  continuesLeft: boolean;
  continuesRight: boolean;
};

/**
 * 한 주(7일)에 겹치는 이벤트들을 "날짜가 겹치는 것끼리" 하나의 스팬으로 병합한다.
 *
 * 모바일 캘린더의 스팬 바는 라벨 없는 배경 필(pill)이라 레인을 나눠 쌓을 세로
 * 공간이 없다 — 레인 세그먼트를 그대로 그리면 CSS grid 자동 배치가 암시적
 * 2행을 만들어 바가 2겹으로 겹쳐 보인다(소유자 신고 버그). 겹치는 구간은
 * union으로 합치고, 날짜가 떨어진 이벤트만 별도 세그먼트로 남긴다(단일 행 보장).
 * 일별 캠페인 개수는 DayCell 점 표시가 담당하므로 정보 손실이 없다.
 */
export function getWeekSpanUnion(
  events: MobileCalendarEvent[],
  week: MonthGridDay[],
): WeekSpanUnionSegment[] {
  const weekStart = week[0].date;
  const weekEnd = week[6].date;

  const clamped: WeekSpanUnionSegment[] = [];
  for (const event of events) {
    const start = parseYmdLocal(event.startDate);
    const end = parseYmdLocal(event.endDate);
    if (end.getTime() < weekStart.getTime() || start.getTime() > weekEnd.getTime()) {
      continue;
    }
    const segStart = maxDate(start, weekStart);
    const segEnd = minDate(end, weekEnd);
    clamped.push({
      colStart: dayDiff(weekStart, segStart) + 1,
      colSpan: dayDiff(segStart, segEnd) + 1,
      continuesLeft: start.getTime() < weekStart.getTime(),
      continuesRight: end.getTime() > weekEnd.getTime(),
    });
  }

  clamped.sort((a, b) => a.colStart - b.colStart);

  const merged: WeekSpanUnionSegment[] = [];
  for (const segment of clamped) {
    const last = merged[merged.length - 1];
    const lastEnd = last ? last.colStart + last.colSpan - 1 : 0;
    // 날짜가 겹칠 때만 병합 — 맞닿기만 한(인접) 별개 일정은 분리 유지.
    if (last && segment.colStart <= lastEnd) {
      const segmentEnd = segment.colStart + segment.colSpan - 1;
      last.colSpan = Math.max(lastEnd, segmentEnd) - last.colStart + 1;
      last.continuesLeft = last.continuesLeft || (segment.colStart === 1 && segment.continuesLeft);
      last.continuesRight = last.continuesRight || (segmentEnd === 7 && segment.continuesRight);
    } else {
      merged.push({ ...segment });
    }
  }
  return merged;
}

/**
 * 한 주의 레인을 그 주 안에서만 배정한다(데스크톱 캘린더, 2026-12-28 오너 승인 시안 5번).
 *
 * 종전의 월 전체 기준 배정은 한 캠페인을 모든 주에서 같은 높이에 두는 대신,
 * 다른 주에 자리를 잡은 바 때문에 이 주에 빈 층이 남는다. 여기서는 주마다 새로 채워
 * 레인 번호에 빈 곳이 없고, 상한도 없어 어떤 바도 빠지지 않는다. 대신 주가 바뀌면 같은
 * 캠페인의 높이가 달라질 수 있다(오너가 시안에서 확인한 맞바꿈).
 *
 * 정렬은 이 주 안으로 자른 기간으로 본다: 시작 열 → 긴 것 먼저 → 원래 시작일 → id.
 * 그래서 주 중간에 끝나는 바가 한 주를 채우는 바 아래로 내려간다. 앞뒤 달 채움 칸에만
 * 걸친 이벤트도 그린다.
 */
export function layoutWeekLanes(
  events: MobileCalendarEvent[],
  week: MonthGridDay[],
): { segments: WeekLaneSegment[]; laneCount: number } {
  const weekStart = week[0].date;
  const weekEnd = week[6].date;

  const clamped = events
    .map((event) => {
      const start = parseYmdLocal(event.startDate);
      // 종료일이 시작일보다 앞선 잘못된 값이면 폭이 0 이하가 되어 바가 사라진다 — 하루짜리로 본다.
      return { event, start, end: maxDate(start, parseYmdLocal(event.endDate)) };
    })
    .filter(({ start, end }) => end >= weekStart && start <= weekEnd)
    .map(({ event, start, end }) => {
      const segStart = maxDate(start, weekStart);
      return {
        event,
        start,
        colStart: dayDiff(weekStart, segStart) + 1,
        colSpan: dayDiff(segStart, minDate(end, weekEnd)) + 1,
        continuesLeft: start < weekStart,
        continuesRight: end > weekEnd,
      };
    })
    .sort(
      (a, b) =>
        a.colStart - b.colStart ||
        b.colSpan - a.colSpan ||
        a.start.getTime() - b.start.getTime() ||
        (a.event.id < b.event.id ? -1 : a.event.id > b.event.id ? 1 : 0),
    );

  /** 레인별로 마지막 바가 끝나는 열(1~7). */
  const laneEnds: number[] = [];
  const segments = clamped.map(
    ({ event, colStart, colSpan, continuesLeft, continuesRight }): WeekLaneSegment => {
      const free = laneEnds.findIndex((lastCol) => lastCol < colStart);
      const lane = free === -1 ? laneEnds.length : free;
      laneEnds[lane] = colStart + colSpan - 1;
      return { event, lane, colStart, colSpan, continuesLeft, continuesRight };
    },
  );

  segments.sort((a, b) => a.lane - b.lane || a.colStart - b.colStart);
  return { segments, laneCount: laneEnds.length };
}
