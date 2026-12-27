import { daysUntilYmd, formatCampaignActionDate, getCampaignAction, getSaleRemaining } from "./campaign-actions";
import type { CampaignRow } from "./crm-types";

/**
 * 판매 관리 「타임라인」 보기의 위치·문구 계산(오너 승인 시안 2026-12-27). 화면은 이 결과를 그리기만 한다.
 *
 * 창은 7주다: 지난 2주 + 이번 주 + 앞으로 4주. 월요일에서 시작해 주 눈금이 달력과 맞는다.
 * 날짜 셈은 전부 「오늘 기준 며칠」(`daysUntilYmd`)로 한다 — 「다음 할 일」의 지연 판정과 같은 셈이라
 * 막대와 문구가 하루 어긋날 수 없다.
 */
export const TIMELINE_DAYS = 49;
const WEEKS_BEFORE = 2;

/** 막대 옆 글자가 들어갈 자리(일) — 오른쪽에 이만큼 없으면 왼쪽에 둔다. */
const LABEL_ROOM_DAYS = 17;
const MARKER_LABEL_ROOM_DAYS = 9;

export type TimelineWindow = {
  /** 창 첫날부터 오늘까지의 일수(0~). */
  todayIndex: number;
  /** 주 시작(월요일) 눈금. `showLabel` 이 false 면 「오늘」 글자와 겹쳐 선만 긋는다. */
  weeks: { index: number; label: string; showLabel: boolean }[];
  todayLabel: string;
};

export type TimelineTone = "overdue" | "soon" | "plain";

export type TimelineRow =
  /** 막대 없이 글자만 — 기간 미정이거나 창 밖(왼쪽=이미 끝남, 오른쪽=한참 뒤). */
  | { kind: "text"; side: "left" | "right"; text: string; tone: TimelineTone }
  | {
      kind: "bar";
      /** 창 너비에 대한 백분율. */
      left: number;
      width: number;
      /** 판매중일 때 막대 안에서 지난 부분의 백분율. 그 외 상태는 null. */
      elapsed: number | null;
      /** 창 밖으로 이어지는 쪽은 모서리를 자르고 테두리를 긋지 않는다. */
      clippedStart: boolean;
      clippedEnd: boolean;
      label: { text: string; strong: string | null; tone: TimelineTone; side: "after" | "before" | "inside" } | null;
      /** 정산확인일 점(정산대기). */
      marker: { at: number; text: string; tone: TimelineTone; side: "after" | "before" } | null;
    };

const pct = (days: number) => (days / TIMELINE_DAYS) * 100;

function shortDate(date: Date): string {
  return `${String(date.getMonth() + 1).padStart(2, "0")}.${String(date.getDate()).padStart(2, "0")}`;
}

export function getTimelineWindow(now: Date = new Date()): TimelineWindow {
  const sinceMonday = (now.getDay() + 6) % 7;
  const todayIndex = WEEKS_BEFORE * 7 + sinceMonday;
  const todayCenter = todayIndex + 0.5;
  const weeks = Array.from({ length: TIMELINE_DAYS / 7 }, (_, week) => {
    const index = week * 7;
    return {
      index,
      label: shortDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + index - todayIndex)),
      showLabel: index < todayCenter - 6 || index > todayCenter + 3,
    };
  });
  return { todayIndex, weeks, todayLabel: `오늘 ${shortDate(now)}` };
}

/** 시작 전 줄이 다음 할 일을 말하기 시작하는 남은 일수. */
const DUE_SOON_DAYS = 3;

