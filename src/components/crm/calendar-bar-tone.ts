import type { CampaignStatus } from "@/lib/crm-types";

/** 바가 말하는 것은 셋이다 — 앞으로 열 것 · 지금 파는 것 · 끝난 것. (드랍은 따로) */
export type CalendarBarPhase = "planned" | "live" | "ended" | "dropped";

export const CALENDAR_BAR_PHASE: Record<CampaignStatus, CalendarBarPhase> = {
  PROPOSAL: "planned",
  PREPARATION: "planned",
  ACTIVE: "live",
  CLOSED: "ended",
  SETTLEMENT_WAIT: "ended",
  SETTLEMENT_IN_PROGRESS: "ended",
  COMPLETED: "ended",
  DROPPED: "dropped",
};

/**
 * 데스크톱 캘린더 바의 채움 — 진한 면을 걷어내고 세 가지로만 가른다(오너 승인 2027-01-01).
 * 예정 = 점선 테두리, 판매중 = 옅은 청록, 끝난 판매 = 회색. 단계별 상태(정산대기 등)는 바의 제목과
 * 팝오버, 화면낭독기 글자가 말한다. 달력에서 판단하는 것은 「언제 비고 언제 겹치나」라서
 * 여덟 색을 외우게 하지 않는다.
 *
 * 글자 대비는 칸 바탕(흰색·주말·앞뒤 달·매출 공백 틴트) 어디서나 4.5 이상이어야 한다.
 * ⛔ 드랍을 회색 채움으로 합치지 말 것 — 취소된 일정이 「끝난 판매」로 읽힌다(취소선이 가른다).
 */
const PHASE_CLASS: Record<CalendarBarPhase, string> = {
  planned: "border border-dashed border-slate-500 bg-card text-slate-700",
  live: "border border-status-active/70 bg-status-active/15 text-status-active",
  ended: "border border-slate-300 bg-slate-100 text-slate-600",
  dropped: "border border-slate-300 bg-card text-slate-600 line-through",
};

export const calendarPhaseClassName = PHASE_CLASS;

export const calendarBarClassName = Object.fromEntries(
  Object.entries(CALENDAR_BAR_PHASE).map(([status, phase]) => [status, PHASE_CLASS[phase]]),
) as Record<CampaignStatus, string>;

/**
 * 일정이 겹친 바의 테. 아직 바꿀 수 있는 일정만 굵게 두르고, 이미 끝난 판매는 1px 로 낮춘다 —
 * 옅은 바 둘레의 굵은 빨강이 「판매중」보다 먼저 보이지 않게 한다.
 */
export function calendarConflictRing(status: CampaignStatus): string {
  const ended = CALENDAR_BAR_PHASE[status] === "ended";
  return ended ? "ring-1 ring-status-urgent" : "ring-2 ring-status-urgent ring-offset-1";
}
