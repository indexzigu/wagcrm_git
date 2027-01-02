"use client";

import Link from "next/link";
import { ChevronRightIcon, RefreshCwIcon } from "lucide-react";

import { CARD_LIST, CampaignPhoto, Manwon, manwonText } from "./mobile-campaign-parts";
import { PHONE_FOCUS, PRESS } from "./mobile-cash-flow-parts";
import { HERO_LABEL, HERO_NUMBER, SECTION_TITLE } from "./mobile-top-bar";
import { Skeleton } from "@/components/ui/skeleton";
import { useMobilePulse } from "@/hooks/useMobilePulse";
import { cn } from "@/lib/utils";

/** 이번 달 다음에 올해 순서로 둘을 받는다. 연초에는 지난해 시작한 캠페인 때문에 올해가 이번 달보다 작을 수 있다. */
export type HomeGoal = { label: string; actual: number; target: number | null | undefined };

/**
 * 홈의 첫 카드. 오늘 얼마 팔렸는지가 가장 크고, 이번 달과 올해가 목표까지 얼마나 왔는지가 그 아래다
 * (오너가 고른 시안, 2027-01-02).
 *
 * 자동으로 다시 읽지 않는다(오너 확정 — useMobilePulse 가 보장). 다시 읽기는 새로고침 단추뿐이다.
 * ⛔ 「어제보다」를 넣지 말 것 — 펄스는 지금 판매중인 캠페인만 세서, 어제 끝난 캠페인이 빠진 어제와 견주게 된다.
 */
export function MobileHomeSalesCard({ goals }: { goals: HomeGoal[] }) {
  const { data, error, isFetching, refetch } = useMobilePulse();
  return (
    <section aria-label="판매" className="phone-card relative px-5 pb-4 pt-3.5">
      <h2 className={HERO_LABEL}>오늘 판매</h2>
      {/* 다시 읽기에 실패하면 전 숫자가 남아 있다. 그것을 「오늘」이라고 보이지 않는다. */}
      {data && !error ? (
        <p className="flex items-end justify-between gap-3">
          <Manwon amount={data.today.revenue} className={HERO_NUMBER} />
          <span className="pb-1 text-[13px] text-slate-600">
            주문 <b className="font-semibold tabular-nums text-foreground">{data.today.orders}건</b>
          </span>
        </p>
      ) : error ? (
        <p className="flex h-9 items-center text-sm text-slate-600">오늘 판매를 불러오지 못했습니다</p>
      ) : (
        <div aria-busy="true" aria-label="오늘 판매 불러오는 중" className="flex h-9 items-center">
          <Skeleton className="h-7 w-36" />
        </div>
      )}
      <button
        type="button"
        onClick={() => void refetch()}
        disabled={isFetching}
        aria-label="오늘 판매 새로고침"
        className={cn("absolute right-1.5 top-0.5 grid size-11 place-items-center rounded-xl text-slate-500 transition-opacity duration-150 active:opacity-60", PHONE_FOCUS)}
      >
        <RefreshCwIcon aria-hidden className={cn("size-4", isFetching && "animate-spin")} />
      </button>
      <dl className="mt-3 space-y-3 border-t border-slate-100 pt-3">
        {goals.map(({ label, actual, target }) => {
          const rate = target ? Math.round((actual / target) * 1000) / 10 : null;
          return (
            <div key={label}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-[13px] tabular-nums text-slate-600">
                <dt>
                  {label} <b className="font-semibold text-foreground">{manwonText(actual)}</b>
                </dt>
                <dd>{rate == null ? "목표 미설정" : `목표 ${manwonText(target!)}의 ${rate}%`}</dd>
              </div>
              <div aria-hidden className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200">
                <div className="h-full rounded-full bg-foreground animate-grow-x" style={{ width: `${Math.min(100, Math.max(0, rate ?? 0))}%` }} />
              </div>
            </div>
          );
        })}
      </dl>
      {goals.length === 2 && goals[1].actual < goals[0].actual && (
        <p className="mt-2.5 text-xs text-slate-600">올해는 1월 1일 이후 시작한 캠페인만 더합니다</p>
      )}
    </section>
  );
}

/** 오늘 많이 판 공구 셋. 0원인 공구는 판단에 쓸 데가 없어 뺀다. 누르면 그 캠페인 상세가 열린다. */
export function MobileHomeTopCampaigns() {
  const { data, error } = useMobilePulse();
  if (!data || error) return null;
  const top = data.byCampaign.filter((entry) => entry.todayOrders > 0 || entry.todayRevenue > 0).slice(0, 3);
  return (
    <section aria-label="잘 팔리는 공구">
      <Link href="/pipeline" className={cn("flex items-center justify-between rounded-md px-1 pb-2.5 transition-opacity duration-150 active:opacity-60", PHONE_FOCUS)}>
        <h2 className={SECTION_TITLE}>잘 팔리는 공구</h2>
        <ChevronRightIcon aria-hidden className="size-5 text-slate-400" />
      </Link>
      {top.length === 0 ? (
        <p className="phone-card px-5 py-4 text-sm text-slate-600">오늘 들어온 주문이 아직 없습니다</p>
      ) : (
        <ul className={CARD_LIST}>
          {top.map((entry) => (
            <li key={entry.campaignId}>
              <Link href={`/pipeline?campaignId=${encodeURIComponent(entry.campaignId)}`} className={cn("phone-card flex items-center gap-3.5 py-2.5 pl-2.5 pr-4", PRESS, PHONE_FOCUS)}>
                <CampaignPhoto row={entry} />
                <span className="min-w-0 flex-1">
                  <Manwon amount={entry.todayRevenue} className="block text-base leading-5 text-foreground" />
                  <span className="mt-0.5 block truncate text-[13px] leading-[18px] text-slate-700">{entry.dealName}</span>
                  <span className="block truncate text-xs leading-[18px] text-slate-600">{entry.sellerName}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
