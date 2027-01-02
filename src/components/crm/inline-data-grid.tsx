"use client";

import { CURRENT_ROW_CLASS } from "./docked-pane";
import { useMemo, useRef, useState, useEffect } from "react";
import { ArrowUpDownIcon, ArrowUpIcon, ArrowDownIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatDate, formatRate } from "@/lib/format";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";



export type GridColumn<T extends { id: string }> = {
  key: keyof T & string;
  label: string;
  width: number;
  type?: "text" | "number" | "select" | "currency" | "percent" | "date";
  align?: "left" | "center" | "right";

  options?: Array<{ value: string; label: string }>;
  render?: (row: T) => React.ReactNode;
  /** 머리글 덧붙임(선택) — 주지 않은 열은 종전과 똑같이 그려진다. */
  header?: {
    /** 정렬 버튼 설명 — 열 이름과 실제 정렬 기준이 다를 때 그 기준을 적는다. */
    sortTitle?: string;
    /** 열 하나가 값 둘을 합쳐 보일 때, 다른 값으로 정렬하는 두 번째 버튼. */
    secondSort?: { key: keyof T & string; label: string; title?: string };
    /** 머리글 아랫줄(눈금 등). */
    below?: React.ReactNode;
  };
};

type InlineDataGridProps<T extends { id: string }> = {
  rows: T[];
  columns: GridColumn<T>[];
  onPatch: (id: string, patch: Partial<T>) => Promise<T | null>;
  onDelete?: (row: T) => Promise<boolean>;
  onRowClick?: (row: T) => void;
  /** 옆 정보 칸에 열려 있는 행. */
  currentId?: string;
  globalFilter?: string;
  className?: string;
  disableInlineEdit?: boolean;
  /** Unique ID for persisting column widths to localStorage */
  persistId?: string;
  isLoading?: boolean;
  /**
   * 행 선택 열(맨 앞 체크박스). 기본 꺼짐 — 켜지 않은 소비처는 렌더가 종전과 같다.
   * 선택 상태는 소비처가 소유한다(제어형): 상한·필터 유지 같은 규칙은 `onSelectionChange` 를
   * 받은 쪽이 판정하고, 거절하면 `selectedIds` 를 바꾸지 않으면 된다.
   */
  selectable?: boolean;
  selectedIds?: readonly string[];
  onSelectionChange?: (ids: string[]) => void;
  /** 체크박스 접근 이름의 앞부분 — 「{이름} 비교에 담기」. 없으면 행 id 를 쓴다. */
  selectionName?: (row: T) => string;
};

/** 선택 열 폭 — totalWidth·colgroup 이 같은 값을 써야 열이 밀리지 않는다. */
const SELECT_COLUMN_WIDTH = 44;


/** 편집 버튼·행 열기 버튼이 같은 표기를 쓰도록 값 서식을 한 곳에 둔다. */
function formatGridValue<T extends { id: string }>(
  column: GridColumn<T>,
  rawValue: string | number | null | undefined
): string {
  if (rawValue == null || rawValue === "") return "-";
  if (column.type === "currency") return `${formatCurrency(Number(rawValue))}원`;
  if (column.type === "percent") return formatRate(Number(rawValue));
  if (column.type === "date") return formatDate(String(rawValue));
  return String(rawValue);
}

