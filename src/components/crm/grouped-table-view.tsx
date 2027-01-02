"use client";

import { CURRENT_ROW_CLASS } from "./docked-pane";
import * as React from "react";
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon, ChevronDown, ChevronRight } from "lucide-react";

import { badgeSizeClassName } from "@/components/ui/badge";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { getCampaignAction } from "@/lib/campaign-actions";
import { getTimelineWindow } from "@/lib/campaign-timeline";
import { campaignStatusLabels, type CampaignRow, type CampaignStatus } from "@/lib/crm-types";
import { formatCurrency, formatRate } from "@/lib/format";
import type { StageFilter } from "@/lib/pipeline-filters";
import { Photo } from "@/components/mobile/mobile-campaign-parts";
import { cn } from "@/lib/utils";
import { sortCampaignsByStatus, ZONE_SUB_STATUS_ORDER } from "@/lib/zone-config";
import { CampaignSignalTags } from "./campaign-signal-tags";
import {
  TimelineAxis,
  TimelineGroupTrack,
  TimelineLegend,
  TimelinePreview,
  TimelineTrack,
} from "./campaign-timeline";

/**
 * 판매 관리의 테이블·타임라인 보기(오너 승인 시안 2026-12-27).
 *
 * 두 보기는 **같은 표 하나**다 — 왼쪽 칸(셀러·판매 조건·차수), 상태 묶음, 줄 순서, 접힘이 공통이고 오른쪽 칸만
 * 갈아 끼운다. 그래서 보기를 바꿔도 보던 셀러가 그 자리에 남는다. 두 컴포넌트로 나누면 줄이 통째로 다시 그려져
 * 이 성질이 깨진다.
 *
 * 묶음 순서와 기본 줄 순서는 칸반과 같다(`ZONE_SUB_STATUS_ORDER` · `sortCampaignsByStatus`). 상태가 묶음 제목이
 * 되면서 「상태」 칸은 없어지고 그 자리에 「다음 할 일」이 들어간다.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type SortField =
  | "sellerName"
  | "dealName"
  | "nextAction"
  | "startDate"
  | "endDate"
  | "actualSales"
  | "netMarginRate"
  | "depositReceivedAt"
  | "payoutCompletedAt"
  | "accountingCompletedAt";

type SortState = { field: SortField; direction: "asc" | "desc" } | null;

export type GroupedRowsMode = "table" | "timeline";

export interface GroupedTableViewProps {
  campaigns: CampaignRow[];
  stageFilter: StageFilter;
  mode?: GroupedRowsMode;
  /** 새로 그려지는 오른쪽 칸에 붙일 전환 효과 클래스(보기를 바꾼 직후에만). */
  enterClassName?: string;
  /** 검색·필터로 줄어든 목록이면 0건 묶음을 숨긴다 — 결과가 빈 제목 사이에 묻히지 않게. */
  hideEmptyGroups?: boolean;
  onRowOpen: (campaign: CampaignRow) => void;
  /** 옆 정보 칸에 열려 있는 캠페인. */
  selectedId?: string;
  onRowDelete: (campaign: CampaignRow) => void;
  onRowDuplicate: (campaign: CampaignRow) => void;
  onStatusChange: (campaignId: string, status: CampaignStatus) => void;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const { SALES, DEAL_EXECUTION, SETTLEMENT, DROPPED } = ZONE_SUB_STATUS_ORDER;

/** 위 표(진행 상태)와 아래 표(정산 이후)가 보여줄 상태. 아래 표는 입금·지급·마감 칸이 더 있다. */
const STATUSES_BY_FILTER: Record<StageFilter, { running: CampaignStatus[]; settled: CampaignStatus[] }> = {
  ALL: { running: [...SALES, ...DEAL_EXECUTION], settled: [...SETTLEMENT, ...DROPPED] },
  SALES: { running: SALES, settled: [] },
  PROGRESS: { running: DEAL_EXECUTION, settled: SETTLEMENT },
  SETTLEMENT: { running: [], settled: SETTLEMENT },
};

function dateText(value: string | null | undefined): string {
  if (!value) return "—";
  return value.slice(5).replace("-", ".");
}

