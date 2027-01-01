"use client";

import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import type { ViewMode } from "@/hooks/use-stage-filter";
import type { ExecutionQuickFilter } from "@/lib/execution-quick-filters";
import { SELECTED_FLAT, SELECTED_TOGGLE, UNSELECTED_TOGGLE } from "@/lib/selection-tone";
import { cn } from "@/lib/utils";
import { SegmentToggle, type SegmentChangeSource } from "./segment-toggle";

const VIEW_OPTIONS = [
  { value: "kanban", label: "칸반" },
  { value: "table", label: "테이블" },
  { value: "timeline", label: "타임라인" },
] as const satisfies readonly { value: ViewMode; label: string }[];

const QUICK_FILTER_OPTIONS: readonly { value: ExecutionQuickFilter; label: string }[] = [
  { value: "ALL", label: "전체 처리" },
  { value: "TODAY", label: "오늘 처리" },
  { value: "DELAYED", label: "지연" },
  { value: "MISSING_SALES", label: "총거래액미입력" },
];

/**
 * 판매 관리 도구줄 — 칸반·테이블·타임라인이 **같은 줄 하나**를 쓴다(오너 승인 시안 2026-12-27).
 *
 * 보기 전환이 왼쪽 끝에 고정돼 보기를 바꿔도 버튼이 제자리다(종전엔 칸반↔테이블에서 147px 밀렸다).
 * 빠른 필터도 모든 보기에 남는다. 「정산 및 종료」 전환은 칸반의 열을 바꾸는 조작이라 칸반에만 있다 —
 * 테이블은 정산 묶음을 늘 함께 보여준다.
 */
export function PipelineToolbar({
  view,
  onViewChange,
  quickFilter,
  onQuickFilterChange,
  counts,
  showSettled,
  onShowSettledChange,
  end,
}: {
  view: ViewMode;
  onViewChange: (view: ViewMode, source: SegmentChangeSource) => void;
  quickFilter: ExecutionQuickFilter;
  onQuickFilterChange: (filter: ExecutionQuickFilter) => void;
  counts: Record<ExecutionQuickFilter, number>;
  showSettled: boolean;
  onShowSettledChange: (show: boolean) => void;
  /** 오른쪽 끝 조작(검색·조합 캠페인·캠페인 등록). */
  end: ReactNode;
}) {
  return (
    <div
      data-slot="pipeline-toolbar"
      className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-3"
    >
      <SegmentToggle options={VIEW_OPTIONS} value={view} onValueChange={onViewChange} ariaLabel="보기 전환" slide />
      <div role="group" aria-label="빠른 필터" className="flex flex-wrap items-center gap-2">
        {QUICK_FILTER_OPTIONS.map((filter) => {
          const selected = quickFilter === filter.value;
          return (
            <Button
              key={filter.value}
              variant="outline"
              size="sm"
              aria-pressed={selected}
              className={cn("h-9 px-4 rounded-lg text-xs", selected ? cn(SELECTED_TOGGLE, SELECTED_FLAT, "hover:text-primary") : cn(UNSELECTED_TOGGLE, "text-slate-700"))}
              onClick={() => onQuickFilterChange(filter.value)}
            >
              {filter.label} <span className="tabular-nums">{counts[filter.value]}</span>
            </Button>
          );
        })}
      </div>
      {view === "kanban" ? (
        <Button
          variant={showSettled ? "secondary" : "outline"}
          size="sm"
          className="h-9 px-4 rounded-lg text-xs"
          onClick={() => onShowSettledChange(!showSettled)}
        >
          {showSettled ? "진행 중인 캠페인 보기" : "정산 및 종료 캠페인 보기"}
        </Button>
      ) : null}
      {end}
    </div>
  );
}
