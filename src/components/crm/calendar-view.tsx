"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowDownCircle,
  ArrowUp,
  Boxes,
  CalendarRange,
  CircleAlert,
  ExternalLink,
  Landmark,
  Plus,
  UserRound,
  X,
} from "lucide-react";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { HelpTip } from "@/components/crm/help-tip";
import { Skeleton } from "@/components/ui/skeleton";
import {
  calendarBarClassName,
  calendarConflictRing,
  calendarPhaseClassName,
  type CalendarBarPhase,
} from "@/components/crm/calendar-bar-tone";
import { StatusBadge } from "@/components/crm/status-badge";
import { MONEY_DIRECTION_ICON } from "@/lib/money-direction";
import { cn } from "@/lib/utils";
import { formatCurrency, formatDate } from "@/lib/format";
import { formatDateRange } from "@/lib/date-utils";
import { campaignStatusLabels } from "@/lib/crm-types";
import {
  buildCalendarEntities,
  buildGapUrgencyByDate,
  collectMoneyMarkersByDate,
  foldGroupMoney,
  moneySlotAmountDisplay,
  sumMoneySlotAmounts,
  toMoneySlotAmountDisplay,
  type CalendarCampaignInput,
  type CalendarEntity,
  type MoneyMarkerEvent,
} from "@/lib/calendar-entities";
import {
  resolveCampaignMoneySlots,
  resolveMoneySlotEffectiveDate,
  type CampaignMoneySlot,
  type MoneySlotAmountDisplay,
} from "@/lib/tax-filing-board";
import type { ScheduleGap } from "@/lib/schedule-gap-briefing";
import type { MobileCampaignSalesResponse } from "@/lib/mobile-campaign-sales";
import {
  getMonthGridWeeks,
  layoutWeekLanes,
  toYmd,
  type MobileCalendarEvent,
  type MonthGridDay,
} from "@/lib/mobile-schedule-grid";

import {
  dedupeFinanceEventsAgainstCrm,
  type IcloudFinanceEvent,
} from "@/lib/icloud-finance-schedule";

/** 캘린더 입력 = 월 캠페인(자금 필드 포함). calendar-entities의 입력 타입 재사용. */
export type CalendarCampaign = CalendarCampaignInput;

type CalendarViewProps = {
  campaigns: CalendarCampaign[];
  /** iCloud 회계 캘린더 읽기 전용 일정 — 같은 날 기존 CRM 정산 마커와 중복 제외 후 표시. */
  financeEvents?: IcloudFinanceEvent[];
  month: string; // YYYY-MM
  onCampaignClick?: (campaignId: string) => void;
  /** 매출 공백 구간(getScheduleGapBriefing) — DANGER/URGENT 날짜에 셀 배경 틴트. */
  gaps?: ScheduleGap[];
  /** 날짜 셀에서 예비 일정 생성 진입(YYYY-MM-DD 프리필). 미제공 시 어포던스 미노출. */
  onCreateDraft?: (ymd: string) => void;
  /** 이 달 자료를 기다리는 중 — 앞 달 바를 그대로 두지 않고 바 자리를 뼈대로 채운다. */
  loading?: boolean;
};

const DAY_LABELS = ["일", "월", "화", "수", "목", "금", "토"];

// 데스크톱은 세로 여유가 있어 실 캠페인을 숨기지 않는다(P3 역방향). 종전의 레인 상한(20)은
// 2026-12-28 오너 승인 시안 5번으로 없앴다 — 상한을 넘은 바가 「더 있음」 표시도 없이 사라졌다.
// 레인은 주마다 새로 채우고(`layoutWeekLanes`) 주 높이는 그 주가 쓴 레인 수로 정한다.
const BAR_HEIGHT = 24; // px per lane
const BAR_GAP = 4;
const BARS_PADDING = 4;
// 스팬바 좌우 거터(px). ⚠️ margin 으로 주지 말 것 — 폭이 %라 margin 이 그대로
// 더해져 마지막 열까지 닿는 바가 컨테이너를 2px 넘친다(실측). 폭에서 빼서
// 안쪽으로 넣는다. 계약: calendar-view.test.tsx "스팬바 가로 기하".
const BAR_GUTTER = 2;
const MIN_BARS_HEIGHT = 2 * (BAR_HEIGHT + BAR_GAP) + BARS_PADDING * 2;

// 고정 양력 공휴일 (MM-DD) + 연도별 음력 공휴일 (YYYY-MM-DD)
const SOLAR_HOLIDAYS: Record<string, string> = {
  "01-01": "신정",
  "03-01": "삼일절",
  "05-05": "어린이날",
  "06-06": "현충일",
  "08-15": "광복절",
  "10-03": "개천절",
  "10-09": "한글날",
  "12-25": "성탄절",
};

const LUNAR_HOLIDAYS: Record<string, string> = {
  "2025-01-28": "설 연휴",
  "2025-01-29": "설날",
  "2025-01-30": "설 연휴",
  "2025-05-05": "어린이날·부처님오신날",
  "2025-05-06": "대체휴일",
  "2025-10-05": "추석 연휴",
  "2025-10-06": "추석",
  "2025-10-07": "추석 연휴",
  "2025-10-08": "대체휴일",
  "2026-02-16": "설 연휴",
  "2026-02-17": "설날",
  "2026-02-18": "설 연휴",
  "2026-05-24": "부처님오신날",
  "2026-05-25": "대체휴일",
  "2026-09-24": "추석 연휴",
  "2026-09-25": "추석",
  "2026-09-26": "추석 연휴",
};