/** 정렬용 값. 기간 미정(T-313)은 날짜 없음과 같다(자리표시 날짜로 줄 세우지 않는다). */
function sortValue(campaign: CampaignRow, field: SortField, now: Date): string | number {
  switch (field) {
    case "nextAction":
      return getCampaignAction(campaign, now).dueDate ?? "";
    case "startDate":
    case "endDate":
      return campaign.periodUnset ? "" : campaign[field] || "";
    case "actualSales":
    case "netMarginRate":
      return campaign[field] ?? 0;
    default:
      return campaign[field] || "";
  }
}

const BLANK_LAST: ReadonlySet<SortField> = new Set<SortField>(["nextAction", "startDate", "endDate"]);

function sortGroup(campaigns: CampaignRow[], status: CampaignStatus, sort: SortState, now: Date): CampaignRow[] {
  const base = sortCampaignsByStatus(campaigns, status);
  if (!sort) return base;
  const sign = sort.direction === "asc" ? 1 : -1;
  return base.sort((a, b) => {
    const x = sortValue(a, sort.field, now);
    const y = sortValue(b, sort.field, now);
    // 기간 미정·할 일 날짜 없음은 방향과 무관하게 맨 아래에 둔다. 입금일·지급일·회계마감은 빈 값이 곧 「아직 안 됨」이라
    // 오름차순에서 맨 위에 오도록 그대로 비교한다.
    if (BLANK_LAST.has(sort.field) && (x === "") !== (y === "")) return x === "" ? 1 : -1;
    return sign * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "ko"));
  });
}

// ---------------------------------------------------------------------------
// Column definitions
// ---------------------------------------------------------------------------

type Column = {
  field: SortField;
  label: string;
  /** 비우면 남는 너비를 쓴다. */
  width?: number;
  numeric?: boolean;
  render: (campaign: CampaignRow, now: Date) => React.ReactNode;
};

const DATE_WIDTH = 72;
const muted = (text: string) => <span className="tabular-nums text-muted-foreground">{text}</span>;

const NEXT_ACTION: Column = {
  field: "nextAction",
  label: "다음 할 일",
  render: (campaign, now) => <CampaignSignalTags campaign={campaign} now={now} />,
};
const PERIOD: Column[] = [
  {
    field: "startDate",
    label: "시작일",
    width: DATE_WIDTH,
    render: (campaign) => muted(campaign.periodUnset ? "미정" : dateText(campaign.startDate)),
  },
  {
    field: "endDate",
    label: "종료일",
    width: DATE_WIDTH,
    render: (campaign) => muted(campaign.periodUnset ? "미정" : dateText(campaign.endDate)),
  },
];
const MONEY: Column[] = [
  {
    field: "actualSales",
    label: "총거래액",
    width: 112,
    numeric: true,
    render: (campaign) => (
      <span className={cn("tabular-nums", campaign.actualSales ? "text-foreground" : "text-muted-foreground")}>
        {formatCurrency(campaign.actualSales ?? 0)}
      </span>
    ),
  },
  {
    field: "netMarginRate",
    label: "순수수료율",
    width: 92,
    numeric: true,
    render: (campaign) => <span className="tabular-nums text-foreground">{formatRate(campaign.netMarginRate)}</span>,
  },
];
const settledDate = (
  field: "depositReceivedAt" | "payoutCompletedAt" | "accountingCompletedAt",
  label: string,
): Column => ({ field, label, width: DATE_WIDTH, render: (campaign) => muted(dateText(campaign[field])) });

const RUNNING_COLUMNS: Column[] = [NEXT_ACTION, ...PERIOD, ...MONEY];
/** 정산 칸 셋은 「다음 할 일」 옆에 둔다 — 시작일부터 금액까지가 위 표와 같은 자리에 온다. */
const SETTLED_COLUMNS: Column[] = [
  NEXT_ACTION,
  settledDate("depositReceivedAt", "입금일"),
  settledDate("payoutCompletedAt", "지급일"),
  settledDate("accountingCompletedAt", "회계마감"),
  ...PERIOD,
  ...MONEY,
];

/** 옆에 정보 칸이 열려 있을 때 — 날짜와 요율은 그 칸이 보여 주므로, 총거래액이 가려지지 않게 둘만 남긴다. */
const DOCKED_COLUMNS: Column[] = [NEXT_ACTION, MONEY[0]];

