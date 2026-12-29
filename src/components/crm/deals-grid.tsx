"use client";

import type { DealStatus } from "@/lib/crm-types";
import type { BaseMarginPolicy } from "@/lib/validations/deal";

import { Fragment, useRef, type KeyboardEvent } from "react";
import Link from "next/link";
import { PackageOpen, PlusIcon, SearchX } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DataEmpty } from "@/components/ui/empty";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { campaignStatusLabels } from "@/lib/crm-types";
import {
  layoutDealSchedule,
  scheduleWeeks,
  type DealScheduleItem,
  type DealScheduleRow,
  type ScheduleWeek,
} from "@/lib/deal-schedule";
import { cn } from "@/lib/utils";
import { EntityTypeBadge } from "./entity-type-badge";

// --- Types ---

export type DealRow = {
  id: string;
  dealName: string;
  brandName?: string | null;
  partnerName: string;
  partnerId: string;
  costPrice: number;
  sellingPrice: number;
  listPrice?: number | null;
  floorPrice?: number | null;
  discountRate?: number | null;
  totalCommissionRate?: number | null;
  brokerageCommissionRate?: number | null;
  sourcingMemo?: string | null;
  candidateSellers?: string | null;
  sellerCount: number;
  status: DealStatus;
  campaignCount: number;
  taskCount: number;
  createdAt: string;
  baseMarginPolicy?: BaseMarginPolicy;
  /** 리뷰 소스 부재(오너 데이터 경로 ②) — 캠페인 상품 링크 입력으로 해소되는 데이터 갭 신호. */
  needsReviewSourceLink?: boolean;
};

export type DealsGridProps = {
  initialDeals: DealRow[];
  onSelect?: (deal: DealRow) => void;
  /**
   * 검색어·상태 필터가 걸려 있다 — 0건일 때 「등록된 딜 없음」 대신 「조건에 맞는
   * 딜이 없습니다」를 보이고 필터를 푸는 길을 준다. 두 경우를 같은 문구로 그리면 검색이
   * 빗나간 것을 딜이 사라진 것으로 읽는다(interfaces 점검 #9).
   */
  isFiltered?: boolean;
  /** 걸려 있는 검색어 — 빈 상태가 무엇으로 찾았는지 말하게 한다. */
  filterQuery?: string;
  onClearFilters?: () => void;
  /** 8주 일정. 아직 못 읽었으면 막대도 「+」도 그리지 않는다 — 빈 주로 잘못 읽히지 않게. */
  schedule?: DealScheduleState;
  onRetrySchedule?: () => void;
  /** 빈 주의 「+」. */
  onCreateCampaign?: (deal: DealRow, week: ScheduleWeek) => void;
};

export type DealScheduleState =
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; items: DealScheduleItem[] };

// 이름은 남는 폭을, 날짜 칸은 최소 560px(한 주 70px)를 갖는다 — 1280 에서 가로 스크롤이 없다.
const ROW_GRID = "grid grid-cols-[minmax(200px,1fr)_84px_72px_minmax(560px,2.4fr)]";
const LANE_HEIGHT = 28;
const ROW_PADDING = 8;

// --- Component ---

