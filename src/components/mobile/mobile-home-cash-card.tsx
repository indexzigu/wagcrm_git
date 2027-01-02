"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRightIcon } from "lucide-react";

import { PHONE_FOCUS, PRESS, PhoneAmount } from "./mobile-cash-flow-parts";
import { SECTION_TITLE } from "./mobile-top-bar";
import { shortDay, weekday, won } from "@/components/crm/cash-flow-parts";
import { Skeleton } from "@/components/ui/skeleton";
import type { buildHomeCash } from "@/lib/cash-flow-plan";
import { cn } from "@/lib/utils";

function Shell({ children }: { children: ReactNode }) {
  return (
    <section aria-label="곧 오갈 돈">
      <h2 className={cn(SECTION_TITLE, "px-1 pb-2.5")}>곧 오갈 돈</h2>
      {children}
    </section>
  );
}

const CARD = "phone-card flex min-h-16 items-center gap-3 py-2.5 pl-5 pr-4 tabular-nums";

/** 홈의 「곧 오갈 돈」. 지금 보낼 돈과 다음 입금을 보이고, 누르면 자금 일정이 열린다. 잔액이 없으면(operator) 그 줄이 없다. */
export function MobileHomeCashCard({ cash }: { cash: ReturnType<typeof buildHomeCash> | null }) {
  if (!cash) {
    return (
      <Shell>
        <Link href="/cash-flow" className={cn(CARD, "text-sm text-slate-600", PRESS, PHONE_FOCUS)}>
          지금은 불러오지 못했습니다
        </Link>
      </Shell>
    );
  }
  const { balance, due, nextIncome } = cash;
  return (
    <Shell>
      <Link href="/cash-flow" className={cn(CARD, PRESS, PHONE_FOCUS)}>
        <span className="min-w-0 flex-1">
          <span className="grid grid-cols-2 gap-4">
            <Cell label={due.count > 0 ? `지금 보낼 돈 ${due.count}건` : "지금 보낼 돈"} urgent={due.count > 0}>
              {due.count === 0 ? <Nothing /> : <Total sum={due} income={false} />}
            </Cell>
            <Cell label={nextIncome ? `다음 입금 ${shortDay(nextIncome.date)} ${weekday(nextIncome.date)}` : "다음 입금"}>
              {nextIncome ? <Total sum={nextIncome} income /> : <Nothing />}
            </Cell>
          </span>
          {balance != null && (
            <span className="mt-2 flex justify-between border-t border-slate-100 pt-2 text-[13px] text-slate-600">
              통장 잔액
              <strong className={cn("font-semibold", balance < 0 ? "text-status-urgent-text" : "text-foreground")}>{won(balance)}</strong>
            </span>
          )}
        </span>
        <ChevronRightIcon aria-hidden className="size-[18px] shrink-0 text-slate-400" />
      </Link>
    </Shell>
  );
}

function Cell({ label, urgent, children }: { label: string; urgent?: boolean; children: ReactNode }) {
  return (
    <span className="block">
      <span className={cn("block text-xs", urgent ? "font-semibold text-status-urgent-text" : "text-slate-600")}>{label}</span>
      {children}
    </span>
  );
}

function Total({ sum, income }: { sum: { count: number; amount: number; unknown: number }; income: boolean }) {
  return (
    <>
      <PhoneAmount amount={sum.unknown === sum.count ? null : sum.amount} income={income} className="text-left text-base font-bold" />
      {sum.unknown > 0 && sum.unknown < sum.count && <span className="text-xs font-semibold text-status-caution-text"> + 미정 {sum.unknown}건</span>}
    </>
  );
}

const Nothing = () => <span className="text-[15px] font-medium text-slate-600">없음</span>;

/** 읽는 동안의 자리. 높이가 카드와 같아야 아래가 밀리지 않는다. */
export function MobileHomeCashCardSkeleton() {
  return (
    <Shell>
      <div aria-busy="true" aria-label="곧 오갈 돈 불러오는 중" className={cn(CARD, "h-24")}>
        <Skeleton className="h-9 flex-1" />
        <Skeleton className="h-9 flex-1" />
      </div>
    </Shell>
  );
}
