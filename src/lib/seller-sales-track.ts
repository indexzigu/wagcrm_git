// 셀러 목록 「최근 12개월 판매」 막대 — 위치 계산 단일 진실 원천 (client-safe, 순수).
//
// 표시 전용이다: 여기서 나온 값으로 점수를 매기거나 줄을 세우지 않는다(오너 승인 2026-12-28, 시안 3).
//
// 왜 화면에서 계산하나: 셀러 목록 페이로드는 캐시된다. 서버가 「판매중」을 미리 박아 두면 캐시가 사는 동안
// 막대가 낡는다. 서버(seller-summary.ts)는 날짜와 `run` 만 싣고, 종류·위치는 여기서 지금 시각으로 정한다.
//
// 종류(끝남·판매중·시작예정)는 목록의 상태 글자(`campaignRecency` · seller-summary 신호)와 **같은 순간 비교**로
// 정한다. 날짜 단위로 따로 재면 마지막 날에 글자는 「오늘 종료」인데 막대는 판매중으로 갈린다.
// 가로 위치만 KST 날짜 단위다.

const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 창 = 지난 365일 + 앞으로 35일. 오늘 선은 늘 같은 자리(91.25%)에 선다. */
export const SALES_TRACK_PAST_DAYS = 365;
export const SALES_TRACK_FUTURE_DAYS = 35;
const WINDOW_DAYS = SALES_TRACK_PAST_DAYS + SALES_TRACK_FUTURE_DAYS;
export const SALES_TRACK_TODAY_PCT = (SALES_TRACK_PAST_DAYS / WINDOW_DAYS) * 100;

/** 며칠짜리 판매도 보이게 하는 최소 폭 — 열 최소 폭(152px)에서 약 6px. */
export const SALES_TRACK_MIN_WIDTH_PCT = 4;

/** 이 날짜(1일 기준) 전이면 지난달 눈금이 「오늘」 글자와 겹쳐 한 달 더 앞부터 적는다. */
const LAST_MONTH_TICK_FROM_DAY = 20;

/** 서버가 싣는 캠페인 기간 한 줄(딜 단위). 같은 `groupId` 는 화면에서 막대 하나로 접는다. */
export type SellerSalesSpan = {
  startDate: string;
  endDate: string;
  groupId: string | null;
  /** 실제 진행 상태(`RUN_STATUSES`)인가. false 면 시작 전일 때만 「시작예정」으로 그린다. */
  run: boolean;
};

export type SalesTrackKind = "ended" | "active" | "upcoming";

export type SalesTrackSegment = {
  kind: SalesTrackKind;
  leftPct: number;
  widthPct: number;
  /** 앞으로 시작할 날(KST) `MM.DD` — 「12.30 시작예정」 태그에 쓴다. 시작예정이 아니면 null. */
  nextStartLabel: string | null;
};

/** KST 달력 날짜의 일련번호 — `toKstYmd`(date-utils)와 같은 경계(KST 는 서머타임이 없어 고정 9시간). */
function kstDay(ms: number): number {
  return Math.floor((ms + KST_OFFSET_MS) / DAY_MS);
}

