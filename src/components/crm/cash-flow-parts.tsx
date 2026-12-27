"use client";

import { useState } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { parseWon } from "@/lib/cash-flow-plan";
import { formatCurrency } from "@/lib/format";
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
    <div role="group" aria-label={label} className="mt-5 flex gap-0.5">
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

/** 볼 수 없는 잔액의 자리. */
export function HiddenBalance({ className }: { className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-block align-middle">
          <Skeleton className={cn("h-3.5 w-20", className)} aria-hidden />
          <span className="sr-only">잔액 숨김</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>잔액은 관리자만 볼 수 있어요</TooltipContent>
    </Tooltip>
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
      className={cn("rounded-lg border border-border bg-background px-2 text-right tabular-nums text-foreground", FOCUS_RING, className)}
    />
  );
}
