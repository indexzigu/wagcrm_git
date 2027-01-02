"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeftIcon } from "lucide-react";

import { SearchHeader } from "./mobile-campaign-parts";
import { MobileCashFlowSchedule } from "./mobile-cash-flow-schedule";
import { MobileCashFlowTransactions } from "./mobile-cash-flow-transactions";
import { HEADER_BUTTON } from "./mobile-top-bar";
import { cashFlowUrl, type CashFlowTab } from "@/components/crm/cash-flow-parts";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { CashFlowPageData } from "@/lib/cash-flow-data";

const TAB_CLASS =
  "h-11 flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-0 text-[15px] font-semibold text-white/75 shadow-none data-[state=active]:border-white data-[state=active]:bg-transparent data-[state=active]:text-white data-[state=active]:shadow-none!";

/**
 * 휴대폰용 자금 일정. 밖에서 「지금 보낼 돈이 있는가, 잔액으로 버티는가」를 보고 바로 처리한다.
 * 쓰기는 지급·입금 처리와 카드 사용자까지다(오너 확정 2026-12-27). 날짜·금액·분류·장부는 PC 에서 한다.
 */
export function MobileCashFlowView({ data, initialTab }: { data: CashFlowPageData; initialTab: CashFlowTab }) {
  const router = useRouter();
  const [tab, setTab] = useState<CashFlowTab>(initialTab);
  const [query, setQuery] = useState("");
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
        <SearchHeader
          title="자금 일정"
          query={query}
          onQueryChange={setQuery}
          searchLabel="거래처 찾기"
          placeholder="거래처 이름"
          left={
            <Link href="/" aria-label="홈으로" className={HEADER_BUTTON}>
              <ChevronLeftIcon aria-hidden className="size-6" />
            </Link>
          }
        >
          <TabsList className="h-11! justify-start gap-4 bg-transparent px-6 py-0">
            <TabsTrigger value="schedule" className={TAB_CLASS}>
              지급일정
            </TabsTrigger>
            <TabsTrigger value="transactions" className={TAB_CLASS}>
              거래내역
            </TabsTrigger>
          </TabsList>
        </SearchHeader>
        <TabsContent value="schedule">
          <MobileCashFlowSchedule data={data} query={query} />
        </TabsContent>
        <TabsContent value="transactions">
          <MobileCashFlowTransactions
            key={ledger.month}
            data={data}
            query={query}
            loading={loadingMonth}
            onMonth={(month) => startMonth(() => router.replace(cashFlowUrl("transactions", month, today), { scroll: false }))}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