function dayLabel(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(5, 10).replace("-", ".");
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** `nextStartMs` = 아직 시작 안 한 구성원 중 가장 이른 시작 — 일부가 끝난 그룹에서 지난 날짜를 예정일로 적지 않기 위해 따로 든다. */
type Campaign = { startMs: number; endMs: number; kind: SalesTrackKind; nextStartMs: number };

function kindAt(startMs: number, endMs: number, nowMs: number): SalesTrackKind {
  if (startMs > nowMs) return "upcoming";
  return endMs >= nowMs ? "active" : "ended";
}

/** 목록 상태 글자(`campaignRecency`)의 우선순위와 같다: 판매중 > 시작예정 > 종료. */
const KIND_PRIORITY: Record<SalesTrackKind, number> = { ended: 0, upcoming: 1, active: 2 };

/** 자격 없는 줄을 먼저 거른 뒤 그룹을 한 캠페인(구성원 기간을 감싼 구간)으로 접는다. */
function foldCampaigns(spans: readonly SellerSalesSpan[], nowMs: number): Campaign[] {
  const campaigns: Campaign[] = [];
  const byGroup = new Map<string, Campaign>();
  for (const span of spans) {
    const startMs = Date.parse(span.startDate);
    const endMs = Date.parse(span.endDate);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
    const kind = kindAt(startMs, endMs, nowMs);
    if (!span.run && kind !== "upcoming") continue;
    const nextStartMs = kind === "upcoming" ? startMs : Number.POSITIVE_INFINITY;
    const folded = span.groupId ? byGroup.get(span.groupId) : undefined;
    if (folded) {
      folded.startMs = Math.min(folded.startMs, startMs);
      folded.endMs = Math.max(folded.endMs, endMs);
      folded.nextStartMs = Math.min(folded.nextStartMs, nextStartMs);
      if (KIND_PRIORITY[kind] > KIND_PRIORITY[folded.kind]) folded.kind = kind;
      continue;
    }
    const campaign = { startMs, endMs, kind, nextStartMs };
    campaigns.push(campaign);
    if (span.groupId) byGroup.set(span.groupId, campaign);
  }
  return campaigns;
}

/** 캠페인 기간 → 막대(시작일 순). 창 밖에서 끝난 판매는 뺀다. */
export function buildSalesTrack(spans: readonly SellerSalesSpan[], now: Date): SalesTrackSegment[] {
  const today = kstDay(now.getTime());
  const windowStart = today - SALES_TRACK_PAST_DAYS;
  const toPct = (day: number) => ((day - windowStart) / WINDOW_DAYS) * 100;

  return foldCampaigns(spans, now.getTime())
    .map((c) => ({
      kind: c.kind,
      startDay: kstDay(c.startMs),
      endDay: Math.max(kstDay(c.startMs), kstDay(c.endMs)),
      nextStartLabel: c.kind === "upcoming" ? dayLabel(kstDay(c.nextStartMs)) : null,
    }))
    // 종료일은 그날까지 판매다(하루 포함) — 막대 끝은 다음 날 0시.
    .filter((c) => c.endDay + 1 > windowStart)
    .sort((a, b) => a.startDay - b.startDay || a.endDay - b.endDay)
    .map((c) => {
      // 최소 폭으로 늘린 막대가 오늘 선을 넘어 끝난 판매가 진행 중처럼, 예정이 시작된 것처럼 보이지 않게 가둔다.
      const min = c.kind === "upcoming" && c.startDay >= today ? SALES_TRACK_TODAY_PCT : 0;
      const max = c.kind === "ended" ? SALES_TRACK_TODAY_PCT : 100;
      const left = clamp(toPct(c.startDay), min, max);
      const right = clamp(toPct(c.endDay + 1), min, max);
      const widthPct = Math.max(right - left, SALES_TRACK_MIN_WIDTH_PCT);
      return {
        kind: c.kind,
        leftPct: clamp((left + right - widthPct) / 2, min, max - widthPct),
        widthPct,
        nextStartLabel: c.nextStartLabel,
      };
    });
}

/** 두 달 간격 월 눈금(왼쪽 → 오른쪽). */
export function salesTrackMonthTicks(now: Date): Array<{ label: string; leftPct: number }> {
  const today = kstDay(now.getTime());
  const windowStart = today - SALES_TRACK_PAST_DAYS;
  const kstToday = new Date(today * DAY_MS);
  const ticks: Array<{ label: string; leftPct: number }> = [];
  for (let back = kstToday.getUTCDate() >= LAST_MONTH_TICK_FROM_DAY ? 1 : 2; back <= 12; back += 2) {
    const month = new Date(Date.UTC(kstToday.getUTCFullYear(), kstToday.getUTCMonth() - back, 1));
    const day = month.getTime() / DAY_MS;
    if (day < windowStart) break;
    ticks.unshift({ label: `${month.getUTCMonth() + 1}월`, leftPct: ((day - windowStart) / WINDOW_DAYS) * 100 });
  }
  return ticks;
}
