"use client";

import type { ReactNode } from "react";
import { CampaignLine } from "./mobile-campaign-parts";
import { PhoneEmpty } from "./mobile-cash-flow-parts";
import { snsTypeLabels, type SellerSummary } from "@/lib/crm-types";
import { formatNumber } from "@/lib/format";
import { Skeleton } from "@/components/ui/skeleton";
import { HEADER_INPUT, HomeLink, MobileTopBar } from "./mobile-top-bar";
import { formatSnsHandle } from "@/lib/channel-url";
import { displayLabel } from "@/lib/display-label";

type MobileSellersViewProps = {
  sellers: SellerSummary[];
  totalCount: number;
  instagramCount: number;
  youtubeCount: number;
  xCount: number;
  totalCampaigns: number;
  localQuery: string;
  setLocalQuery: (value: string) => void;
  commitSearch: (value: string) => void;
  onOpenSeller: (seller: SellerSummary) => void;
  isLoading?: boolean;
  /** 슬랙 봇 링크의 「링크 조건」 줄 — 상단 안전 여백 안, 머리 바로 아래에 둔다. */
  linkFilterSlot?: ReactNode;
};

export function MobileSellersView({
  sellers,
  totalCount,
  instagramCount,
  youtubeCount,
  xCount,
  totalCampaigns,
  localQuery,
  setLocalQuery,
  commitSearch,
  onOpenSeller,
  isLoading = false,
  linkFilterSlot,
}: MobileSellersViewProps) {
  return (
    <section className="flex min-h-[calc(100dvh+1px)] flex-1 flex-col bg-white pb-[calc(env(safe-area-inset-bottom,0px)+6rem)]">
      <MobileTopBar title="셀러" left={<HomeLink />}>
        <div className="px-6 pb-4 pt-1">
          <input
            type="search"
            enterKeyHint="search"
            value={localQuery}
            onChange={(event) => {
              const value = event.target.value;
              setLocalQuery(value);
              commitSearch(value);
            }}
            placeholder="이름, 핸들, 카테고리 검색"
            aria-label="셀러 검색"
            className={HEADER_INPUT}
          />
          <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[13px] tabular-nums text-white/75">
            <span>{sellers.length === totalCount ? `전체 ${totalCount}명` : `${totalCount}명 중 ${sellers.length}명`}</span>
            {instagramCount > 0 && <span>Instagram {instagramCount}</span>}
            {youtubeCount > 0 && <span>YouTube {youtubeCount}</span>}
            {xCount > 0 && <span>X {xCount}</span>}
            <span>캠페인 {totalCampaigns}건</span>
          </div>
        </div>
      </MobileTopBar>

      {linkFilterSlot && <div className="px-5 pt-4 empty:hidden">{linkFilterSlot}</div>}

      {isLoading ? (
        <div role="status" aria-busy="true" className="space-y-4 px-6 pt-5">
          <span className="sr-only">불러오는 중</span>
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} aria-hidden className="h-14 w-full rounded-xl" />
          ))}
        </div>
      ) : sellers.length === 0 ? (
        <PhoneEmpty>조건에 맞는 셀러 없음</PhoneEmpty>
      ) : (
        // 줄을 누르면 셀러 상세가 열린다. 채널은 상세의 계정 이름에서 연다(오너: 인스타그램보다 셀러 정보가 먼저).
        <ul>
          {sellers.map((seller) => (
            <CampaignLine
              key={seller.id}
              name={seller.alias || seller.name}
              seller={formatSnsHandle(seller.snsType, seller.snsHandle)}
              tags={
                <span className="block truncate text-[13px] text-slate-600">
                  {displayLabel(snsTypeLabels, seller.snsType)} · {seller.category || "미분류"}
                </span>
              }
              right={
                <>
                  <span className="block text-lg font-bold leading-6 tabular-nums text-foreground">{formatNumber(seller.currentFollowers)}</span>
                  <span className="block text-[13px] text-slate-600">팔로워</span>
                  <span className="block text-[13px] tabular-nums text-slate-600">캠페인 {seller.campaignCount ?? seller.campaigns?.length ?? 0}회</span>
                </>
              }
              onOpen={() => onOpenSeller(seller)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