export function DealsGrid({
  initialDeals,
  onSelect,
  isFiltered = false,
  filterQuery = "",
  onClearFilters,
  schedule = { state: "loading" },
  onRetrySchedule,
  onCreateCampaign,
}: DealsGridProps) {
  if (initialDeals.length === 0 && isFiltered) {
    return (
      <div className="min-h-0 flex-1 overflow-hidden">
        <div className="flex h-64 items-center justify-center p-4">
          <DataEmpty
            icon={SearchX}
            title={
              filterQuery.trim()
                ? `'${filterQuery.trim()}'에 맞는 판매 조건 없음`
                : "해당하는 판매 조건 없음"
            }
            description="검색어나 상태 필터를 바꿔 보세요."
          >
            {onClearFilters ? (
              <Button variant="outline" size="sm" className="mt-2" onClick={onClearFilters}>
                필터 초기화
              </Button>
            ) : null}
          </DataEmpty>
        </div>
      </div>
    );
  }

  if (initialDeals.length === 0) {
    return (
      <div className="min-h-0 flex-1 overflow-hidden">
        <div className="flex h-64 items-center justify-center p-4">
          <DataEmpty
            icon={PackageOpen}
            title="등록된 판매 조건 없음"
            description="판매 조건을 추가하여 상품을 관리하세요."
          />
        </div>
      </div>
    );
  }

  const weeks = scheduleWeeks(new Date());
  const itemsByDeal = new Map<string, DealScheduleItem[]>();
  if (schedule.state === "ready") {
    for (const item of schedule.items) {
      itemsByDeal.set(item.dealId, [...(itemsByDeal.get(item.dealId) ?? []), item]);
    }
  }

  return (
    <TooltipProvider delayDuration={200}>
      <div className="flex min-h-0 flex-1 flex-col">
        <div role="table" aria-label="판매 조건별 8주 일정" className="min-h-0 flex-1 overflow-auto">
          <div role="rowgroup" className="sticky top-0 z-20 bg-card">
            <div role="row" className={cn(ROW_GRID, "h-9 items-center border-b border-border bg-muted/60 text-[11px] font-medium text-slate-500")}>
              <span role="columnheader" className="pl-5">판매 조건</span>
              <span role="columnheader" className="text-right">판매가</span>
              <span role="columnheader" className="pr-4 text-right">총수수료</span>
              <span role="columnheader" aria-label="8주 일정" className="grid h-full grid-cols-8 items-center">
                {weeks.map((week, i) => (
                  <span
                    key={week.start}
                    className={cn("flex h-full items-center border-l border-border pl-2 tabular-nums", i === 0 && "font-semibold text-primary")}
                  >
                    {week.label}
                  </span>
                ))}
              </span>
            </div>
          </div>
          <div role="rowgroup">
            {initialDeals.map((deal) => (
              <DealScheduleLine
                key={deal.id}
                deal={deal}
                weeks={weeks}
                schedule={schedule.state === "ready" ? layoutDealSchedule(itemsByDeal.get(deal.id) ?? [], weeks) : null}
                isLoading={schedule.state === "loading"}
                onSelect={onSelect}
                onCreateCampaign={onCreateCampaign}
              />
            ))}
          </div>
        </div>
        <div className="flex h-9 shrink-0 items-center gap-4 border-t border-border px-5 text-[11px] text-slate-500">
          {schedule.state === "error" ? (
            <span role="alert" className="flex items-center gap-2 text-status-urgent-text">
              일정을 불러오지 못했습니다
              {onRetrySchedule ? (
                <Button variant="link" size="sm" className="h-auto p-0 text-[11px]" onClick={onRetrySchedule}>다시 시도</Button>
              ) : null}
            </span>
          ) : (
            <Fragment>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-5 rounded-sm bg-primary" aria-hidden="true" />
                {campaignStatusLabels.ACTIVE}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-5 rounded-sm border border-dashed border-slate-400" aria-hidden="true" />
                예정
              </span>
            </Fragment>
          )}
        </div>
      </div>
    </TooltipProvider>
  );
}

const ymdLabel = (ymd: string) => ymd.slice(5).replace("-", ".");