export function InlineDataGrid<T extends { id: string }>({
  rows,
  columns,
  onPatch,
  onDelete,
  onRowClick,
  currentId,
  globalFilter = "",
  className,
  disableInlineEdit = false,
  persistId,
  isLoading = false,
  selectable = false,
  selectedIds,
  onSelectionChange,
  selectionName,
}: InlineDataGridProps<T>) {
  const [editing, setEditing] = useState<{ id: string; key: string } | null>(null);

  // 선택 열은 onDelete 열과 대칭으로 5곳(폭 합·colgroup·thead·스켈레톤·빈 행 colSpan)에 함께 들어간다.
  // 한 곳만 빠지면 열이 한 칸씩 밀린다.
  const totalWidth = useMemo(() => {
    let sum = columns.reduce((acc, col) => acc + col.width, 0);
    if (selectable) sum += SELECT_COLUMN_WIDTH;
    if (onDelete) sum += 80;
    return sum;
  }, [columns, onDelete, selectable]);

  const selectedSet = useMemo(() => new Set(selectedIds ?? []), [selectedIds]);

  function toggleSelected(rowId: string, checked: boolean) {
    const current = selectedIds ?? [];
    const next = checked
      ? current.includes(rowId)
        ? [...current]
        : [...current, rowId]
      : current.filter((id) => id !== rowId);
    onSelectionChange?.(next);
  }

  const [draft, setDraft] = useState("");

  const [sort, setSort] = useState<{
    key: keyof T & string;
    direction: "asc" | "desc";
  } | null>(null);

  const sortKeysRef = useRef(
    new Set<string>(columns.flatMap(({ key, header }) => (header?.secondSort ? [key, header.secondSort.key] : [key]))),
  );
  // Load persisted sort after mount to avoid hydration mismatch
  useEffect(() => {
    if (persistId) {
      const saved = localStorage.getItem(`${persistId}-sort`);
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          // 없어진 칸의 정렬이 남아 있으면 표시도 없이 순서만 바뀐다 — 지금 있는 칸일 때만 잇는다.
          if (sortKeysRef.current.has(parsed?.key)) setSort(parsed);
        } catch (e) {
          console.error("Failed to parse saved sort state:", e);
        }
      }
    }
  }, [persistId]);

  const visibleRows = useMemo(() => {
    const normalized = globalFilter.trim().toLowerCase();
    const filtered = normalized
      ? rows.filter((row) =>
          columns.some((column) =>
            String(row[column.key] ?? "").toLowerCase().includes(normalized),
          ),
        )
      : rows;

    if (!sort) return filtered;

    return [...filtered].sort((a, b) => {
      // 1. isMonitored 속성이 있는 경우 상단 고정 처리
      const hasMonitored = "isMonitored" in a && "isMonitored" in b;
      if (hasMonitored) {
        const aMonitored = (a as Record<string, any>).isMonitored ? 1 : 0;
        const bMonitored = (b as Record<string, any>).isMonitored ? 1 : 0;
        if (aMonitored !== bMonitored) {
          return bMonitored - aMonitored; // true가 위로 가도록
        }
      }

      const first = a[sort.key];
      const second = b[sort.key];
      if (first == null && second == null) return 0;
      if (first == null) return 1;
      if (second == null) return -1;
      const comparison =
        typeof first === "number" && typeof second === "number"
          ? first - second
          : String(first).localeCompare(String(second), "ko");
      return sort.direction === "asc" ? comparison : -comparison;
    });
  }, [columns, globalFilter, rows, sort]);

  async function save(row: T, key: keyof T & string, value: string) {
    setEditing(null);
    const column = columns.find((item) => item.key === key);
    const parsedValue = column?.type === "number" ? Number(value) : value;
    await onPatch(row.id, { [key]: parsedValue } as Partial<T>);
  }

  function toggleSort(key: keyof T & string) {
    setSort((current) => {
      let next: typeof current = null;
      if (current?.key !== key) {
        next = { key, direction: "asc" };
      } else if (current.direction === "asc") {
        next = { key, direction: "desc" };
      } else {
        next = null;
      }

      if (persistId) {
        if (next) {
          localStorage.setItem(`${persistId}-sort`, JSON.stringify(next));
        } else {
          localStorage.removeItem(`${persistId}-sort`);
        }
      }
      return next;
    });
  }

  function renderSortButton(column: GridColumn<T>, key: keyof T & string, label: string, title?: string) {
    const isSorted = sort?.key === key;
    return (
      <Button
        variant="ghost"
        size="xs"
        title={title}
        className={cn(
          "h-8 rounded-md px-2 text-[11px] font-semibold hover:bg-muted hover:text-foreground transition-colors",
          // 아랫줄이 있으면 머리글 높이(44px)를 지키려고 버튼만 24px 로 낮춘다.
          column.header?.below && "h-6",
          isSorted
            ? "text-primary font-bold bg-primary/5"
            : "text-muted-foreground",
          column.align === "right" && "ml-auto -mr-1",
          column.align === "center" && "mx-auto",
          (!column.align || column.align === "left") && "-ml-1"
        )}
        onClick={() => toggleSort(key)}
      >
        {label}
        {isSorted ? (
          sort.direction === "asc" ? (
            <ArrowUpIcon className="ml-1 size-3 text-primary" />
          ) : (
            <ArrowDownIcon className="ml-1 size-3 text-primary" />
          )
        ) : (
          <ArrowUpDownIcon className="ml-1 size-3 opacity-0 group-hover:opacity-100 transition-opacity" />
        )}
      </Button>
    );
  }

  return (
    <div className={cn("rounded-2xl border border-border bg-card shadow-soft-sm overflow-hidden", className)}>
      <div className="overflow-x-auto">
        <table style={{ minWidth: totalWidth }} className="w-full table-fixed text-[13px]">
          <colgroup>
            {selectable ? <col style={{ width: SELECT_COLUMN_WIDTH }} /> : null}
            {columns.map((column) => (
              <col
                key={`col-${column.key}`}
                style={{ width: column.width, minWidth: 60 }}
              />
            ))}
            {onDelete ? <col style={{ width: 80 }} /> : null}
          </colgroup>
          <thead>
            <tr className="border-b border-border bg-muted/60">
              {/* 전체 선택은 두지 않는다 — 비교는 상한(8명)이 있는 고르기라 「전부」가 의미 없다. */}
              {selectable ? (
                <th className="w-11">
                  <span className="sr-only">비교 선택</span>
                </th>
              ) : null}
              {columns.map((column) => {
                const { secondSort } = column.header ?? {};
                return (
                  <th
                    key={column.key}
                    className={cn(
                      "group relative h-11 px-3 text-[11px] font-semibold text-muted-foreground",
                      column.align === "right" && "text-right",
                      column.align === "center" && "text-center",
                      (!column.align || column.align === "left") && "text-left"
                    )}
                    style={{ width: column.width, minWidth: 60 }}
                  >
                    {secondSort ? (
                      <div className="flex items-center justify-between">
                        {renderSortButton(column, column.key, column.label, column.header?.sortTitle)}
                        {renderSortButton(column, secondSort.key, secondSort.label, secondSort.title)}
                      </div>
                    ) : (
                      renderSortButton(column, column.key, column.label, column.header?.sortTitle)
                    )}
                    {column.header?.below}
                  </th>
                );
              })}

              {onDelete ? <th className="w-20" /> : null}
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              Array.from({ length: 5 }).map((_, rowIndex) => (
                <tr key={`loading-row-${rowIndex}`} className="border-b border-border bg-card">
                  {selectable ? <td key={`loading-cell-select-${rowIndex}`} className="h-11 px-3" /> : null}
                  {columns.map((column) => (
                    <td key={`loading-cell-${rowIndex}-${column.key}`} className="h-11 px-3">
                      <div className="flex items-center">
                        <Skeleton className="h-4 w-3/4" />
                      </div>
                    </td>
                  ))}
                  {onDelete ? <td key={`loading-cell-delete-${rowIndex}`} className="h-11 px-3" /> : null}
                </tr>
              ))
            ) : visibleRows.length === 0 ? (
              <tr>
                <td colSpan={columns.length + (selectable ? 1 : 0) + (onDelete ? 1 : 0)} className="h-64">
                  <Empty className="border-0">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <span className="text-xs font-medium">0</span>
                      </EmptyMedia>
                      <EmptyTitle>데이터 없음</EmptyTitle>
                      <EmptyDescription>
                        검색 조건을 변경하거나 새 데이터를 추가해보세요.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                </td>
              </tr>
            ) : (
              visibleRows.map((row) => {
              const isSelected = selectable && selectedSet.has(row.id);
              return (
              <tr
                key={row.id}
                aria-current={currentId === row.id || undefined}
                className={cn(
                  "border-b border-border transition-colors duration-150 hover:bg-primary-tint hover:shadow-soft-sm",
                  currentId === row.id ? CURRENT_ROW_CLASS : isSelected ? "bg-primary/[0.08]" : "bg-card",
                  onRowClick && "cursor-pointer"
                )}
                onClick={() => onRowClick?.(row)}
              >
                {selectable ? (
                  // 체크박스가 행의 첫 포커스다(G2 계약 selectable 케이스). 라벨이 칸 전체를 클릭 영역으로
                  // 넓히고, stopPropagation 이 tr onClick(행 열기)과의 겹침을 막는다 — 라벨 클릭은 input 에
                  // 합성 클릭을 한 번 더 보내므로 두 번 모두 여기서 멈춘다.
                  <td className="h-11 p-0 text-center">
                    <label
                      className="flex h-11 w-full cursor-pointer items-center justify-center"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={(event) => toggleSelected(row.id, event.target.checked)}
                        className="size-4 cursor-pointer rounded border-slate-500 text-primary focus:ring-focus-ring"
                        aria-label={`${selectionName ? selectionName(row) : row.id} 비교에 담기`}
                      />
                    </label>
                  </td>
                ) : null}

                {columns.map((column, columnIndex) => {
                  const isEditing =
                    editing?.id === row.id && editing.key === column.key;
                  const rawValue = row[column.key] as string | number | null | undefined;
                  // 행 클릭(onRowClick)은 포인터 편의이고, 키보드 도달은 첫 칸의 실제 button 이
                  // 진다(interfaces 점검 묶음 G2, 선례 inflow-report-client 날짜 셀). 그래서 첫 칸은
                  // 인라인 편집 대신 「행 열기」 버튼이 된다 — 한 칸에 두 동작을 겹치면 어느 쪽이
                  // 눌릴지 알 수 없다. stopPropagation 은 tr onClick 과의 이중 호출 방지.
                  if (onRowClick && columnIndex === 0 && column.type !== "select") {
                    return (
                      <td
                        key={column.key}
                        className={cn(
                          "h-11 overflow-hidden px-3",
                          column.align === "right" && "text-right",
                          column.align === "center" && "text-center",
                          (!column.align || column.align === "left") && "text-left"
                        )}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRowClick(row);
                          }}
                          className={cn(
                            "flex w-full min-w-0 items-center overflow-hidden text-ellipsis whitespace-nowrap rounded-md px-2 py-1.5 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                            column.align === "right" && "justify-end",
                            column.align === "center" && "justify-center"
                          )}
                        >
                          {column.render ? (
                            column.render(row)
                          ) : (
                            <span className="truncate">{formatGridValue(column, rawValue)}</span>
                          )}
                        </button>
                      </td>
                    );
                  }
                  if (column.render && !isEditing) {
                    return (
                      <td
                        key={column.key}
                        className={cn(
                          "h-11 overflow-hidden px-3",
                          column.align === "right" && "text-right",
                          column.align === "center" && "text-center",
                          (!column.align || column.align === "left") && "text-left"
                        )}
                      >
                        <div
                          className={cn(
                            "overflow-hidden text-ellipsis whitespace-nowrap",
                            column.align === "right" && "flex justify-end",
                            column.align === "center" && "flex justify-center"
                          )}
                        >
                          {column.render(row)}
                        </div>
                      </td>
                    );
                  }
                  if (column.type === "select") {
                    return (
                      <td
                        key={column.key}
                        className={cn(
                          "h-11 overflow-hidden px-3",
                          column.align === "right" && "text-right",
                          column.align === "center" && "text-center",
                          (!column.align || column.align === "left") && "text-left"
                        )}
                      >
                        <Select
                          value={String(rawValue ?? "")}
                          onValueChange={(value) => save(row, column.key, value)}
                        >
                          <SelectTrigger className="h-8 w-full rounded-md border-transparent bg-transparent bg-none px-2 text-xs shadow-none hover:bg-slate-100 focus:ring-0">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              {column.options?.map((option) => (
                                <SelectItem key={option.value} value={option.value}>
                                  {option.label}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </td>
                    );
                  }
                  return (
                    <td
                      key={column.key}
                      className={cn(
                        "h-11 overflow-hidden px-3",
                        column.align === "right" && "text-right",
                        column.align === "center" && "text-center",
                        (!column.align || column.align === "left") && "text-left"
                      )}
                    >
                      {isEditing ? (
                        <Input
                          autoFocus
                          inputMode={
                            column.type === "number" ||
                            column.type === "currency" ||
                            column.type === "percent"
                              ? "numeric"
                              : "text"
                          }
                          value={draft}
                          className="h-8 rounded-md border-slate-200 bg-white px-2 text-xs shadow-none"
                          onChange={(event) => setDraft(event.target.value)}
                          onBlur={() => save(row, column.key, draft)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") event.currentTarget.blur();
                            if (event.key === "Escape") setEditing(null);
                          }}
                        />
                      ) : (
                        <button
                          className={cn(
                            "block w-full truncate rounded-md px-2 py-1.5 text-foreground",
                            column.align === "right" && "text-right",
                            column.align === "center" && "text-center",
                            (!column.align || column.align === "left") && "text-left",
                            !disableInlineEdit && "hover:bg-slate-100",
                            (column.type === "number" || column.type === "currency" || column.type === "percent") && "tabular-nums"
                          )}
                          onClick={(e) => {
                            if (disableInlineEdit) return;
                            e.stopPropagation(); // Don't trigger row click when starting edit
                            setDraft(String(rawValue ?? ""));
                            setEditing({ id: row.id, key: column.key });
                          }}
                        >
                          {formatGridValue(column, rawValue)}
                        </button>
                      )}
                    </td>
                  );
                })}
                {onDelete ? (
                  <td className="h-11 px-3 text-right">
                    <button
                      className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-slate-100 hover:text-foreground"
                      onClick={async (e) => {
                        e.stopPropagation(); // Don't trigger row click when deleting
                        await onDelete(row);
                      }}
                    >
                      삭제
                    </button>

                  </td>
                ) : null}
              </tr>
              );
            })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