function getHoliday(ymd: string): string | null {
  if (LUNAR_HOLIDAYS[ymd]) return LUNAR_HOLIDAYS[ymd];
  const mmdd = ymd.slice(5);
  return SOLAR_HOLIDAYS[mmdd] ?? null;
}

/** 셀러 단위로 겹치는 서로 다른 엔티티를 충돌로 표시(그룹은 병합돼 있어 그룹 내부는 충돌 아님). */
function detectConflicts(entities: CalendarEntity[]): Map<string, string[]> {
  const conflicts = new Map<string, string[]>();
  const bySeller = new Map<string, CalendarEntity[]>();
  for (const e of entities) {
    const list = bySeller.get(e.sellerId) ?? [];
    list.push(e);
    bySeller.set(e.sellerId, list);
  }
  for (const [, group] of bySeller) {
    if (group.length < 2) continue;
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i];
        const b = group[j];
        if (a.startDate <= b.endDate && b.startDate <= a.endDate) {
          const aList = conflicts.get(a.key) ?? [];
          if (!aList.includes(b.label)) aList.push(b.label);
          conflicts.set(a.key, aList);
          const bList = conflicts.get(b.key) ?? [];
          if (!bList.includes(a.label)) bList.push(a.label);
          conflicts.set(b.key, bList);
        }
      }
    }
  }
  return conflicts;
}

function parseMonth(month: string): { year: number; monthIndex: number } {
  const [year, m] = month.split("-").map(Number);
  return { year, monthIndex: m - 1 };
}

// ── 자금 마커 ────────────────────────────────────────────────────────
function MoneyMarkerIcon({ event }: { event: MoneyMarkerEvent }) {
  const isDeposit = event.direction === "deposit";
  if (event.state === "completed") {
    const Arrow = isDeposit ? ArrowDown : ArrowUp;
    return (
      <span className="flex size-3.5 items-center justify-center rounded-full bg-status-success">
        <Arrow className="size-2.5 text-white" strokeWidth={3} aria-hidden="true" />
      </span>
    );
  }
  const Icon = MONEY_DIRECTION_ICON[isDeposit ? "in" : "out"];
  if (event.state === "overdue") {
    return (
      <span className="relative inline-flex size-3.5">
        <Icon className="size-3.5 text-status-urgent" aria-hidden="true" />
        <OverdueMark className="size-2" />
      </span>
    );
  }
  return <Icon className="size-3.5 text-status-caution" aria-hidden="true" />;
}

/**
 * 「지연」 마커의 **모양 신호** — 색 말고도 지연을 가른다(상태 표시 기준 ③, 2026-10-08).
 * 예정(caution)과 지연(urgent)은 같은 방향 아이콘이라 종전에는 색만 달랐다. 모서리에
 * 느낌표 배지를 얹어 색을 못 가르는 눈에도 「이것만 다르다」가 보이게 한다.
 * - 자리는 아이콘 상자 **안쪽** 오른쪽 아래다 — 마커 행이 `overflow-hidden` 이라 상자 밖으로
 *   내밀면 잘린다.
 * - 흰 채움은 배지가 밑의 화살표 획과 섞이지 않게 하는 바탕이다(이웃 hue 를 새로 쓰지 않는다).
 */
function OverdueMark({ className }: { className?: string }) {
  return (
    <CircleAlert
      className={cn("absolute -bottom-px -right-px fill-white text-status-urgent", className)}
      strokeWidth={3}
      aria-hidden="true"
    />
  );
}

function moneyStateLabel(state: MoneyMarkerEvent["state"]): string {
  return state === "completed" ? "완료" : state === "overdue" ? "지연" : "예정";
}

/**
 * 대금 일정 한 줄. **슬롯이 라벨·아이콘·읽을 필드를 전부 들고 온다** — 여기서
 * 채널이나 방향을 다시 분기하면 정산 카드·목록과 어휘가 갈린다.
 */
function MoneyRow({
  slot,
  date,
  done,
  amount,
  todayStr,
}: {
  slot: CampaignMoneySlot;
  date?: string | null;
  done?: boolean;
  /**
   * ⚠️ 숫자가 아니라 **판정**을 받는다 — 합산 이관은 금액이 아니라 상태라
   * `₩0` 으로 적으면 「확인된 0원」으로 읽힌다(`MoneySlotAmountDisplay`).
   */
  amount: MoneySlotAmountDisplay;
  todayStr: string;
}) {
  const Icon = MONEY_DIRECTION_ICON[slot.kind === "DEPOSIT" ? "in" : "out"];
  // 자사몰은 지급 줄이 둘이라 상대를 붙이지 않으면 두 줄이 구분되지 않는다.
  const label = `${slot.verb}(${slot.counterpartLabel})`;
  if (!date) {
    return (
      <div className="flex items-center gap-1 text-muted-foreground">
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
        {label} 미정
      </div>
    );
  }
  const overdue = !done && date.slice(0, 10) < todayStr;
  return (
    <div
      className={cn(
        "flex flex-col gap-0.5 font-medium",
        done
          ? "text-status-success"
          : overdue
            ? "text-status-urgent"
            : "text-status-caution",
      )}
    >
      {/* `whitespace-nowrap` 은 구조적 재발 차단이다(#454 정산 목록과 같은 처방) —
          상대 라벨이 붙어 문구가 길어졌으므로, 폭이 다시 빠듯해져도 날짜·상태가
          줄바꿈으로 흩어지지 않게 한다. `tabular-nums` 는 두 줄의 날짜 자릿수를
          세로로 맞춘다. */}
      <span className="flex items-center gap-1 whitespace-nowrap">
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
        {label} <span className="tabular-nums">{formatDate(date)}</span>
        <span className="text-[10px] font-normal">
          {done ? "완료" : overdue ? "지연" : "예정"}
        </span>
      </span>
      {/* ⛔ 「미정」은 줄을 만들지 않는다(종전 동작 보존) — 이 팝오버는 폭이 빠듯해
          알맹이 없는 줄을 늘리지 않는다. 상태 문구는 숫자가 아니므로 tabular-nums 를 빼고,
          같은 사실을 말하는 재무 카드와 **같은 문자열**을 쓴다(SSOT). */}
      {amount.kind === "AMOUNT" && (
        <span className="pl-[18px] text-[11px] tabular-nums text-foreground">
          ₩{formatCurrency(amount.amount)}
        </span>
      )}
      {amount.kind === "STATE" && (
        <span className="pl-[18px] text-[11px] text-muted-foreground">{amount.text}</span>
      )}
    </div>
  );
}

