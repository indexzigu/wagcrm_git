"use client";

import { AlertTriangle, CalendarClock } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { ScheduleGapBriefing } from "@/lib/schedule-gap-briefing";

/**
 * 매출 공백(확정 캠페인이 하루도 없는 구간) 표시 — 달력 도구줄 안의 작은 버튼 하나.
 * 오늘부터 이어지는 신호라 월 이동과 무관하고, 누르면 가장 임박한 공백이 있는 달로 간다.
 * 공백이 없으면 아무것도 그리지 않는다(정상은 조용히). 자세한 내용은 설명창이 말한다.
 */
export function ScheduleGapSummaryStrip({
  briefing,
  onJumpToMonth,
}: {
  briefing: ScheduleGapBriefing;
  onJumpToMonth: (month: string) => void;
}) {
  const { gaps, summary } = briefing;
  if (summary.gapCount === 0) return null;

  const worst = gaps[0];
  const isRisky = summary.riskyGapCount > 0;
  const [, month, day] = worst.startDate.slice(0, 10).split("-").map(Number);
  const startLabel = worst.daysFromNow <= 0 ? "오늘부터 매출 공백" : `${month}/${day}부터 매출 공백`;
  const Icon = isRisky ? AlertTriangle : CalendarClock;

  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={() => onJumpToMonth(worst.startDate.slice(0, 7))}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
              isRisky
                ? "bg-status-urgent-bg text-status-urgent-text hover:bg-status-urgent-bg/70"
                : "bg-status-caution-bg text-status-caution-text hover:bg-status-caution-bg/70",
            )}
          >
            <Icon className="size-3.5 shrink-0" aria-hidden="true" />
            {startLabel}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          <p>
            가장 임박 {worst.label} ({worst.daysFromNow <= 0 ? "오늘" : `${worst.daysFromNow}일 후`})
          </p>
          <p>
            매출 공백 {summary.gapCount}건{isRisky ? `, 긴급 ${summary.riskyGapCount}건` : ""}
          </p>
          {worst.actionLabel ? <p>{worst.actionLabel}</p> : null}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