export function getTimelineRow(campaign: CampaignRow, now: Date = new Date()): TimelineRow {
  const untilStart = daysUntilYmd(campaign.startDate, now);
  const untilEnd = daysUntilYmd(campaign.endDate, now);
  if (campaign.periodUnset || untilStart == null || untilEnd == null || untilEnd < untilStart) {
    return { kind: "text", side: "left", text: "기간 미정", tone: "plain" };
  }

  const { todayIndex } = getTimelineWindow(now);
  const start = todayIndex + untilStart;
  /** 종료일은 그날 끝까지다 — 막대 끝은 다음 날 0시. */
  const end = todayIndex + untilEnd + 1;
  const startText = formatCampaignActionDate(campaign.startDate);
  const endText = formatCampaignActionDate(campaign.endDate);

  const action = getCampaignAction(campaign, now);
  const tone: TimelineTone = action.tone === "overdue" ? "overdue" : action.tone === "today" ? "soon" : "plain";
  const dueText =
    action.tone === "overdue"
      ? `${formatCampaignActionDate(action.dueDate)} 지연`
      : action.tone === "today"
        ? "오늘"
        : formatCampaignActionDate(action.dueDate);

  if (end <= 0) {
    return { kind: "text", side: "left", text: `← ${endText} 종료 · ${action.label} ${dueText}`, tone };
  }
  if (start >= TIMELINE_DAYS) {
    return { kind: "text", side: "right", text: `${startText} 시작 · ${untilStart}일 뒤 →`, tone: "plain" };
  }

  const barStart = Math.max(start, 0);
  const barEnd = Math.min(end, TIMELINE_DAYS);
  const bar = {
    kind: "bar" as const,
    left: pct(barStart),
    width: pct(barEnd - barStart),
    elapsed: null as number | null,
    clippedStart: start < 0,
    clippedEnd: end > TIMELINE_DAYS,
  };
  const labelSide =
    TIMELINE_DAYS - barEnd >= LABEL_ROOM_DAYS ? "after" : barStart >= LABEL_ROOM_DAYS ? "before" : "inside";

  if (campaign.status === "ACTIVE") {
    const elapsedDays = Math.min(Math.max(todayIndex + 0.5 - barStart, 0), barEnd - barStart);
    const remaining = getSaleRemaining(campaign, now);
    return {
      ...bar,
      elapsed: (elapsedDays / (barEnd - barStart)) * 100,
      label: remaining
        ? {
            text: `${endText} 종료 · `,
            strong: `${remaining.daysLeft}일 남음`,
            tone: remaining.isSoon ? "soon" : "plain",
            side: labelSide,
          }
        : {
            text: action.tone === "today" ? "오늘 종료" : `${endText} 종료 · 판매마감 지연`,
            strong: null,
            tone,
            side: labelSide,
          },
      marker: null,
    };
  }

  if (campaign.status === "SETTLEMENT_WAIT") {
    const untilDue = daysUntilYmd(action.dueDate, now);
    const at = untilDue == null ? null : todayIndex + untilDue + 0.5;
    if (at != null && at < TIMELINE_DAYS) {
      return {
        ...bar,
        label: null,
        marker: {
          at: pct(at),
          text: `${action.label} ${dueText}`,
          tone,
          side: TIMELINE_DAYS - at >= MARKER_LABEL_ROOM_DAYS ? "after" : "before",
        },
      };
    }
  }

  if (campaign.status === "PREPARATION") {
    const untilDue = daysUntilYmd(action.dueDate, now);
    // 오픈준비가 코앞이면 「N일 뒤」 대신 그 할 일을 말한다 — 색만 바뀌고 이유가 안 보이지 않게(테이블·칸반과 같은 낱말).
    const isDueSoon = untilDue != null && untilDue >= 0 && untilDue <= DUE_SOON_DAYS;
    const when = isDueSoon
      ? `${action.label} ${dueText}`
      : untilStart > 0
        ? `${untilStart}일 뒤`
        : untilStart === 0
          ? "오늘"
          : `${-untilStart}일 지남`;
    return {
      ...bar,
      label: {
        text: `${startText} 시작 · ${when}${action.tone === "overdue" ? ` · ${action.label} 지연` : ""}`,
        strong: null,
        tone,
        side: labelSide,
      },
      marker: null,
    };
  }

  return {
    ...bar,
    label: { text: `${endText} 종료 · ${action.label} ${dueText}`, strong: null, tone, side: labelSide },
    marker: null,
  };
}