// ── 판매 실적 한 줄 ──────────────────────────────────────────────────
type PopoverSalesState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "done"; sales: MobileCampaignSalesResponse };

/**
 * 팝오버의 누적 매출·주문 수 한 줄(T-225, 오너 결정 2026-10-05 「매출만」).
 *
 * 숫자는 모바일 상세 시트 「매출상세현황」과 **같은 엔드포인트**에서 읽는다 — 화면마다
 * 다른 집계를 쓰면 같은 캠페인의 매출이 두 값으로 보인다. 팝오버가 열릴 때(이 컴포넌트가
 * 마운트될 때) 그 캠페인 하나만 부른다: 달 응답에 싣지 않는 이유는 매출 집계가 스냅샷을
 * 읽는 무거운 경로라서다(mobile-campaign-sales 의 egress 주석).
 *
 * ⛔ 네이버 미연동(`source: "none"`)은 줄을 만들지 않는다 — 「₩0」으로 적으면 「팔린 게
 * 없다」로 읽힌다. 실패는 숨기지 않고 한 줄로 밝힌다.
 */
function PopoverSalesLine({ endpoint, label }: { endpoint: string; label: string }) {
  const [state, setState] = React.useState<PopoverSalesState>({ kind: "loading" });

  React.useEffect(() => {
    // 팝오버를 빨리 닫으면 무거운 집계 요청을 끝까지 돌리지 않는다.
    const controller = new AbortController();
    setState({ kind: "loading" });
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`sales ${response.status}`);
        return response.json() as Promise<MobileCampaignSalesResponse>;
      })
      .then((sales) => {
        if (!controller.signal.aborted) setState({ kind: "done", sales });
      })
      .catch((error) => {
        // 닫혀서 취소한 것은 실패가 아니다.
        if (controller.signal.aborted) return;
        console.error("calendar popover sales fetch failed:", error);
        setState({ kind: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [endpoint]);

  if (state.kind === "loading") {
    return (
      <div className="h-4 w-40 animate-pulse rounded bg-muted" role="status">
        <span className="sr-only">매출 불러오는 중</span>
      </div>
    );
  }
  if (state.kind === "error") {
    return (
      <p role="alert" className="text-xs font-medium text-status-urgent-text">
        매출을 불러오지 못했습니다
      </p>
    );
  }
  const { sales } = state;
  if (sales.source === "none") return null;
  return (
    <div className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground">
      <span>{label}</span>
      <span className="font-semibold tabular-nums text-foreground">
        ₩{formatCurrency(sales.cumulative.revenue)}
      </span>
      <span aria-hidden="true">·</span>
      <span>
        주문 <span className="font-semibold tabular-nums text-foreground">{sales.cumulative.orders}</span>건
      </span>
      {/* 조회 창이 판매 시작 전에서 잘렸으면 누적이 모자란 값이다 — 「주문 0건」과
          「못 읽음」을 구분한다는 오너 원칙(2026-08-03, MobileCampaignSalesResponse.coverage). */}
      {sales.coverage?.truncated ? (
        <span className="text-[11px]">(초반 일부 미집계)</span>
      ) : null}
    </div>
  );
}

// ── 상세 팝오버 ──────────────────────────────────────────────────────
function CampaignPopoverContent({
  member,
  todayStr,
  onCampaignClick,
}: {
  member: CalendarCampaignInput;
  todayStr: string;
  onCampaignClick?: (campaignId: string) => void;
}) {
  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h4 className="truncate text-sm font-semibold text-foreground">
              {member.dealName}
            </h4>
            {member.roundNumber && member.roundNumber > 1 ? (
              <span className="h-4 shrink-0 rounded bg-slate-100 px-1 text-[9px] font-semibold leading-4 text-slate-600">
                {member.roundNumber}차
              </span>
            ) : null}
          </div>
          <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
            <UserRound className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{member.sellerName}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <StatusBadge status={member.status} />
          <PopoverClose
            aria-label="닫기"
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <X className="size-3.5" aria-hidden="true" />
          </PopoverClose>
        </div>
      </div>

      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <CalendarRange className="size-3.5 shrink-0" aria-hidden="true" />
        {formatDateRange(member.startDate, member.endDate)}
      </div>

      <PopoverSalesLine endpoint={`/api/mobile/campaigns/${member.id}/sales`} label="판매금액" />

      {/* ⛔ 2열 그리드로 되돌리지 말 것 — 상대 병기 후 한 줄에 필요한 폭이 155px 인데
          w-72 팝오버의 2열은 열당 113px 라 날짜·상태가 두 줄로 감긴다(실측 2026-08-25).
          자사몰은 두 칸이 「입금 vs 지급」 대칭도 아니라(둘 다 지급) 세로 나열이 의미에도
          맞는다. */}
      <div className="flex flex-col gap-2 rounded-lg bg-muted/50 p-2.5 text-xs">
        {resolveCampaignMoneySlots(member.salesChannel ?? "").map((slot) => (
          <MoneyRow
            key={slot.key}
            slot={slot}
            // ⛔ `member[slot.expectedField]` 로 되돌리지 말 것 — 완료된 칸은 실제로 오간
            // 날을 말한다(도트와 같은 판정을 써야 한 화면에서 두 날짜가 어긋나지 않는다).
            date={resolveMoneySlotEffectiveDate(slot, member).date}
            done={member[slot.flagField]}
            amount={moneySlotAmountDisplay(member, slot)}
            todayStr={todayStr}
          />
        ))}
      </div>

      <Link
        href="/pipeline"
        onClick={() => onCampaignClick?.(member.id)}
        className="flex items-center justify-center gap-1.5 rounded-lg border border-key-edge bg-card bg-(image:--face-key) shadow-key active:shadow-key-pressed py-1.5 text-xs font-medium text-primary hover:bg-muted"
      >
        판매 관리에서 열기
        <ExternalLink className="size-3" aria-hidden="true" />
      </Link>
    </div>
  );
}

function GroupPopoverContent({
  entity,
  todayStr,
  onCampaignClick,
}: {
  entity: CalendarEntity;
  todayStr: string;
  onCampaignClick?: (campaignId: string) => void;
}) {
  // ⛔ 대표 멤버 한 명에서 읽지 말 것 — 정산 금액은 그룹 스칼라가 **없어서**(CG-1 정산
  // 방화벽) dual-read 로 멤버에 복사되지 않는다. 대표만 읽으면 3인 조합이 1/3 로 보였다.
  // 폴딩 규약(금액=합산 · 예정일=대표 · 완료=전원 · 슬롯=채널 합집합)은 `foldGroupMoney`
  // 하나가 소유하고 모바일 묶음(`mobile-calendar-groups`)이 같은 함수를 쓴다.
  const money = foldGroupMoney(entity.members);
  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <h4 className="truncate text-sm font-semibold text-foreground">
            {entity.sellerName}
          </h4>
          <span className="inline-flex h-4 shrink-0 items-center gap-0.5 rounded bg-primary/10 px-1 text-[9px] font-semibold leading-none text-primary">
            <Boxes className="size-2.5" aria-hidden="true" />조합 {entity.memberCount}건
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <StatusBadge status={entity.status} />
          <PopoverClose
            aria-label="닫기"
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <X className="size-3.5" aria-hidden="true" />
          </PopoverClose>
        </div>
      </div>
      <p className="text-[10px] text-muted-foreground">
        표시된 상태는 가장 덜 진행된 멤버 기준입니다.
      </p>

      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <CalendarRange className="size-3.5 shrink-0" aria-hidden="true" />
        {formatDateRange(entity.startDate, entity.endDate)} (롤업)
      </div>

      {/* 조합은 그룹 엔드포인트가 멤버 합계를 낸다 — 모바일 시트와 같은 분기. */}
      {entity.groupId ? (
        <PopoverSalesLine
          endpoint={`/api/mobile/campaign-groups/${entity.groupId}/sales`}
          label="조합 매출"
        />
      ) : null}

      <div className="max-h-56 overflow-y-auto rounded-lg border border-border/60">
        {entity.members.map((member) => (
          <button
            key={member.id}
            type="button"
            onClick={() => onCampaignClick?.(member.id)}
            className="flex w-full items-center gap-2 border-b border-border/40 px-2.5 py-1.5 text-left last:border-b-0 hover:bg-muted/60"
          >
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
              {member.dealName}
              {member.roundNumber && member.roundNumber > 1
                ? ` ${member.roundNumber}차`
                : ""}
            </span>
            <StatusBadge status={member.status} className="shrink-0" />
          </button>
        ))}
      </div>

      {/* ⛔ 2열 그리드로 되돌리지 말 것 — 상대 병기 후 한 줄에 필요한 폭이 155px 인데
          w-72 팝오버의 2열은 열당 113px 라 날짜·상태가 두 줄로 감긴다(실측 2026-08-25).
          자사몰은 두 칸이 「입금 vs 지급」 대칭도 아니라(둘 다 지급) 세로 나열이 의미에도
          맞는다. */}
      <div className="flex flex-col gap-2 rounded-lg bg-muted/50 p-2.5 text-xs">
        {money.slots.map((slot) => (
          <MoneyRow
            key={slot.key}
            slot={slot}
            date={resolveMoneySlotEffectiveDate(slot, money).date}
            done={money[slot.flagField]}
            // 그룹 합계는 숫자다 — 합산 이관은 **캠페인 단위** 마커라 접힌 값에 대응이
            // 없다(전원 합산 이관인 조합의 합계 0 = 「이 조합에서 나갈 물품대금 없음」).
            amount={toMoneySlotAmountDisplay(sumMoneySlotAmounts(entity.members, slot))}
            todayStr={todayStr}
          />
        ))}
      </div>
      {/* 금액의 **모수**를 밝힌다 — 같은 자리에 멤버 한 건의 금액이 뜨던 때와 숫자가
          달라지므로, 이 줄이 없으면 오너가 어느 범위의 돈인지 되묻는다(P2). */}
      <p className="text-[10px] text-muted-foreground">
        일정은 조합 공유(그룹 값이 정본) · 금액은 멤버 {entity.memberCount}건 합계입니다.
      </p>
    </div>
  );
}

