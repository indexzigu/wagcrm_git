"use client";

import { RefreshCwIcon } from "lucide-react";
import { Manwon } from "./mobile-campaign-parts";
import { PHONE_FOCUS, PRESS } from "./mobile-cash-flow-parts";
import { CARD_HEAD, CARD_TITLE } from "./mobile-top-bar";
import { Skeleton } from "@/components/ui/skeleton";
import { useMobilePulse } from "@/hooks/useMobilePulse";
import { cn } from "@/lib/utils";

/**
 * 홈 "오늘의 펄스" 카드 — 모바일 홈 재구성 안 C (오너 승인 2026-07-15).
 *
 * 판단 지원(P3): "오늘 장사가 지금 어떻게 돌아가고 있나"를 홈 진입 즉시 확인.
 * - 오늘 매출·오늘 주문 2칸 스탯 + 오늘 주문이 있는 캠페인 상위 3건 미니 리스트.
 * - 데이터는 useMobilePulse 공용 훅(일정탭 요약 바와 캐시 공유 — 탭 전환 재마운트가
 *   중복 요청을 만들지 않는다). 자동 폴링 금지(오너 확정)는 훅이 보장하고,
 *   재조회는 우측 수동 새로고침 버튼(refetch)으로만.
 * - byCampaign 은 API 가 이미 오늘 주문 내림차순 정렬 — 여기선 0건 행만 걸러
 *   상위 3건을 취한다(P2 Decision-Value: 0원 행 나열은 판단 가치가 없다).
 * - 데이터는 즉시 렌더(카운트업 금지 — P8, 히어로의 AnimatedNumber 예외와 무관).
 */
export function MobileHomePulseCard() {
  const { data, error, isPending, isFetching, refetch } = useMobilePulse();

  // 기존 계약 유지: 실패 시 화면에 실패 문구 명시(에러 삼킴 금지 — 콘솔 로그는 훅 담당).
  const errorMessage = error ? "오늘의 펄스를 불러오지 못했습니다" : null;
  const initialLoading = isPending && errorMessage === null;
  const topCampaigns = (data?.byCampaign ?? [])
    .filter((entry) => entry.todayOrders > 0 || entry.todayRevenue > 0)
    .sort((a, b) => b.todayRevenue - a.todayRevenue)
    .slice(0, 3);

  return (
    <section aria-label="오늘의 펄스" className="overflow-hidden rounded-2xl border border-border bg-card shadow-soft-sm">
      <div className={CARD_HEAD}>
        <h2 className={CARD_TITLE}>오늘의 펄스</h2>
        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isFetching}
          aria-label="오늘의 펄스 새로고침"
          className={cn("-mr-3 grid size-11 shrink-0 place-items-center rounded-xl text-muted-foreground", PRESS, PHONE_FOCUS)}
        >
          <RefreshCwIcon aria-hidden className={cn("size-4", isFetching && "animate-spin")} />
        </button>
      </div>
      {initialLoading ? (
        <div aria-busy="true" aria-label="오늘의 펄스 불러오는 중" className="grid h-[69px] grid-cols-2 items-center gap-4 border-t border-slate-100 px-4">
          <Skeleton className="h-9" />
          <Skeleton className="h-9" />
        </div>
      ) : errorMessage || !data ? (
        <p className="border-t border-slate-100 px-4 py-4 text-sm text-slate-600">{errorMessage ?? "오늘의 펄스 데이터 없음"}</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 border-t border-slate-100 tabular-nums">
            <div className="px-4 pb-3.5 pt-3">
              <dt className="text-xs text-slate-600">오늘 판매금액</dt>
              <dd className="text-foreground">
                <Manwon amount={data.today.revenue} className="text-[17px]" />
              </dd>
            </div>
            <div className="border-l border-slate-100 px-4 pb-3.5 pt-3">
              <dt className="text-xs text-slate-600">오늘 주문</dt>
              <dd className="text-[17px] font-bold text-foreground">{data.today.orders}건</dd>
            </div>
          </dl>
          {topCampaigns.length > 0 ? (
            <ul>
              {topCampaigns.map((entry) => (
                <li key={entry.campaignId} className="flex items-center justify-between gap-3 border-t border-slate-100 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-foreground">{entry.dealName}</p>
                    <p className="truncate text-xs text-slate-600">{entry.sellerName}</p>
                  </div>
                  <Manwon amount={entry.todayRevenue} className="shrink-0 text-[15px] text-foreground" />
                </li>
              ))}
            </ul>
          ) : (
            <p className="border-t border-slate-100 px-4 py-4 text-sm text-slate-600">오늘 들어온 주문이 아직 없습니다</p>
          )}
        </>
      )}
    </section>
  );
}
