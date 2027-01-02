"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronLeftIcon, RefreshCwIcon } from "lucide-react";

import { SearchHeader, matchesQuery, withGroupMates } from "./mobile-campaign-parts";
import { SettlementList, SettlementTotals } from "./mobile-settlement-board";
import { HEADER_BUTTON } from "./mobile-top-bar";
import { DataLoadError } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import type { CampaignRow } from "@/lib/crm-types";
import { cn } from "@/lib/utils";

/**
 * 주소(`/settlement`)로 들어오는 휴대폰 정산 화면. 캠페인 탭의 「정산대기」와 같은 목록이다.
 * 달로 거르지 않는다. 휴대폰에는 달을 바꾸는 곳이 없어서, 거르면 다른 달에 남은 돈이 안 보인다.
 */
export function MobileSettlementView({
  campaigns,
  onOpenCampaign,
  onRefresh,
  loading,
  loadError = false,
}: {
  /** null = 아직 못 읽었다. 0건과 다르다. */
  campaigns: CampaignRow[] | null;
  onOpenCampaign: (campaign: CampaignRow) => void;
  onRefresh: () => void;
  loading: boolean;
  loadError?: boolean;
}) {
  const [query, setQuery] = useState("");
  const rows = campaigns && withGroupMates(campaigns, campaigns.filter((campaign) => matchesQuery(campaign, query)));
  return (
    <div className="min-h-[calc(100dvh+1px)] w-full bg-white pb-[calc(env(safe-area-inset-bottom,0px)+6rem)]">
      <SearchHeader
        title="정산"
        query={query}
        onQueryChange={setQuery}
        searchLabel="정산 검색"
        left={
          <Link href="/pipeline" aria-label="캠페인으로" className={HEADER_BUTTON}>
            <ChevronLeftIcon aria-hidden className="size-6" />
          </Link>
        }
        action={
          <button type="button" onClick={onRefresh} disabled={loading} aria-label="새로고침" className={HEADER_BUTTON}>
            <RefreshCwIcon aria-hidden className={cn("size-5", loading && "animate-spin")} />
          </button>
        }
      />
      <div className="space-y-3.5 px-5 pt-1.5">
      <SettlementTotals campaigns={rows} searching={query.trim() !== ""} />
      {loadError && !rows ? (
        <DataLoadError title="정산 목록을 불러오지 못했습니다." onRetry={onRefresh} retrying={loading} bordered={false} touch />
      ) : !rows ? (
        <div role="status" aria-busy="true" className="space-y-2.5">
          <span className="sr-only">불러오는 중</span>
          {Array.from({ length: 3 }, (_, index) => (
            <Skeleton key={index} aria-hidden className="h-36 w-full rounded-2xl" />
          ))}
        </div>
      ) : (
        <SettlementList campaigns={rows} searching={query.trim() !== ""} onOpen={onOpenCampaign} />
      )}
      </div>
    </div>
  );
}