// ── 범례 ────────────────────────────────────────────────────────────
const LEGEND_PHASES: { phase: CalendarBarPhase; label: string; detail: string }[] = [
  { phase: "planned", label: "예정", detail: "제안중, 세팅대기" },
  { phase: "live", label: "판매중", detail: "끝나는 날에 「마감」 표시" },
  { phase: "ended", label: "끝난 판매", detail: "마감부터 정산완료" },
  { phase: "dropped", label: "드랍", detail: "취소된 일정" },
];

/** 달력 색·표식 풀이 — 늘 펼쳐 두지 않고 도구줄의 설명 버튼에 담는다. */
export function CalendarLegendTip() {
  return (
    <HelpTip
      label="달력 표시"
      text="점선은 예정, 청록은 판매중, 회색은 끝난 판매, 취소선은 드랍입니다. 빨간 테두리는 같은 셀러의 일정이 겹친 것이고, 날짜 밑 화살표는 입금과 지급입니다."
    >
      <ul className="space-y-1.5">
        {LEGEND_PHASES.map(({ phase, label, detail }) => (
          <li key={phase} className="flex items-center gap-2">
            <span className={cn("h-3 w-6 shrink-0 rounded-sm", calendarPhaseClassName[phase])} aria-hidden="true" />
            <span className="shrink-0 whitespace-nowrap font-medium text-foreground">{label}</span>
            <span>{detail}</span>
          </li>
        ))}
        <li className="flex items-center gap-2">
          <span className="h-3 w-6 shrink-0 rounded-sm bg-card ring-1 ring-status-urgent" aria-hidden="true" />
          <span className="shrink-0 whitespace-nowrap font-medium text-foreground">일정 겹침</span>
          <span>같은 셀러의 기간이 겹침</span>
        </li>
      </ul>
      <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1.5 border-t border-border pt-2.5">
        <span className="inline-flex items-center gap-1">
          <MONEY_DIRECTION_ICON.in className="size-3 text-status-caution" aria-hidden="true" />
          입금 예정
        </span>
        <span className="inline-flex items-center gap-1">
          <MONEY_DIRECTION_ICON.out className="size-3 text-status-caution" aria-hidden="true" />
          지급 예정
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="flex size-3 items-center justify-center rounded-full bg-status-success">
            <ArrowDown className="size-2 text-white" strokeWidth={3} aria-hidden="true" />
          </span>
          완료
        </span>
        <span className="inline-flex items-center gap-1">
          {/* ⚠️ 여기만 **방향축이 아니다** — 「지연」은 심각도이고 아래 화살표는 방향을
              말하려는 것이 아니라 범례 마커로 모양을 빌려 쓴 것이다. 그래서 SSOT 를
              거치지 않고 직접 import 한다(그 예외는 계약 테스트에 사유와 함께 등재). */}
          <span className="relative inline-flex size-3">
            <ArrowDownCircle className="size-3 text-status-urgent" aria-hidden="true" />
            <OverdueMark className="size-[7px]" />
          </span>
          지연
        </span>
        <span className="inline-flex items-center gap-1">
          <Landmark className="size-3 text-status-caution" aria-hidden="true" />
          회계 일정
        </span>
      </div>
    </HelpTip>
  );
}