/** 왼쪽 칸 너비 — 미리보기 창의 시작 위치도 이 값을 쓴다. */
const LEFT_WIDTH = 372;
const SELLER_CLASS = "w-24 shrink-0";
/** 「다음 할 일」만 남는 너비를 받는다 — 좁은 창에서 태그가 잘리지 않게 200px 은 지키고 나머지는 옆으로 민다. */
const tableMinWidth = (columns: Column[]) =>
  LEFT_WIDTH + columns.reduce((sum, column) => sum + (column.width ?? 200), 0);
/** 타임라인 머리에 있는 정렬. 나머지(금액·날짜)는 표시할 자리가 없어 타임라인에 적용하지 않는다. */
const TIMELINE_SORTS: readonly SortField[] = ["sellerName", "dealName"];

// ---------------------------------------------------------------------------
// Row
// ---------------------------------------------------------------------------

function CampaignLine({
  campaign,
  mode,
  onRowOpen,
  selectedId,
  now,
  children,
}: {
  campaign: CampaignRow;
  mode: GroupedRowsMode;
  onRowOpen: (campaign: CampaignRow) => void;
  /** 옆 정보 칸에 열려 있는 캠페인. */
  selectedId?: string;
  now: Date;
  /** 오른쪽 칸(`td`). */
  children: React.ReactNode;
}) {
  const [previewOpen, setPreviewOpen] = React.useState(false);
  // 줄은 보기를 바꿔도 남으므로, 테이블에서 올려 둔 마우스 상태가 타임라인으로 넘어가 창이 저절로 열리지 않게 비운다.
  // (`open` 이 이미 false 면 radix 가 닫힘을 다시 알리지 않는다.)
  if (mode !== "timeline" && previewOpen) setPreviewOpen(false);
  // 줄을 누르면 radix 의 열림 예약(250ms)이 남아 상세 위로 미리보기가 뜰 수 있다 — 다시 올리거나 포커스가 올 때까지 막는다.
  const suppressPreview = React.useRef(false);
  const open = () => {
    suppressPreview.current = true;
    setPreviewOpen(false);
    onRowOpen(campaign);
  };

  // 보기를 바꿔도 이 줄이 새로 만들어지지 않게 미리보기 껍데기는 두 보기 모두에 두고, 테이블에서는 열지 않는다
  // (테이블은 금액이 이미 줄에 있다).
  return (
    <HoverCard
      open={mode === "timeline" && previewOpen}
      onOpenChange={(next) => setPreviewOpen(next && mode === "timeline" && !suppressPreview.current)}
      openDelay={250}
      closeDelay={60}
    >
      <HoverCardTrigger
        asChild
        onPointerEnter={() => {
          suppressPreview.current = false;
        }}
        // 마우스로 연 상세를 닫으며 포커스가 돌아올 때는 열지 않는다 — 키보드로 옮겨 왔을 때만 연다.
        onFocus={(event) => {
          suppressPreview.current = false;
          if (!(event.target as HTMLElement).matches(":focus-visible")) event.preventDefault();
        }}
      >
        <tr
          // 표가 border-separate 라 tr 의 테두리는 그려지지 않는다 — 줄 선은 칸이 진다.
          aria-current={selectedId === campaign.id || undefined}
          className={cn(
            "group/row h-10 cursor-pointer [&>*]:border-b [&>*]:border-slate-100",
            selectedId === campaign.id ? CURRENT_ROW_CLASS : "bg-card hover:bg-slate-50",
          )}
          onClick={open}
        >
          <th scope="row" className="p-0 text-left font-normal">
            <div className="flex min-w-0 items-center gap-2 pl-4 pr-3">
              {/* 행 클릭은 포인터 편의이고, 키보드 도달은 셀러명의 실제 button 이 진다(interfaces 점검 묶음 G2).
                  stopPropagation — 행 onClick 과 이중 호출 방지. */}
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  open();
                }}
                title={campaign.sellerName ?? undefined}
                className={cn(
                  SELLER_CLASS,
                  "truncate rounded-sm text-left text-[13px] font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                )}
              >
                {campaign.sellerName}
              </button>
              {/* 상품 사진은 판매 조건 칸에 붙는다 — 셀러명 앞에 두면 셀러 얼굴로 읽히고 머리글과 어긋난다. */}
              <Photo src={campaign.productImageUrl} name={campaign.dealName} className="size-7 rounded-lg text-xs" />
              <span className="min-w-0 truncate text-xs text-slate-600" title={campaign.dealName ?? undefined}>
                {campaign.dealName}
              </span>
              {campaign.roundNumber ? (
                <span
                  className={cn(
                    "inline-flex shrink-0 items-center bg-slate-100 text-slate-600",
                    badgeSizeClassName.compact,
                  )}
                >
                  {campaign.roundNumber}차
                </span>
              ) : null}
            </div>
          </th>
          {children}
        </tr>
      </HoverCardTrigger>
      {/* 창이 아랫줄을 덮으므로 포인터를 받지 않는다 — 아래로 훑을 때 막히지 않게. */}
      <HoverCardContent
        align="start"
        alignOffset={LEFT_WIDTH + 16}
        sideOffset={4}
        className="pointer-events-none px-3.5 py-3"
      >
        <TimelinePreview campaign={campaign} now={now} />
      </HoverCardContent>
    </HoverCard>
  );
}

