"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDownIcon } from "lucide-react";

import { CashFlowGraph } from "./cash-flow-graph";
import { DayText, FOCUS_RING, FilterChips, TOP_AREA_HEIGHT, WonInput, dayLabel, kindText, partialText, shortDay, weekday, won } from "./cash-flow-parts";
import { InlineDateField } from "./inline-date-field";
import { Button } from "@/components/ui/button";
import { DataEmpty } from "@/components/ui/empty";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { CashFlowPageData } from "@/lib/cash-flow-data";
import {
  buildAmountPatch,
  buildWeeks,
  isMarkable,
  type CashFlowAccount,
  type CashFlowFilter,
  type CashFlowPlan,
  type CashFlowRow,
} from "@/lib/cash-flow-plan";
import { buildFinancialExpectation } from "@/lib/campaign-financial-guard";
import { patchCampaign, patchCampaignSettlementStatus } from "@/lib/campaign-patch";
import { MONEY_ROW_AMOUNT_NEUTRAL, MONEY_ROW_SETTLED_MUTED } from "@/lib/money-direction";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

const GRID = "grid grid-cols-[148px_minmax(0,1fr)_repeat(4,128px)_96px] items-center gap-2.5";
/** 잔액 칸이 없는 표 — operator 에게는 잔액 자리 자체를 두지 않는다. */
const GRID_NO_BALANCE = "grid grid-cols-[148px_minmax(0,1fr)_repeat(3,128px)_96px] items-center gap-2.5";
const CELL_BUTTON = cn("rounded px-1 py-1 hover:bg-muted", FOCUS_RING);
const SETTLEMENT_LINK = (row: CashFlowRow) => `/settlement?campaign=${encodeURIComponent(row.campaignId ?? "")}`;

const FILTERS = [
  ["all", "전체"],
  ["out", "지급"],
  ["in", "입금"],
  ["unknown", "미정"],
] as const satisfies readonly (readonly [CashFlowFilter, string])[];

export function CashFlowSchedule({
  data,
  filter,
  onFilter,
  query,
  folded,
  onFold,
  day,
  onDay,
  onShowOthers,
}: {
  data: CashFlowPageData;
  filter: CashFlowFilter;
  onFilter: (next: CashFlowFilter) => void;
  query: string;
  folded: ReadonlySet<string>;
  onFold: (week: string) => void;
  day: string | null;
  onDay: (next: string | null) => void;
  /** 그 달의 캠페인 외 거래를 보러 간다 */
  onShowOthers: (month: string) => void;
}) {
  const { plan, today, isOperator } = data;
  const grid = isOperator ? GRID_NO_BALANCE : GRID;
  const weeks = buildWeeks(plan, today, filter, query);
  // 찾는 중에는 접힌 주에 있는 줄도 보여야 한다.
  const isOpen = (key: string) => query.trim() !== "" || !folded.has(key);

  useEffect(() => {
    if (day) document.querySelector(`[data-cash-day="${day}"]`)?.scrollIntoView({ block: "center" });
  }, [day]);

  return (
    <>
      {!isOperator && (
        <div className={TOP_AREA_HEIGHT}>
          {plan.balance != null && <CashFlowGraph plan={plan} today={today} selected={day} onSelect={onDay} />}
        </div>
      )}
      <div className="mt-5 first:mt-0">
        <FilterChips label="일정 보기" items={FILTERS} value={filter} onChange={onFilter} />
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-[920px] text-[13px]">
          <div className={cn(grid, "mt-2 h-8 border-b border-border text-xs text-muted-foreground")}>
            <span className="pl-2">날짜</span>
            <span>거래처</span>
            <span>구분</span>
            <span className="text-right">지급</span>
            <span className="text-right">입금</span>
            {!isOperator && <span className="text-right">잔액</span>}
            <span />
          </div>
          {weeks.length === 0 && (
            <DataEmpty title={query.trim() ? "찾는 거래처가 없습니다" : filter === "unknown" ? "채울 날짜나 금액이 없습니다" : "오갈 돈이 없습니다"} />
          )}
          {weeks.map((week) => {
            const open = isOpen(week.key);
            return (
              <section key={week.key} aria-label={week.label}>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => onFold(week.key)}
                  className={cn(
                    grid,
                    "h-8 w-full border-b border-card bg-muted text-left tabular-nums text-slate-700 hover:bg-slate-200",
                    FOCUS_RING,
                  )}
                >
                  <strong className="pl-2">{week.label}</strong>
                  <span>{week.range ? `${shortDay(week.range.from)} ~ ${shortDay(week.range.to)}` : `${week.rows.length}건`}</span>
                  <span className="font-semibold text-status-caution-text">{week.unknown > 0 && `금액 미정 ${week.unknown}`}</span>
                  <span className="text-right font-semibold">{week.out > 0 && won(week.out)}</span>
                  <span className="text-right font-semibold">{week.in > 0 && won(week.in)}</span>
                  {!isOperator && (
                    <span className={cn("text-right font-bold", week.balance != null && week.balance < 0 ? "text-status-urgent-text" : "text-foreground")}>
                      {week.range && (week.balance == null ? "—" : won(week.balance))}
                    </span>
                  )}
                  <ChevronDownIcon aria-hidden className={cn("mx-auto size-4 text-muted-foreground", open && "rotate-180")} />
                </button>
                {open &&
                  week.rows.map((row, i) => (
                    <ScheduleRow
                      key={row.key}
                      row={row}
                      plan={plan}
                      today={today}
                      isOperator={isOperator}
                      selected={day != null && row.placed === day}
                      first={row.placed != null && week.rows.findIndex((other) => other.placed === row.placed) === i}
                      onShowOthers={onShowOthers}
                    />
                  ))}
              </section>
            );
          })}
        </div>
      </div>
    </>
  );
}

