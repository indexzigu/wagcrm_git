import type { CampaignRow, CampaignStatus } from "./crm-types";
import { IMMINENT_DAYS } from "./date-utils";
import { isStagnantAfterDays } from "./stagnant";

export type CampaignActionTone = "overdue" | "today" | "upcoming" | "done";

/** 기한 판정의 화면 낱말 — 판정 코드를 그대로 찍지 않는다. */
export const ACTION_TONE_WORD: Record<CampaignActionTone, string> = {
  overdue: "지연",
  today: "오늘",
  upcoming: "예정",
  done: "—",
};

type CampaignAction = {
  label: string;
  dueDate: string | null;
  tone: CampaignActionTone;
  isStagnant: boolean;
  stagnantDays: number | null;
};

// 「다음 할 일」은 **명사 + 기한**으로 읽힌다(「셀러확정 10.12」) — 지시문(「~ 필요」)을 쓰지 않는다
// (오너 확정 2026-10-08, 설계 정본 docs/private/specs/2026-10-08-status-wording-proposal.md A3).
// 할 일이 끝난 단계(COMPLETED·DROPPED)는 낱말이 없다 — 기한도 없어 표면이 그리지 않는다.
const ACTION_COPY: Record<CampaignStatus, { label: string; offsetDays: number | null }> = {
  PROPOSAL: { label: "셀러확정", offsetDays: -3 },
  PREPARATION: { label: "오픈준비", offsetDays: -1 },
  ACTIVE: { label: "판매마감", offsetDays: 0 },
  CLOSED: { label: "매출수집", offsetDays: 1 },
  SETTLEMENT_WAIT: { label: "정산확인", offsetDays: 10 },
  SETTLEMENT_IN_PROGRESS: { label: "정산처리", offsetDays: 14 },
  COMPLETED: { label: "", offsetDays: null },
  DROPPED: { label: "", offsetDays: null },
};

// 정체 임계는 `stagnant.ts`(SSOT)가 소유한다 — 여기 있던 두 번째 표는 크론과 값이
// 어긋나(PREPARATION 3 vs 7) 화면과 알림이 다른 답을 말하게 했다(2026-07-17 제거).

const DAY_MS = 24 * 60 * 60 * 1000;

function parseYmd(value: string) {
  return new Date(`${value}T00:00:00Z`);
}

function isValidDate(value: Date) {
  return !Number.isNaN(value.getTime());
}

function formatYmd(value: Date) {
  return value.toISOString().slice(0, 10);
}

function addDays(value: string | null | undefined, amount: number) {
  if (!value) return null;
  const date = parseYmd(value);
  if (!isValidDate(date)) return null;
  date.setUTCDate(date.getUTCDate() + amount);
  return formatYmd(date);
}

function dayDiff(from: Date, to: Date) {
  const fromDay = new Date(Date.UTC(from.getFullYear(), from.getMonth(), from.getDate()));
  const toDay = new Date(Date.UTC(to.getFullYear(), to.getMonth(), to.getDate()));
  return Math.floor((toDay.getTime() - fromDay.getTime()) / DAY_MS);
}

export function getCampaignAction(campaign: CampaignRow, now = new Date()): CampaignAction {
  const action = ACTION_COPY[campaign.status];
  // 기간 미정(T-313)이면 날짜가 자리표시라 기한을 만들지 않는다(만들면 생성 직후부터 「지남」).
  const dueDate =
    action.offsetDays == null || campaign.periodUnset
      ? null
      : addDays(
          campaign.status === "ACTIVE" ||
            campaign.status === "CLOSED" ||
            campaign.status === "SETTLEMENT_WAIT" ||
            campaign.status === "SETTLEMENT_IN_PROGRESS"
            ? campaign.endDate
            : campaign.startDate,
          action.offsetDays,
        );

  const dueDateValue = dueDate ? parseYmd(dueDate) : null;
  const tone: CampaignActionTone =
    dueDateValue == null || !isValidDate(dueDateValue)
      ? "done"
      : dayDiff(now, dueDateValue) < 0
        ? "overdue"
        : dayDiff(now, dueDateValue) === 0
          ? "today"
          : "upcoming";

  const daysSinceUpdate = dayDiff(new Date(campaign.updatedAt), now);
  const isStagnant = isStagnantAfterDays(campaign.status, daysSinceUpdate);

  return {
    label: action.label,
    dueDate,
    tone,
    isStagnant,
    stagnantDays: isStagnant ? daysSinceUpdate : null,
  };
}

export function formatCampaignActionDate(value: string | null) {
  if (!value) return null;
  return value.slice(5).replace("-", ".");
}

/** 기한(YYYY-MM-DD)까지 남은 날. 지났으면 음수, 읽을 수 없으면 null — `tone` 판정과 같은 날짜 셈이다. */
export function daysUntilYmd(value: string | null | undefined, now: Date = new Date()): number | null {
  if (!value) return null;
  const date = parseYmd(value);
  return isValidDate(date) ? dayDiff(now, date) : null;
}

export type SaleRemaining = {
  /** 마감까지 남은 날(1 이상 — 오늘·지남은 기존 「오늘」·「지연」 표기가 맡는다). */
  daysLeft: number;
  /** 판매 기간 전체 일수와 오늘이 며칠째인지(시작일 = 1일째). */
  totalDays: number;
  dayNumber: number;
  /** 카드의 날짜 색과 같은 기준(3일 이하)으로 마감이 가까운가. */
  isSoon: boolean;
};

/**
 * 판매중 캠페인의 남은 날 — 칸반 카드·테이블·타임라인이 같이 읽는다.
 * 마감이 오늘이거나 지났으면 null 이다. 그때는 「판매마감 오늘」·「판매마감 MM.DD 지연」이 맞는 말이고,
 * 「0일 남음」 같은 두 번째 표현을 만들지 않는다. 기간 미정(T-313)도 null.
 */
export function getSaleRemaining(campaign: CampaignRow, now: Date = new Date()): SaleRemaining | null {
  if (campaign.status !== "ACTIVE") return null;
  const action = getCampaignAction(campaign, now);
  if (action.tone !== "upcoming") return null;
  const daysLeft = daysUntilYmd(action.dueDate, now);
  const untilStart = daysUntilYmd(campaign.startDate, now);
  if (daysLeft == null || untilStart == null) return null;
  const totalDays = Math.max(daysLeft - untilStart + 1, 1);
  return {
    daysLeft,
    totalDays,
    dayNumber: Math.min(Math.max(1 - untilStart, 0), totalDays),
    isSoon: daysLeft <= IMMINENT_DAYS,
  };
}

export type CampaignActionSummary = { text: string; tone: "overdue" | "soon" | "plain" };

/** 「다음 할 일」 한 줄(테이블 칸·타임라인 미리보기). 할 일이나 기한이 없으면 null. */
export function summarizeCampaignAction(
  campaign: CampaignRow,
  now: Date = new Date(),
): CampaignActionSummary | null {
  const remaining = getSaleRemaining(campaign, now);
  const action = getCampaignAction(campaign, now);
  if (!action.dueDate) return null;
  if (remaining) {
    return { text: `${action.label} ${remaining.daysLeft}일 남음`, tone: remaining.isSoon ? "soon" : "plain" };
  }
  const date = formatCampaignActionDate(action.dueDate);
  if (action.tone === "overdue") return { text: `${action.label} ${date} 지연`, tone: "overdue" };
  if (action.tone === "today") return { text: `${action.label} 오늘`, tone: "soon" };
  return { text: `${action.label} ${date}`, tone: "plain" };
}
