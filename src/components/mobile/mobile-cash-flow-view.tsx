"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeftIcon, SearchIcon, XIcon } from "lucide-react";

import { PHONE_FOCUS, PRESS } from "./mobile-cash-flow-parts";
import { MobileCashFlowSchedule } from "./mobile-cash-flow-schedule";
import { MobileCashFlowTransactions } from "./mobile-cash-flow-transactions";
import { MobileTopBar } from "./mobile-top-bar";
import { cashFlowUrl, type CashFlowTab } from "@/components/crm/cash-flow-parts";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { CashFlowPageData } from "@/lib/cash-flow-data";
import { cn } from "@/lib/utils";

const TAB_CLASS =
  "h-11 flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-0 text-[15px] font-semibold text-muted-foreground shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none!";
const ICON_BUTTON = cn("grid size-11 shrink-0 place-items-center rounded-xl text-slate-700", PRESS, PHONE_FOCUS);

/**
 * 휴대폰용 자금 일정. 밖에서 「지금 보낼 돈이 있는가, 잔액으로 버티는가」를 보고 바로 처리한다.
 * 쓰기는 지급·입금 처리와 카드 사용자까지다(오너 확정 2026-12-27). 날짜·금액·분류·장부는 PC 에서 한다.
 */
export function MobileCashFlowView({ data, initialTab }: { data: CashFlowPageData; initialTab: CashFlowTab }) {
  const router = useRouter();
  const [tab, setTab] = useState<CashFlowTab>(initialTab);
  const [query, setQuery] = useState<string | null>(null);
  const [loadingMonth, startMonth] = useTransition();
  const { ledger, today } = data;

  // 홈 화면 앱은 며칠씩 열린 채로 남는다. 낡은 목록을 보고 두 번 보내지 않도록 돌아올 때 다시 읽는다.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [router]);

  function openTab(next: CashFlowTab) {
    setTab(next);
    window.history.replaceState(null, "", cashFlowUrl(next, ledger.month, today));
  }

  return (
    <div className="min-h-[calc(100dvh+1px)] bg-white pb-[calc(env(safe-area-inset-bottom)+5rem)]">
      <Tabs value={tab} onValueChange={(next) => openTab(next as CashFlowTab)} className="gap-0">
        <div className="mobile-tab-safe-top border-b border-slate-100 bg-white">
          <MobileTopBar
            title="자금 일정"
            className="rounded-none border-0 px-2 py-0 shadow-none!"
            left={
              <Link href="/" aria-label="홈으로" className={cn(ICON_BUTTON, "-mr-3")}>
                <ChevronLeftIcon aria-hidden className="size-6" />
              </Link>
            }
            right={
              <button type="button" aria-label="거래처 찾기" aria-expanded={query != null} onClick={() => setQuery(query == null ? "" : null)} className={ICON_BUTTON}>
                {query == null ? <SearchIcon aria-hidden className="size-5" /> : <XIcon aria-hidden className="size-5" />}
              </button>
            }
          />
          {query != null && (
            <div className="px-5 pb-1">
              {/* 16px 보다 작으면 iOS 가 누를 때 화면을 확대한다. */}
              <input
                autoFocus
                type="search"
                enterKeyHint="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="거래처 이름"
                aria-label="거래처 찾기"
                className={cn("h-11 w-full rounded-xl bg-slate-100 px-3.5 text-base", PHONE_FOCUS)}
              />
            </div>
          )}
          <TabsList className="h-11! justify-start gap-5 bg-transparent px-5 py-0">
            <TabsTrigger value="schedule" className={TAB_CLASS}>
              지급일정
            </TabsTrigger>
            <TabsTrigger value="transactions" className={TAB_CLASS}>
              거래내역
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="schedule">
          <MobileCashFlowSchedule data={data} query={query ?? ""} />
        </TabsContent>
        <TabsContent value="transactions">
          <MobileCashFlowTransactions
            key={ledger.month}
            data={data}
            query={query ?? ""}
            loading={loadingMonth}
            onMonth={(month) => startMonth(() => router.replace(cashFlowUrl("transactions", month, today), { scroll: false }))}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