function Hint({ text, children }: { text: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  );
}

function ScheduleRow({
  row,
  plan,
  today,
  isOperator,
  selected,
  first,
  onShowOthers,
}: {
  row: CashFlowRow;
  plan: CashFlowPlan;
  today: string;
  isOperator: boolean;
  selected: boolean;
  /** 그 날의 첫 줄 — 그래프에서 날을 고르면 여기로 온다 */
  first: boolean;
  onShowOthers: (month: string) => void;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<"date" | "amount" | null>(null);
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = saving || refreshing;
  const name = `${row.counterparty} ${kindText(row)}`;
  const balance = row.placed ? plan.balances[row.placed] : null;
  const due = row.overdue || row.date === today;

  async function run(request: Promise<{ ok: true } | { ok: false; error: string }>) {
    setSaving(true);
    const result = await request;
    setSaving(false);
    if (!result.ok) toast.error(result.error);
    startRefresh(() => router.refresh());
  }
  const save = (patch: Record<string, unknown>) =>
    run(
      patchCampaign(
        row.campaignId!,
        { ...patch, expectedFinancials: buildFinancialExpectation(row.baseline, patch) },
        { fallbackError: "저장하지 못했습니다. 다시 시도해주세요." },
      ),
    );
  const mark = (done: boolean) =>
    run(
      patchCampaignSettlementStatus(
        row.campaignId!,
        { [row.flagField!]: done },
        { fallbackError: "처리하지 못했습니다. 다시 시도해주세요." },
      ),
    );

  const amount = (direction: "in" | "out") => {
    if (row.direction !== direction) return <span />;
    if (editing === "amount") {
      return (
        <WonInput
          value={row.partial?.total ?? row.amount}
          label={row.partial ? `${name} 전체 금액` : `${name} 금액`}
          onSave={(next) => save(buildAmountPatch(row.amountField!, next))}
          onClose={() => setEditing(null)}
          className="h-7 w-full"
        />
      );
    }
    const text = row.amount == null ? "금액 미정" : won(row.amount);
    const tone = cn("block w-full text-right font-semibold", row.amount == null && "text-status-caution-text");
    if (row.amountField) {
      const button = (
        <button type="button" disabled={busy} onClick={() => setEditing("amount")} aria-label={`${name} ${text} 고치기`} className={cn(CELL_BUTTON, tone, "-mr-1 w-[calc(100%+4px)]")}>
          {text}
        </button>
      );
      if (row.partial) return <Hint text="누르면 전체 금액을 고칠 수 있어요">{button}</Hint>;
      return row.amount != null && !row.confirmed ? <Hint text="자동으로 계산한 금액이에요. 누르면 고칠 수 있어요">{button}</Hint> : button;
    }
    if (row.amount == null && row.campaignId) {
      return (
        <Hint text={row.needsSales ? "매출을 먼저 적어야 해요. 누르면 정산 관리로 가요" : "누르면 정산 관리에서 적을 수 있어요"}>
          <Link href={SETTLEMENT_LINK(row)} className={cn(CELL_BUTTON, tone, "-mr-1 w-[calc(100%+4px)]")}>
            {text}
          </Link>
        </Hint>
      );
    }
    return <span className={tone}>{text}</span>;
  };

  return (
    <div
      data-cash-day={first ? row.placed : undefined}
      className={cn(
        isOperator ? GRID_NO_BALANCE : GRID,
        "min-h-10 border-b border-border tabular-nums",
        row.done ? MONEY_ROW_SETTLED_MUTED : MONEY_ROW_AMOUNT_NEUTRAL,
        selected ? "bg-primary/10" : balance != null && balance < 0 && !row.done ? "bg-status-urgent-bg" : "hover:bg-muted/50",
        busy && "opacity-60",
      )}
    >
      <span className="flex items-center gap-2 pl-2">
        {editing === "date" ? (
          <span
            ref={(node) => node?.querySelector("input")?.focus()}
            onBlur={() => setEditing(null)}
            className="contents"
          >
            <InlineDateField
              value={row.date ?? ""}
              onCommit={(next) => save({ [row.dateField!]: next || null })}
              aria-label={`${name} 날짜`}
              className={cn("h-7 w-32 rounded-lg border border-border bg-background px-1.5 text-xs text-foreground", FOCUS_RING)}
            />
          </span>
        ) : (
          <DateCell row={row} name={name} disabled={busy} onEdit={() => setEditing("date")} />
        )}
        {due && !row.overdue && !row.done && editing !== "date" && <span className="text-xs font-bold text-primary">오늘</span>}
      </span>
      <span className="min-w-0 truncate">
        <Counterparty row={row} />
      </span>
      <span className="text-xs">
        {row.partial ? (
          <Hint text={partialText(row.partial, row.direction)}>
            <span tabIndex={0} className={cn("cursor-help rounded-sm underline decoration-dotted underline-offset-4", FOCUS_RING)}>
              {kindText(row)}
            </span>
          </Hint>
        ) : (
          row.kindLabel
        )}
      </span>
      {amount("out")}
      {amount("in")}
      {!isOperator && (
        <span className={cn("text-right font-semibold", balance != null && balance < 0 && "text-status-urgent-text")}>
          {row.placed
            ? balance == null
              ? "—"
              : won(balance)
            : row.overdue && (
                <Hint text="입금을 확인하기 전이라 잔액에 넣지 않았어요">
                  <span tabIndex={0} className={cn("cursor-help rounded-sm text-muted-foreground underline decoration-dotted underline-offset-4", FOCUS_RING)}>
                    제외
                  </span>
                </Hint>
              )}
        </span>
      )}
      <span className="flex items-center justify-center text-xs">
        {row.others ? (
          <Button type="button" variant="ghost" onClick={() => onShowOthers(row.date!.slice(0, 7))} className="h-7 w-[76px] px-0 text-xs font-medium">
            내역 보기
          </Button>
        ) : row.undoable ? (
          <Button type="button" variant="ghost" disabled={busy} onClick={() => mark(false)} aria-label={`${name} 되돌리기`} className="h-7 w-[76px] px-0 text-xs font-medium">
            되돌리기
          </Button>
        ) : row.done ? (
          row.direction === "in" ? "입금완료" : "지급완료"
        ) : (
          isMarkable(row, today) && (
            <MarkButton row={row} name={name} disabled={busy} onClick={() => mark(true)} />
          )
        )}
      </span>
    </div>
  );
}

function MarkButton({ row, name, disabled, onClick }: { row: CashFlowRow; name: string; disabled: boolean; onClick: () => void }) {
  const text = row.direction === "in" ? "입금 처리" : "지급 처리";
  const button = (
    <Button type="button" variant="outline" disabled={disabled} onClick={onClick} aria-label={`${name} 처리`} className="h-7 w-[76px] px-0 text-xs font-medium">
      {text}
    </Button>
  );
  return row.seenInBank ? (
    <Hint text={`${dayLabel(row.seenInBank)} 통장에 같은 금액이 ${row.direction === "in" ? "들어온" : "나간"} 기록이 있어요`}>{button}</Hint>
  ) : (
    button
  );
}

function DateCell({ row, name, disabled, onEdit }: { row: CashFlowRow; name: string; disabled: boolean; onEdit: () => void }) {
  const content = row.date ? (
    <DayText date={row.date} className={cn(row.overdue && "text-status-urgent-text")} />
  ) : (
    <span className="font-semibold text-status-caution-text">날짜 미정</span>
  );
  if (!row.dateField) return content;
  const button = (
    <button
      type="button"
      disabled={disabled}
      onClick={onEdit}
      aria-label={`${name} 날짜 ${row.date ? `${shortDay(row.date)} ${weekday(row.date)}` : "미정"} 고치기`}
      className={cn(CELL_BUTTON, "-ml-1 text-left")}
    >
      {content}
    </button>
  );
  return row.overdue ? <Hint text="예정일이 지났는데 아직 처리하지 않았어요">{button}</Hint> : button;
}

/** 거래처 이름. 올리면 캠페인과 보낼 계좌가 나온다. */
function Counterparty({ row }: { row: CashFlowRow }) {
  if (!row.title) return <span className="font-semibold">{row.counterparty}</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {row.campaignId ? (
          <Link href={SETTLEMENT_LINK(row)} className={cn("rounded-sm font-semibold hover:underline", FOCUS_RING)}>
            {row.counterparty}
          </Link>
        ) : (
          <span tabIndex={0} className={cn("rounded-sm font-semibold", FOCUS_RING)}>
            {row.counterparty}
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent className="max-w-sm flex-col items-start gap-1">
        <span>{row.title}</span>
        {row.accounts.map((account) => (
          <AccountLine key={account.text} account={account} />
        ))}
        {row.campaignId && row.direction === "out" && row.accounts.length === 0 && <span>계좌 미등록</span>}
      </TooltipContent>
    </Tooltip>
  );
}

function AccountLine({ account }: { account: CashFlowAccount }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="flex items-center gap-2">
      <strong className="tabular-nums">{account.text}</strong>
      <span>{account.holder}</span>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(account.text);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            toast.error("복사하지 못했습니다.");
          }
        }}
        className="rounded bg-background/15 px-1.5 py-0.5 hover:bg-background/25"
      >
        {copied ? "복사됨" : "복사"}
      </button>
    </span>
  );
}
