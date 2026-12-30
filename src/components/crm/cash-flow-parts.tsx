"use client";

import { useState } from "react";

import type { LedgerItem } from "@/lib/cash-flow-data";
import { addDays, parseWon, type CashFlowRow } from "@/lib/cash-flow-plan";
import { formatCurrency } from "@/lib/format";
import { FIRST_LEDGER_MONTH } from "@/lib/ledger-year";
import { SELECTED_TOGGLE, UNSELECTED_TOGGLE } from "@/lib/selection-tone";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

export const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring";

/** 두 탭의 표가 같은 높이에서 시작하게 하는 표 위 영역(그래프·분류별 막대)의 높이. */
export const TOP_AREA_HEIGHT = "h-[168px]";

/** 음수는 붙임표가 아니라 뺄셈 기호로 적는다. */
export const won = (value: number) => (value < 0 ? `−${formatCurrency(-value)}` : formatCurrency(value));

export const shortDay = (ymd: string) => `${Number(ymd.slice(5, 7))}.${Number(ymd.slice(8, 10))}`;
export const weekday = (ymd: string) => "일월화수목금토"[new Date(`${ymd}T00:00:00Z`).getUTCDay()];
export const dayLabel = (ymd: string) => `${shortDay(ymd)} (${weekday(ymd)})`;

export type CashFlowTab = "schedule" | "transactions";

/** 보고 있는 탭과 달을 주소에 남긴다. 이번 달은 적지 않는다. */
export function cashFlowUrl(tab: CashFlowTab, month: string, today: string): string {
  const params = new URLSearchParams();
  if (tab === "transactions") params.set("tab", tab);
  if (month !== today.slice(0, 7)) params.set("month", month);
  return params.size > 0 ? `/cash-flow?${params}` : "/cash-flow";
}

/** 옮겨 갈 수 있는 앞뒤 달. 없으면 null */
export function monthAround(month: string, today: string): { previous: string | null; next: string | null } {
  const previous = addDays(`${month}-01`, -1).slice(0, 7);
  const next = addDays(`${month}-01`, 31).slice(0, 7);
  return { previous: previous < FIRST_LEDGER_MONTH ? null : previous, next: next > today.slice(0, 7) ? null : next };
}

/** 한 달 합계. 직원 카드는 취소되어 돌아온 돈을 뺀다. */
export function ledgerTotals(items: readonly Pick<LedgerItem, "amount" | "spentBy">[]) {
  const totals = { in: 0, out: 0, staff: 0 };
  for (const { amount, spentBy } of items) {
    if (amount > 0) totals.in += amount;
    else totals.out -= amount;
    if (spentBy === "STAFF") totals.staff -= amount;
  }
  return totals;
}

/** 날짜와 요일은 다른 칸이다 — 숫자 폭이 달라도 요일이 한 줄로 선다. */
export function DayText({ date, className }: { date: string; className?: string }) {
  return (
    <span className="whitespace-nowrap">
      <span className={cn("inline-block min-w-11 font-semibold tabular-nums", className)}>{shortDay(date)}</span>
      <span className="text-xs text-muted-foreground">{weekday(date)}</span>
    </span>
  );
}

export function FilterChips<T extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: readonly (readonly [T, string])[];
  value: string;
  onChange: (next: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex gap-0.5">
      {items.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={cn(
            "h-8 rounded-lg px-3 text-[13px]",
            FOCUS_RING,
            value === key ? SELECTED_TOGGLE : cn(UNSELECTED_TOGGLE, "hover:bg-muted"),
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** 누른 자리에서 금액을 적는다. Enter·바깥 누르기는 저장, Esc 는 그만두기다. */
export function WonInput({
  value,
  label,
  allowNegative = false,
  onSave,
  onClose,
  className,
}: {
  value: number | null;
  label: string;
  allowNegative?: boolean;
  onSave: (amount: number) => void;
  onClose: () => void;
  className?: string;
}) {
  const initial = value == null ? "" : formatCurrency(value);
  const [text, setText] = useState(initial);
  return (
    <input
      autoFocus
      value={text}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        onClose();
        if (text.trim() === "" || text === initial) return;
        const amount = parseWon(text);
        if (amount == null || (amount < 0 && !allowNegative)) toast.error("금액을 숫자로 적어 주세요.");
        else onSave(amount);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        // 값을 되돌리는 대신 닫는다 — 언마운트된 칸은 저장하지 않는다.
        if (event.key === "Escape") onClose();
      }}
      inputMode="numeric"
      aria-label={label}
      className={cn("rounded-lg border border-border bg-background px-2 text-right tabular-nums text-foreground shadow-well", FOCUS_RING, className)}
    />
  );
}

/** 구분 칸의 이름. 나눠 오간 돈이면 이 줄은 남은 돈이다. */
export const kindText = (row: Pick<CashFlowRow, "kindLabel" | "partial">) => (row.partial ? `${row.kindLabel} 잔금` : row.kindLabel);

export const partialText = ({ total, paid, lastDate }: NonNullable<CashFlowRow["partial"]>, direction: "in" | "out") =>
  `전체 ${won(total)}원 중 ${won(paid)}원을 ${direction === "in" ? "받았어요" : "보냈어요"} (${dayLabel(lastDate)}까지)`;
