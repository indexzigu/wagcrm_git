"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRightIcon } from "lucide-react";

import { PHONE_FOCUS, PRESS, PhoneAmount } from "./mobile-cash-flow-parts";
import { shortDay, weekday, won } from "@/components/crm/cash-flow-parts";
import { Skeleton } from "@/components/ui/skeleton";
import type { buildHomeCash } from "@/lib/cash-flow-plan";
import { cn } from "@/lib/utils";

const CARD = "block overflow-hidden rounded-2xl border border-border bg-card shadow-soft-sm tabular-nums";
const HEAD = "flex h-[52px] items-center justify-between gap-3 px-4";

/** 홈의 자금 일정 카드. 지금 보낼 돈과 다음 입금만 보이고, 누르면 자금 일정이 열린다. 잔액이 없으면(operator) 그 자리를 비운다. */
export function MobileHomeCashCard({ cash }: { cash: ReturnType<typeof buildHomeCash> | null }) {
  if (!cash) {
    return (
      <Link href="/cash-flow" className={cn(CARD, PRESS, PHONE_FOCUS)}>
        <span className={HEAD}>
          <strong className="text-[15px] font-bold text-primary">자금 일정</strong>
          <span className="text-[13px] text-slate-600">지금은 불러오지 못했습니다</span>
        </span>
      </Link>
    );
  }
  const { balance, due, nextIncome } = cash;
  return (
    <Link href="/cash-flow" className={cn(CARD, PRESS, PHONE_FOCUS)}>
      <span className={HEAD}>
        <strong className="text-[15px] font-bold text-primary">자금 일정</strong>
        <span className="flex items-center gap-1.5 text-[13px] text-slate-600">
          {balance != null && (
            <>
              통장 잔액
              <strong className={cn("text-[15px]", balance < 0 ? "text-status-urgent-text" : "text-foreground")}>{won(balance)}</strong>
            </>
          )}
          <ChevronRightIcon aria-hidden className="size-4 text-muted-foreground" />
        </span>
      </span>
      <span className="grid grid-cols-2 border-t border-slate-100">
        <Cell label={due.count > 0 ? `지금 보낼 돈 ${due.count}건` : "지금 보낼 돈"} urgent={due.count > 0}>
          {due.count === 0 ? (
            <Nothing />
          ) : (
            <Total sum={due} income={false} />
          )}
        </Cell>
        <Cell label={nextIncome ? `다음 입금 ${shortDay(nextIncome.date)} ${weekday(nextIncome.date)}` : "다음 입금"} divided>
          {nextIncome ? <Total sum={nextIncome} income /> : <Nothing />}
        </Cell>
      </span>
    </Link>
  );
}

function Cell({ label, urgent, divided, children }: { label: string; urgent?: boolean; divided?: boolean; children: ReactNode }) {
  return (
    <span className={cn("block px-4 pb-3.5 pt-3", divided && "border-l border-slate-100")}>
      <span className={cn("block text-xs", urgent ? "font-semibold text-status-urgent-text" : "text-slate-600")}>{label}</span>
      {children}
    </span>
  );
}

function Total({ sum, income }: { sum: { count: number; amount: number; unknown: number }; income: boolean }) {
  return (
    <>
      <PhoneAmount amount={sum.unknown === sum.count ? null : sum.amount} income={income} className="text-left text-[17px] font-bold" />
      {sum.unknown > 0 && sum.unknown < sum.count && <span className="text-xs font-semibold text-status-caution-text"> + 미정 {sum.unknown}건</span>}
    </>
  );
}

const Nothing = () => <span className="text-[15px] font-medium text-muted-foreground">없음</span>;

/** 읽는 동안의 자리. 높이가 카드와 같아야 아래 카드가 밀리지 않는다. */
export function MobileHomeCashCardSkeleton() {
  return (
    <div aria-busy="true" aria-label="자금 일정 불러오는 중" className={CARD}>
      <span className={HEAD}>
        <strong className="text-[15px] font-bold text-primary">자금 일정</strong>
      </span>
      <span className="grid h-[69px] grid-cols-2 items-center gap-4 border-t border-slate-100 px-4">
        <Skeleton className="h-9" />
        <Skeleton className="h-9" />
      </span>
    </div>
  );
}
