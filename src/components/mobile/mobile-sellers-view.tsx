"use client";

import type { ReactNode } from "react";
import { CARD_LIST, CampaignCard, Photo } from "./mobile-campaign-parts";
import { PhoneEmpty } from "./mobile-cash-flow-parts";
import { snsTypeLabels, type SellerSummary } from "@/lib/crm-types";
import { formatNumber } from "@/lib/format";
import { Skeleton } from "@/components/ui/skeleton";
import { HomeLink, MobileTopBar, SEARCH_INPUT } from "./mobile-top-bar";
import { formatSnsHandle } from "@/lib/channel-url";
import { displayLabel } from "@/lib/display-label";
import { cn } from "@/lib/utils";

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
      <MobileTopBar title="셀러" left={<HomeLink />} />
      <div className="px-5 pt-1.5">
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
          className={SEARCH_INPUT}
        />
        <div className="flex flex-wrap gap-x-3 gap-y-1 px-1 py-3 text-[13px] tabular-nums text-slate-600">
          <span className="font-semibold text-foreground">{sellers.length === totalCount ? `전체 ${totalCount}명` : `${totalCount}명 중 ${sellers.length}명`}</span>
          {instagramCount > 0 && <span>Instagram {instagramCount}</span>}
          {youtubeCount > 0 && <span>YouTube {youtubeCount}</span>}
          {xCount > 0 && <span>X {xCount}</span>}
          <span>캠페인 {totalCampaigns}건</span>
        </div>
      </div>

      {linkFilterSlot && <div className="px-5 pb-3 empty:hidden">{linkFilterSlot}</div>}

      {isLoading ? (
        <div role="status" aria-busy="true" className="space-y-2.5 px-5">
          <span className="sr-only">불러오는 중</span>
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} aria-hidden className="h-[70px] w-full rounded-2xl" />
          ))}
        </div>
      ) : sellers.length === 0 ? (
        <PhoneEmpty>조건에 맞는 셀러 없음</PhoneEmpty>
      ) : (
        // 줄을 누르면 셀러 상세가 열린다. 채널은 상세의 계정 이름에서 연다(오너: 인스타그램보다 셀러 정보가 먼저).
        <ul className={cn(CARD_LIST, "px-5")}>
          {sellers.map((seller) => {
            const name = seller.alias || seller.name;
            return (
              <CampaignCard
                key={seller.id}
                photo={<Photo src={seller.profilePicUrl} name={name} className="size-12 rounded-full text-base" />}
                name={name}
                seller={
                  <>
                    {formatSnsHandle(seller.snsType, seller.snsHandle)}
                    <span className="block truncate">
                      {displayLabel(snsTypeLabels, seller.snsType)} · {seller.category || "미분류"}
                    </span>
                  </>
                }
                right={
                  <>
                    <span className="block text-[15px] font-bold leading-5 tabular-nums text-foreground">{formatNumber(seller.currentFollowers)}</span>
                    <span className="block text-xs leading-[18px] text-slate-600">팔로워</span>
                    <span className="block text-xs leading-[18px] tabular-nums text-slate-600">캠페인 {seller.campaignCount ?? seller.campaigns?.length ?? 0}회</span>
                  </>
                }
                onOpen={() => onOpenSeller(seller)}
              />
            );
          })}
        </ul>
      )}
    </section>
  );
}
