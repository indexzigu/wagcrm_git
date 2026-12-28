"use client";

import { useState } from "react";
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, type LucideIcon } from "lucide-react";

import { FOCUS_RING } from "./cash-flow-parts";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { FIRST_LEDGER_MONTH } from "@/lib/ledger-year";
import { SELECTED_TOGGLE } from "@/lib/selection-tone";
import { cn } from "@/lib/utils";

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/** 보고 있는 달. 누르면 해를 넘겨 가며 다른 달을 고른다. */
export function MonthPicker({
  month,
  today,
  disabled,
  onChange,
  size = "desktop",
  className,
}: {
  month: string;
  today: string;
  disabled: boolean;
  onChange: (month: string) => void;
  size?: "desktop" | "phone";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(Number(month.slice(0, 4)));
  const phone = size === "phone";
  const cell = phone ? "h-11 rounded-xl text-[15px]" : "h-8 rounded-lg text-xs";
  const step = (label: string, Icon: LucideIcon, target: number, blocked: boolean) => (
    <button
      type="button"
      aria-label={label}
      aria-disabled={blocked}
      onClick={() => !blocked && setYear(target)}
      className={cn(
        "grid place-items-center text-slate-700 hover:bg-muted aria-disabled:cursor-default aria-disabled:bg-transparent aria-disabled:text-slate-300",
        phone ? "size-11 rounded-xl" : "size-8 rounded-lg",
        FOCUS_RING,
      )}
    >
      <Icon aria-hidden className={phone ? "size-[18px]" : "size-3.5"} />
    </button>
  );
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setYear(Number(month.slice(0, 4)));
        setOpen(next);
      }}
    >
      <PopoverTrigger disabled={disabled} className={cn("flex items-center justify-center gap-1 whitespace-nowrap", className)}>
        <span className="tabular-nums">
          {month.slice(0, 4)}년 {Number(month.slice(5))}월
        </span>
        <ChevronDownIcon aria-hidden className={cn("text-slate-500", phone ? "size-4" : "size-3")} />
      </PopoverTrigger>
      <PopoverContent align="center" aria-label="달 고르기" className={cn("p-2", phone ? "w-72" : "w-52")}>
        <div className="mb-1 flex items-center justify-between">
          {step("앞 해", ChevronLeftIcon, year - 1, year <= Number(FIRST_LEDGER_MONTH.slice(0, 4)))}
          <span aria-live="polite" className={cn("font-semibold tabular-nums", phone ? "text-[15px]" : "text-xs")}>
            {year}년
          </span>
          {step("다음 해", ChevronRightIcon, year + 1, year >= Number(today.slice(0, 4)))}
        </div>
        <div className="grid grid-cols-4 gap-1">
          {MONTHS.map((number) => {
            const value = `${year}-${String(number).padStart(2, "0")}`;
            const selected = value === month;
            return (
              <button
                key={value}
                type="button"
                aria-current={selected ? "true" : undefined}
                disabled={value < FIRST_LEDGER_MONTH || value > today.slice(0, 7)}
                onClick={() => {
                  setOpen(false);
                  if (!selected) onChange(value);
                }}
                className={cn(
                  "tabular-nums disabled:pointer-events-none disabled:text-slate-300",
                  cell,
                  selected ? SELECTED_TOGGLE : "font-medium text-slate-700 hover:bg-muted",
                  FOCUS_RING,
                )}
              >
                {number}월
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