function DealScheduleLine({
  deal,
  weeks,
  schedule,
  isLoading,
  onSelect,
  onCreateCampaign,
}: {
  deal: DealRow;
  weeks: ScheduleWeek[];
  schedule: DealScheduleRow | null;
  isLoading: boolean;
  onSelect?: (deal: DealRow) => void;
  onCreateCampaign?: (deal: DealRow, week: ScheduleWeek) => void;
}) {
  const cellsRef = useRef<HTMLDivElement>(null);
  const firstEmpty = schedule?.empty.indexOf(true) ?? -1;
  const lanes = schedule?.lanes ?? 1;
  const isSettled = deal.status === "CONFIRMED" || deal.status === "ARCHIVED";

  // 줄마다 빈 주가 여덟 개까지라 Tab 은 줄당 한 번만 서고, 줄 안은 좌우 화살표로 옮긴다.
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const cells = [...(cellsRef.current?.querySelectorAll<HTMLButtonElement>("button[data-week]") ?? [])];
    const at = cells.indexOf(document.activeElement as HTMLButtonElement);
    if (at === -1) return;
    event.preventDefault();
    cells[at + (event.key === "ArrowRight" ? 1 : -1)]?.focus();
  };

  return (
    <div
      role="row"
      className={cn(ROW_GRID, "cursor-pointer items-stretch border-b border-border text-xs text-slate-700 transition-colors hover:bg-muted/40")}
      style={{ minHeight: lanes * LANE_HEIGHT + ROW_PADDING * 2 }}
      onClick={() => onSelect?.(deal)}
    >
      <div role="cell" className="flex min-w-0 items-center gap-2 pl-5 pr-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="min-w-0 truncate rounded-sm text-left text-[13px] font-semibold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              onClick={(event) => {
                event.stopPropagation();
                onSelect?.(deal);
              }}
            >
              {deal.dealName}
              {deal.needsReviewSourceLink && (
                <span className="sr-only"> · 리뷰 소스 없음 · 캠페인 상품 링크 입력 필요</span>
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" align="start">
            <span className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
              <span>이름</span><span>{deal.dealName}</span>
              <span>거래처</span><span>{deal.partnerName}</span>
              {deal.brandName && deal.brandName !== deal.partnerName ? (
                <><span>브랜드</span><span>{deal.brandName}</span></>
              ) : null}
              <span>캠페인</span><span>{deal.campaignCount}건</span>
              <span>영업 테스크</span><span>{deal.taskCount}건</span>
              {deal.needsReviewSourceLink ? (
                <><span>리뷰</span><span>소스 없음 · 캠페인 상품 링크 입력 필요</span></>
              ) : null}
            </span>
          </TooltipContent>
        </Tooltip>
        {/* 확정된 조건이 대부분이라 그때는 비우고, 아직 팔 수 없는 조건만 상태를 보인다. */}
        {!isSettled && (
          <span className="shrink-0">
            <EntityTypeBadge type="deal" value={deal.status} />
          </span>
        )}
      </div>
      <div role="cell" className="flex items-center justify-end tabular-nums">
        {deal.sellingPrice > 0 ? deal.sellingPrice.toLocaleString() : "—"}
      </div>
      <div role="cell" className="flex items-center justify-end pr-4 tabular-nums">
        {deal.totalCommissionRate != null ? `${Number(deal.totalCommissionRate.toFixed(1))}%` : "—"}
      </div>
      <div role="cell" className="relative cursor-default" onClick={(event) => event.stopPropagation()} onKeyDown={moveFocus} ref={cellsRef}>
        <div className="absolute inset-0 grid grid-cols-8">
          {weeks.map((week, i) => (
            <div key={week.start} className="border-l border-border">
              {schedule?.empty[i] && onCreateCampaign ? (
                <button
                  type="button"
                  data-week={week.start}
                  tabIndex={i === firstEmpty ? 0 : -1}
                  aria-label={`${deal.dealName} ${ymdLabel(week.start)}~${ymdLabel(week.end)} 캠페인 만들기`}
                  onClick={() => onCreateCampaign(deal, week)}
                  className="flex size-full items-center justify-center text-primary opacity-0 transition-opacity hover:bg-primary/5 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
                >
                  <PlusIcon className="size-4" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          ))}
        </div>
        {isLoading && <span className="absolute left-2 top-1/2 h-4 w-1/4 -translate-y-1/2 animate-pulse rounded bg-muted motion-reduce:animate-none" aria-hidden="true" />}
        {schedule?.bars.map(({ item, lane, leftPct, widthPct }) => {
          const round = item.roundNumber != null ? ` ${item.roundNumber}차` : "";
          return (
            <Tooltip key={item.campaignId}>
              <TooltipTrigger asChild>
                <Link
                  href={`/pipeline?campaignId=${item.campaignId}`}
                  className={cn(
                    "absolute flex items-center overflow-hidden rounded-md px-1.5 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                    item.status === "ACTIVE"
                      ? "bg-primary text-primary-foreground"
                      : "border border-dashed border-slate-400 bg-card text-slate-700",
                  )}
                  style={{
                    left: `calc(${leftPct}% + 2px)`,
                    width: `calc(${widthPct}% - 3px)`,
                    height: LANE_HEIGHT - 4,
                    top: `calc(50% + ${(lane - lanes / 2) * LANE_HEIGHT + 2}px)`,
                  }}
                >
                  <span className="truncate" aria-hidden="true">{item.sellerName}</span>
                  <span className="sr-only">
                    {item.sellerName}{round} {ymdLabel(item.start)}~{ymdLabel(item.end)} {campaignStatusLabels[item.status]}
                  </span>
                </Link>
              </TooltipTrigger>
              <TooltipContent side="top">
                {item.sellerName}{round} · {ymdLabel(item.start)}~{ymdLabel(item.end)} · {campaignStatusLabels[item.status]}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}