// ---------------------------------------------------------------------------
// GroupedTableView Component
// ---------------------------------------------------------------------------

export function GroupedTableView({
  campaigns,
  stageFilter,
  mode = "table",
  enterClassName,
  hideEmptyGroups = false,
  onRowOpen,
  selectedId,
}: GroupedTableViewProps) {
  const [collapsed, setCollapsed] = React.useState<ReadonlySet<CampaignStatus>>(new Set());
  // 정렬은 묶음 안에서만 적용된다. 같은 칸을 세 번 누르면 칸반과 같은 기본 순서로 돌아온다.
  const [sort, setSort] = React.useState<SortState>(null);

  const now = new Date();
  const timeline = getTimelineWindow(now);
  const byStatus = (status: CampaignStatus) => campaigns.filter((campaign) => campaign.status === status);
  const { running, settled } = STATUSES_BY_FILTER[stageFilter];
  const visible = (statuses: CampaignStatus[]) =>
    hideEmptyGroups ? statuses.filter((status) => byStatus(status).length > 0) : statuses;
  const visibleRunning = visible(running);
  const visibleSettled = visible(settled);
  const runningColumns = selectedId ? DOCKED_COLUMNS : RUNNING_COLUMNS;
  const settledColumns = selectedId ? DOCKED_COLUMNS : SETTLED_COLUMNS;
  const minWidth = tableMinWidth(visibleSettled.length > 0 ? settledColumns : runningColumns);

  const toggle = (status: CampaignStatus) =>
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (!next.delete(status)) next.add(status);
      return next;
    });

  const cycleSort = (field: SortField) =>
    setSort((previous) => {
      if (previous?.field !== field) return { field, direction: "asc" };
      return previous.direction === "asc" ? { field, direction: "desc" } : null;
    });

  const ariaSort = (...fields: SortField[]): React.AriaAttributes["aria-sort"] =>
    sort && fields.includes(sort.field) ? (sort.direction === "asc" ? "ascending" : "descending") : undefined;

  const sortButton = (field: SortField, label: string, className?: string) => {
    const active = sort?.field === field;
    const Icon = !active ? ArrowUpDownIcon : sort.direction === "asc" ? ArrowUpIcon : ArrowDownIcon;
    return (
      <button
        type="button"
        onClick={() => cycleSort(field)}
        className={cn(
          "inline-flex h-7 items-center gap-1 rounded-md text-[11px] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
          active ? "font-bold text-foreground" : "font-medium text-muted-foreground",
          className,
        )}
      >
        {label}
        <Icon className="size-3 shrink-0" aria-hidden="true" />
      </button>
    );
  };

  const renderTable = (statuses: CampaignStatus[], columns: Column[], tableMode: GroupedRowsMode, label: string) => {
    const isTimeline = tableMode === "timeline";
    const span = isTimeline ? 1 : columns.length;
    const tableSort = isTimeline && sort && !TIMELINE_SORTS.includes(sort.field) ? null : sort;
    return (
      <table
        aria-label={label}
        className="w-full table-fixed border-separate border-spacing-0 text-xs"
        style={{ minWidth: isTimeline ? 960 : minWidth }}
      >
        <colgroup>
          <col style={{ width: LEFT_WIDTH }} />
          {isTimeline ? <col /> : columns.map((column) => <col key={column.field} style={{ width: column.width }} />)}
        </colgroup>
        <thead>
          <tr className="h-9">
            <th
              scope="col"
              aria-sort={ariaSort("sellerName", "dealName")}
              className="sticky top-0 z-10 border-b border-border bg-card p-0 text-left"
            >
              <div className="flex items-center gap-2 pl-4">
                <span className={SELLER_CLASS}>{sortButton("sellerName", "셀러")}</span>
                {sortButton("dealName", "판매 조건")}
              </div>
            </th>
            {isTimeline ? (
              <th key="axis" scope="col" className="sticky top-0 z-10 h-9 border-b border-border bg-card p-0">
                <div className={cn("h-full", enterClassName)}>
                  <TimelineAxis window={timeline} />
                </div>
              </th>
            ) : (
              columns.map((column) => (
                <th
                  key={column.field}
                  scope="col"
                  aria-sort={ariaSort(column.field)}
                  className={cn(
                    "sticky top-0 z-10 border-b border-border bg-card p-0 last:pr-4",
                    column.numeric ? "text-right" : "text-left",
                  )}
                >
                  <div className={enterClassName}>{sortButton(column.field, column.label)}</div>
                </th>
              ))
            )}
          </tr>
        </thead>
        {statuses.map((status) => {
          const rows = sortGroup(byStatus(status), status, tableSort, now);
          const expanded = !collapsed.has(status);
          const title = campaignStatusLabels[status];
          const Chevron = expanded ? ChevronDown : ChevronRight;
          return (
            <tbody key={status}>
              <tr className="h-9">
                <th scope="rowgroup" className="border-b border-border bg-slate-50 p-0 text-left">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-label={`${title} ${rows.length}건 ${expanded ? "접기" : "펼치기"}`}
                    onClick={() => toggle(status)}
                    className="ml-2 inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-semibold text-foreground hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <Chevron className="size-3.5 text-slate-500" aria-hidden="true" />
                    {title}
                    <span className="font-medium tabular-nums text-slate-600">{rows.length}</span>
                  </button>
                </th>
                <td key={tableMode} colSpan={span} className="h-9 border-b border-border bg-slate-50 p-0">
                  {isTimeline ? <TimelineGroupTrack window={timeline} /> : null}
                </td>
              </tr>
              {expanded
                ? rows.map((campaign) => (
                    <CampaignLine
                      key={campaign.id}
                      campaign={campaign}
                      mode={tableMode}
                      onRowOpen={onRowOpen}
                      selectedId={selectedId}
                      now={now}
                    >
                      {isTimeline ? (
                        <td key="track" className="h-9 p-0">
                          <div className={cn("h-full", enterClassName)}>
                            <TimelineTrack campaign={campaign} window={timeline} now={now} />
                          </div>
                        </td>
                      ) : (
                        columns.map((column) => (
                          <td
                            key={column.field}
                            className={cn("overflow-hidden p-0 last:pr-4", column.numeric && "text-right")}
                          >
                            <div className={enterClassName}>{column.render(campaign, now)}</div>
                          </td>
                        ))
                      )}
                    </CampaignLine>
                  ))
                : null}
            </tbody>
          );
        })}
      </table>
    );
  };

  if (mode === "timeline") {
    return (
      <>
        {/* 걸러진 결과가 모두 정산 뒤 캠페인이면 묶음을 그대로 두고 아래 안내가 테이블을 가리킨다. */}
        {renderTable(visibleRunning.length > 0 ? visibleRunning : running, RUNNING_COLUMNS, "timeline", "캠페인 타임라인")}
        <TimelineLegend settledCount={settled.reduce((sum, status) => sum + byStatus(status).length, 0)} />
      </>
    );
  }
  return (
    <>
      {visibleRunning.length > 0 ? renderTable(visibleRunning, runningColumns, "table", "진행 캠페인") : null}
      {visibleRunning.length > 0 && visibleSettled.length > 0 ? <div className="h-4" /> : null}
      {visibleSettled.length > 0 ? renderTable(visibleSettled, settledColumns, "table", "정산 캠페인") : null}
    </>
  );
}
