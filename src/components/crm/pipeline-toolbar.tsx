"use client";

import type { ReactNode } from "react";

import type { ViewMode } from "@/hooks/use-stage-filter";
import type { ExecutionQuickFilter } from "@/lib/execution-quick-filters";
import { SegmentToggle, TabCount, textTabClass, type SegmentChangeSource } from "./segment-toggle";

const VIEW_OPTIONS = [
  { value: "kanban", label: "칸반" },
  { value: "table", label: "테이블" },
  { value: "timeline", label: "타임라인" },
] as const satisfies readonly { value: ViewMode; label: string }[];

const QUICK_FILTER_OPTIONS: readonly { value: ExecutionQuickFilter; label: string }[] = [
  { value: "ALL", label: "전체" },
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
      {/* 거르기는 글자 탭, 실행은 오른쪽 버튼(오너 승인 2027-01-02). 건수가 없는 거르기는 숨기되 지금 고른 것은 남긴다. */}
      <div role="group" aria-label="빠른 필터" className="ml-2 flex flex-wrap items-center gap-x-5">
        {QUICK_FILTER_OPTIONS.filter(
          (filter) => filter.value === "ALL" || filter.value === quickFilter || counts[filter.value] > 0,
        ).map((filter) => (
          <button
            key={filter.value}
            type="button"
            aria-pressed={quickFilter === filter.value}
            className={textTabClass(quickFilter === filter.value)}
            onClick={() => onQuickFilterChange(filter.value)}
          >
            {filter.label} <TabCount count={counts[filter.value]} urgent={filter.value === "DELAYED"} />
          </button>
        ))}
        {/* 칸반의 열을 바꾸는 조작이라 빠른 필터와 함께 걸린다 — 세로선으로 갈라 둔다. */}
        {view === "kanban" ? (
          <>
            <span aria-hidden="true" className="h-4 w-px bg-border" />
            <button
              type="button"
              aria-pressed={showSettled}
              aria-label="정산·종료 캠페인 보기"
              className={textTabClass(showSettled)}
              onClick={() => onShowSettledChange(!showSettled)}
            >
              정산·종료
            </button>
          </>
        ) : null}
      </div>
      {end}
    </div>
  );
}