export function CalendarView({
  campaigns,
  financeEvents = [],
  month,
  onCampaignClick,
  gaps = [],
  onCreateDraft,
  loading = false,
}: CalendarViewProps) {
  const { year, monthIndex } = parseMonth(month);
  const todayStr = toYmd(new Date());

  const entities = React.useMemo(
    () => buildCalendarEntities(loading ? [] : campaigns),
    [campaigns, loading],
  );
  const gapByDate = React.useMemo(() => buildGapUrgencyByDate(gaps), [gaps]);
  const entityByKey = React.useMemo(
    () => new Map(entities.map((e) => [e.key, e])),
    [entities],
  );
  const conflicts = React.useMemo(() => detectConflicts(entities), [entities]);
  // ⛔ `campaigns` 를 다시 넘기지 말 것 — 마커가 바와 **다른 그룹 판정**을 갖는 순간
  // 조합 하나의 입금이 멤버 수만큼 흩어진다(이 함수가 엔티티를 받는 이유).
  const moneyByDate = React.useMemo(
    () => collectMoneyMarkersByDate(entities, todayStr),
    [entities, todayStr],
  );

  const financeByDate = React.useMemo(() => {
    if (loading || financeEvents.length === 0) return new Map<string, IcloudFinanceEvent[]>();
    const crmEntries: Array<{ date: string; label: string }> = [];
    for (const [ymd, list] of moneyByDate.entries()) {
      for (const m of list) {
        crmEntries.push({ date: ymd, label: m.dealLabel });
        if (m.sellerName) crmEntries.push({ date: ymd, label: `${m.sellerName} ${m.dealLabel}` });
      }
    }
    const deduped = dedupeFinanceEventsAgainstCrm(financeEvents, crmEntries);
    const map = new Map<string, IcloudFinanceEvent[]>();
    for (const ev of deduped) {
      const list = map.get(ev.date);
      if (list) list.push(ev);
      else map.set(ev.date, [ev]);
    }
    return map;
  }, [financeEvents, moneyByDate, loading]);

  const weeks = React.useMemo(
    () => getMonthGridWeeks(year, monthIndex),
    [year, monthIndex],
  );
  const laneEvents = React.useMemo<MobileCalendarEvent[]>(
    () =>
      entities.map((e) => ({
        id: e.key,
        startDate: e.startDate.slice(0, 10),
        endDate: e.endDate.slice(0, 10),
      })),
    [entities],
  );
  const weekLayouts = React.useMemo(
    () => weeks.map((week) => ({ week, ...layoutWeekLanes(laneEvents, week) })),
    [weeks, laneEvents],
  );

  return (
    <TooltipProvider>
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-soft-sm">
        {/* Day of week headers */}
        <div className="grid grid-cols-7 border-b bg-muted/30">
          {DAY_LABELS.map((label) => (
            <div
              key={label}
              className="px-2 py-3 text-center text-xs font-semibold text-muted-foreground"
            >
              {label}
            </div>
          ))}
        </div>

        {/* Weeks */}
        {weekLayouts.map(({ week, segments, laneCount }) => {
          const barsAreaHeight = Math.max(
            MIN_BARS_HEIGHT,
            laneCount * (BAR_HEIGHT + BAR_GAP) + BARS_PADDING * 2,
          );

          return (
            <div key={week[0].ymd} className="border-b border-border/30 last:border-b-0">
              {/* Row 1: date numbers + holiday + money markers */}
              <div className="grid grid-cols-7">
                {week.map((day, cellIdx) => (
                  <DateCell
                    key={day.ymd}
                    day={day}
                    cellIdx={cellIdx}
                    todayStr={todayStr}
                    markers={moneyByDate.get(day.ymd)}
                    financeMarkers={financeByDate.get(day.ymd)}
                    entityByKey={entityByKey}
                    gapUrgency={day.inMonth ? gapByDate.get(day.ymd) : undefined}
                    onCampaignClick={onCampaignClick}
                    onCreateDraft={onCreateDraft}
                  />
                ))}
              </div>

              {/* Row 2: campaign bars (lane-packed) */}
              <div
                className="relative grid grid-cols-7"
                style={{ height: `${barsAreaHeight}px` }}
              >
                {week.map((day, cellIdx) => {
                  const gapUrgency = day.inMonth ? gapByDate.get(day.ymd) : undefined;
                  return (
                    <div
                      key={day.ymd}
                      className={cn(
                        "border-r border-border/10 last:border-r-0",
                        !day.inMonth && "bg-muted/10",
                        (cellIdx === 0 || cellIdx === 6) &&
                          day.inMonth &&
                          !gapUrgency &&
                          "bg-slate-50/60",
                        gapUrgency === "DANGER" && "bg-status-urgent/[0.07]",
                        gapUrgency === "URGENT" && "bg-status-caution/[0.08]",
                      )}
                    />
                  );
                })}

                <div className="pointer-events-none absolute inset-0">
                  {loading
                    ? [0, 1].map((lane) => (
                        <Skeleton
                          key={lane}
                          aria-hidden="true"
                          className="absolute rounded-md"
                          style={{
                            left: `calc(${(lane / 7) * 100}% + ${BAR_GUTTER}px)`,
                            width: `calc(${((6 - lane * 2) / 7) * 100}% - ${BAR_GUTTER * 2}px)`,
                            top: `${BARS_PADDING + lane * (BAR_HEIGHT + BAR_GAP)}px`,
                            height: `${BAR_HEIGHT}px`,
                          }}
                        />
                      ))
                    : null}
                  {segments.map((segment) => {
                    const entity = entityByKey.get(segment.event.id);
                    if (!entity) return null;
                    const lane = segment.lane;
                    const conflictNames = conflicts.get(entity.key) ?? [];
                    const hasConflict = conflictNames.length > 0;

                    // 바는 팝오버 트리거다 — div 였을 때는 포인터로만 열렸다(탭 순서에 없음).
                    // 실제 button 이라 Tab 으로 도달하고 Enter/Space 로 열린다(interfaces 점검 묶음 G2).
                    const bar = (
                      <button
                        type="button"
                        className={cn(
                          "pointer-events-auto absolute flex cursor-pointer items-center gap-1 overflow-hidden rounded-md px-1.5 text-left text-[11px] font-medium transition-[filter] duration-150 hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1",
                          calendarBarClassName[entity.status],
                          segment.continuesLeft && "rounded-l-none",
                          segment.continuesRight && "rounded-r-none",
                          // 반투명(/50) 링은 흰 바탕에서 2:1 남짓이라 옅은 바 둘레에서 묻힌다 — 원색으로 그린다.
                          hasConflict && calendarConflictRing(entity.status),
                        )}
                        style={{
                          left: `calc(${((segment.colStart - 1) / 7) * 100}% + ${BAR_GUTTER}px)`,
                          width: `calc(${(segment.colSpan / 7) * 100}% - ${BAR_GUTTER * 2}px)`,
                          top: `${BARS_PADDING + lane * (BAR_HEIGHT + BAR_GAP)}px`,
                          height: `${BAR_HEIGHT}px`,
                        }}
                        // 상태는 채움색으로만 그려진다(범례가 색↔상태를 잇는다). 색을 못 가르는
                        // 사용자·화면낭독기에는 상태명이 없으면 8개 상태가 전부 같은 바다 —
                        // 마우스 제목과 sr-only 로 텍스트 캐리어를 함께 준다(WCAG 1.4.1).
                        // 칸이 좁아 보이는 약어는 두지 않는다(라벨 truncate 를 더 깎는다). 라벨이 이미 「딜 · 셀러」로
                        // 가운뎃점을 쓰므로 상태는 괄호로 떼어 셋이 한 줄로 섞이지 않게 한다.
                        title={`${entity.label} (${campaignStatusLabels[entity.status]})`}
                      >
                        <span className="sr-only">
                          {campaignStatusLabels[entity.status]}
                          {hasConflict ? ", 일정 겹침" : ""}:{" "}
                        </span>
                        {entity.kind === "group" && (
                          <span
                            // 칩 바탕은 글자색의 10% — 15% 면 옅은 초록 바(정산완료)에서 글자 대비가 4.5 아래로 떨어진다.
                            className="inline-flex h-3.5 shrink-0 items-center gap-0.5 rounded-sm bg-current/10 px-0.5 text-[9px] font-semibold leading-none"
                          >
                            <Boxes className="size-2.5" aria-hidden="true" />
                            {entity.memberCount}
                          </span>
                        )}
                        <span className="min-w-0 flex-1 truncate">{entity.label}</span>
                        {/* 판매중인 바가 이 주에서 끝나면 끝에 「마감」을 단다 — 옅은 바는 끝선이 눈에 덜 띈다. */}
                        {entity.status === "ACTIVE" && !segment.continuesRight ? (
                          <span className="shrink-0 font-semibold">마감</span>
                        ) : null}
                      </button>
                    );

                    const trigger = hasConflict ? (
                      <Tooltip>
                        <TooltipTrigger asChild>{bar}</TooltipTrigger>
                        <TooltipContent>
                          <p className="text-xs font-medium">일정 겹침:</p>
                          {conflictNames.map((name) => (
                            <p key={name} className="text-xs">
                              {name}
                            </p>
                          ))}
                        </TooltipContent>
                      </Tooltip>
                    ) : (
                      bar
                    );

                    return (
                      <Popover key={entity.key}>
                        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
                        <PopoverContent
                          align="start"
                          sideOffset={4}
                          className={cn("p-0", entity.kind === "group" ? "w-80" : "w-72")}
                        >
                          {entity.kind === "group" ? (
                            <GroupPopoverContent
                              entity={entity}
                              todayStr={todayStr}
                              onCampaignClick={onCampaignClick}
                            />
                          ) : (
                            <CampaignPopoverContent
                              member={entity.members[0]}
                              todayStr={todayStr}
                              onCampaignClick={onCampaignClick}
                            />
                          )}
                        </PopoverContent>
                      </Popover>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </TooltipProvider>
  );
}

function DateCell({
  day,
  cellIdx,
  todayStr,
  markers,
  financeMarkers,
  entityByKey,
  gapUrgency,
  onCampaignClick,
  onCreateDraft,
}: {
  day: MonthGridDay;
  cellIdx: number;
  todayStr: string;
  markers: MoneyMarkerEvent[] | undefined;
  financeMarkers?: IcloudFinanceEvent[] | undefined;
  /** 마커 → 엔티티 되찾기용. 조합 도트가 **바와 같은 상세**를 연다. */
  entityByKey: Map<string, CalendarEntity>;
  gapUrgency: "DANGER" | "URGENT" | undefined;
  onCampaignClick?: (campaignId: string) => void;
  onCreateDraft?: (ymd: string) => void;
}) {
  const holiday = getHoliday(day.ymd);
  const isWeekend = cellIdx === 0 || cellIdx === 6;
  const isToday = day.ymd === todayStr;
  const shown = markers?.slice(0, 3) ?? [];
  const remainingSlots = Math.max(0, 3 - shown.length);
  const shownFinance = financeMarkers?.slice(0, remainingSlots) ?? [];
  const overflow =
    (markers?.length ?? 0) -
    shown.length +
    ((financeMarkers?.length ?? 0) - shownFinance.length);

  return (
    <div
      className={cn(
        "group/cell relative border-r border-border/20 px-1.5 py-1.5 last:border-r-0 transition-colors",
        !day.inMonth && "bg-muted/20",
        day.inMonth && "hover:bg-muted/10",
        isWeekend && day.inMonth && !gapUrgency && "bg-slate-50/60",
        gapUrgency === "DANGER" && "bg-status-urgent/[0.07]",
        gapUrgency === "URGENT" && "bg-status-caution/[0.08]",
      )}
    >
      {gapUrgency && (
        <span className="sr-only">
          {gapUrgency === "DANGER"
            ? "매출 공백 위험, 즉시 확보 필요"
            : "매출 공백 주의, 이번 주 내 확보"}
        </span>
      )}
      <div className="flex min-h-[24px] items-center justify-between gap-1">
        <span
          className={cn(
            "inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium",
            isToday
              ? "bg-primary text-primary-foreground"
              : !day.inMonth
                ? "font-normal text-muted-foreground"
                : "text-slate-700",
          )}
        >
          {day.date.getDate()}
        </span>
        {holiday && day.inMonth && (
          <span
            className={cn(
              "truncate text-right text-[10px] font-medium leading-tight text-slate-500",
              // "+"와 우상단 슬롯을 교대 — hover 시 공휴일이 물러나고 "+"가 나온다.
              onCreateDraft && "transition-opacity group-hover/cell:opacity-0",
            )}
          >
            {holiday}
          </span>
        )}
      </div>

      {/* 예비 일정 추가 — 셀 hover 시 노출(포인터 지름길). 키보드 완전 경로는
          필터바의 상시 "예비 일정 추가" 버튼이 담당하므로 42개 셀을 탭 순서에
          끼워넣지 않는다(tabIndex=-1·aria-hidden). DANGER/URGENT 갭 셀은 idle에도
          40% 노출·셀 경고색 상속 — "공백 경고 → 그 자리에서 채우기" 연결. */}
      {onCreateDraft && day.inMonth && (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={(e) => {
            e.stopPropagation();
            onCreateDraft(day.ymd);
          }}
          className={cn(
            "absolute right-1 top-1 flex size-5 items-center justify-center rounded-full text-white shadow-soft-sm transition-opacity",
            gapUrgency === "DANGER"
              ? "bg-status-urgent opacity-40 hover:opacity-100 group-hover/cell:opacity-100"
              : gapUrgency === "URGENT"
                ? "bg-status-caution opacity-40 hover:opacity-100 group-hover/cell:opacity-100"
                : "bg-foreground/70 opacity-0 hover:opacity-100 group-hover/cell:opacity-100",
          )}
        >
          <Plus className="size-3" aria-hidden="true" />
        </button>
      )}

      {/* 자금 마커 서브로우 — 없어도 높이 유지(주 7칸 정렬).
          ⚠️ 넘침을 반드시 가둔다: 마커(14px)×3 + 간격 + "+N"은 약 58px인데 좁은
          폭에서 셀 내용 폭은 37px까지 줄어든다(375px 뷰포트). 차단이 없으면 옆
          날짜 칸으로 흘러나가 마커가 다른 날짜에 달린 것처럼 보인다(실측: 셀 밖
          15px). 공간이 부족하면 마커를 자르고 "+N"(더 있다는 신호)은 남긴다 —
          마커 래퍼만 min-w-0으로 줄고 "+N"은 shrink-0이다.
          계약: calendar-view.test.tsx "자금 마커 행은 넘침을 가둬…". */}
      <div className="mt-0.5 flex h-3.5 items-center gap-0.5 overflow-hidden">
        <div className="flex min-w-0 items-center gap-0.5 overflow-hidden">
          {shown.map((event, i) => {
            // 조합이면 바를 눌렀을 때와 **같은 상세**를 연다 — 대표 멤버 팝오버를 열면
            // 금액이 다시 1/N 로 보인다. 엔티티를 못 찾으면 대표 멤버로 폴백한다.
            const entity = entityByKey.get(event.entityKey);
            return (
              // 같은 캠페인의 두 지급이 같은 날 겹칠 수 있어 방향만으로는 키가 충돌한다.
              <Popover key={`${event.entityKey}-${event.slotKey}-${i}`}>
                <Tooltip>
                  <PopoverTrigger asChild>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        className="shrink-0"
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`${event.verb}(${event.counterpartLabel}) ${moneyStateLabel(event.state)} · ${event.dealLabel}`}
                      >
                        <MoneyMarkerIcon event={event} />
                      </button>
                    </TooltipTrigger>
                  </PopoverTrigger>
                  <TooltipContent>
                    <p className="text-xs">
                      {event.sellerName} · {event.dealLabel}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {event.verb}({event.counterpartLabel}) ·{" "}
                      {moneyStateLabel(event.state)}
                      {event.amount != null ? ` · ₩${formatCurrency(event.amount)}` : ""}
                      {/* 금액의 **모수**를 밝힌다 — 조합 도트는 합계라 멤버 한 건의
                          숫자와 다르다(그룹 팝오버 각주와 같은 규약, P2). */}
                      {event.amount != null && event.memberCount > 1
                        ? ` (${event.memberCount}건 합계)`
                        : ""}
                    </p>
                  </TooltipContent>
                </Tooltip>
                {/* 폭은 **콘텐츠가 정한다** — 바 트리거(위)와 같은 규칙이라 같은 조합
                    상세가 진입 경로에 따라 다른 폭으로 열리지 않는다. */}
                <PopoverContent
                  align="start"
                  sideOffset={4}
                  className={cn("p-0", entity?.kind === "group" ? "w-80" : "w-72")}
                >
                  {entity && entity.kind === "group" ? (
                    <GroupPopoverContent
                      entity={entity}
                      todayStr={todayStr}
                      onCampaignClick={onCampaignClick}
                    />
                  ) : (
                    <CampaignPopoverContent
                      member={event.member}
                      todayStr={todayStr}
                      onCampaignClick={onCampaignClick}
                    />
                  )}
                </PopoverContent>
              </Popover>
            );
          })}
          {shownFinance.map((ev) => (
            <Popover key={ev.id}>
              <Tooltip>
                <PopoverTrigger asChild>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="shrink-0"
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`회계 일정 · ${ev.title}`}
                    >
                      <Landmark className="size-3.5 text-status-caution" aria-hidden="true" />
                    </button>
                  </TooltipTrigger>
                </PopoverTrigger>
                <TooltipContent>
                  <p className="text-xs font-medium">{ev.title}</p>
                  <p className="text-xs text-muted-foreground">회계 일정 (iCloud 읽기 전용)</p>
                </TooltipContent>
              </Tooltip>
              <PopoverContent align="start" sideOffset={4} className="w-64 p-3">
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">{ev.title}</span>
                    <PopoverClose
                      aria-label="닫기"
                      className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </PopoverClose>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    회계 일정 · {ev.date} (iCloud 읽기 전용)
                  </p>
                  {ev.description ? (
                    <p className="whitespace-pre-line rounded-md bg-muted/50 p-2 text-xs text-foreground">
                      {ev.description}
                    </p>
                  ) : null}
                </div>
              </PopoverContent>
            </Popover>
          ))}
        </div>
        {overflow > 0 && (
          <span className="shrink-0 text-[9px] leading-none text-muted-foreground">
            +{overflow}
          </span>
        )}
      </div>
    </div>
  );
}
