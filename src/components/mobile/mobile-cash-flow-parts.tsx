"use client";

import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { won } from "@/components/crm/cash-flow-parts";
import { MONEY_DIRECTION_TEXT, MONEY_ROW_AMOUNT_NEUTRAL, MONEY_ROW_SETTLED_MUTED } from "@/lib/money-direction";
import { SELECTED_TOGGLE, UNSELECTED_TOGGLE } from "@/lib/selection-tone";
import { cn } from "@/lib/utils";

/** 두 탭의 요약 높이. 같아야 탭을 바꿔도 아래 목록이 움직이지 않는다. */
export const SUMMARY_CLASS = "h-[148px] bg-white px-5 pt-3.5 tabular-nums";
export const PRESS = "transition-colors duration-150 active:bg-black/[0.06]";
export const PHONE_FOCUS = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring";

/** 들어온 돈은 「+」와 초록, 나간 돈은 기호 없이 검정이다(오너가 고른 휴대폰 시안). */
export function PhoneAmount({ amount, income, done, className }: { amount: number | null; income: boolean; done?: boolean; className?: string }) {
  return (
    <strong
      className={cn(
        "shrink-0 whitespace-nowrap text-right font-semibold tabular-nums",
        amount == null
          ? "text-status-caution-text"
          : done
            ? MONEY_ROW_SETTLED_MUTED
            : income
              ? MONEY_DIRECTION_TEXT.in
              : MONEY_ROW_AMOUNT_NEUTRAL,
        className,
      )}
    >
      {amount == null ? "금액 미정" : `${income && amount > 0 ? "+" : ""}${won(amount)}`}
    </strong>
  );
}

export function PhoneChips<T extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: readonly (readonly [T, string])[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex h-[52px] items-center overflow-x-auto border-b border-slate-100 bg-white px-3.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {items.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={cn("grid h-11 shrink-0 place-items-center rounded-xl", PHONE_FOCUS)}
        >
          <span className={cn("rounded-md px-2.5 py-1.5 text-sm", value === key ? SELECTED_TOGGLE : UNSELECTED_TOGGLE)}>{text}</span>
        </button>
      ))}
    </div>
  );
}

/** 목록 사이의 회색 머리줄. */
export function GroupHead({ children }: { children: ReactNode }) {
  return <h2 className="flex min-h-9 items-center justify-between gap-3 bg-slate-100 px-5 text-[13px] font-normal tabular-nums text-slate-600">{children}</h2>;
}

export function PhoneEmpty({ children }: { children: ReactNode }) {
  return <p className="px-5 py-12 text-center text-sm text-muted-foreground">{children}</p>;
}

/** 한 줄을 누르면 아래에서 올라오는 상세. 마우스 도구설명을 대신한다. */
export function DetailSheet({
  open,
  onClose,
  title,
  sub,
  amount,
  children,
  action,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  sub: string;
  amount: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className="mobile-sheet-safe-bottom max-h-[85dvh] gap-0 overflow-y-auto rounded-t-2xl border-0 bg-white px-5 pt-5"
      >
        <div className="flex items-start justify-between gap-3 pb-3">
          <div className="min-w-0">
            <SheetTitle className="break-words text-lg font-bold text-foreground">{title}</SheetTitle>
            <SheetDescription className="text-[13px] tabular-nums text-slate-600">{sub}</SheetDescription>
          </div>
          {amount}
        </div>
        <div className="border-t border-slate-100">{children}</div>
        <div className="flex gap-2 pt-4">
          <SheetClose asChild>
            <Button type="button" variant="outline" className={cn("h-12 rounded-xl text-base", action ? "w-24" : "flex-1")}>
              닫기
            </Button>
          </SheetClose>
          {action}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function DetailLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-4 border-b border-slate-100 py-1.5 text-sm">
      <span className="shrink-0 text-slate-600">{label}</span>
      <span className="min-w-0 text-right font-semibold tabular-nums text-slate-800">{children}</span>
    </div>
  );
}
