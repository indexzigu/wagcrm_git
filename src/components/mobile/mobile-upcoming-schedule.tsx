"use client";

import React from "react";
import { CARD_LIST, CampaignCard, CampaignPhoto, itemPhoto, sellerWithRound } from "./mobile-campaign-parts";
import { MobilePeriodBar } from "./mobile-period-bar";
import { SECTION_TITLE } from "./mobile-top-bar";
import { StatusBadge } from "@/components/crm/status-badge";
import type { CampaignStatus } from "@/lib/crm-types";
import type { MobileCalendarItem } from "@/lib/mobile-calendar-groups";
import { cn } from "@/lib/utils";

/**
 * 일정탭 최하단 "다가오는 일정" 선별 규칙: 오늘(포함) 이후 시작하는 일정을
 * 시작일 오름차순으로 최대 limit건. 그룹은 buildMobileCalendarItems가 이미
 * 그룹 단위 1건으로 접어 두므로 여기서는 추가 그룹핑을 하지 않는다.
 * 데이터 범위는 호출자가 보유한 월 캐시(현재 월 + 방문한 월)로 한정된다 —
 * 별도 API 조회 없음.
 *
 * excludeStartYmd(선택일): 그 날짜에 시작하는 일정은 바로 위 일별 리스트가
 * 이미 보여주므로 제외한다 — 같은 카드가 연달아 두 번 보이는 중복 방지
 * (ss 검토 P1, 2026-07-15).
 */
export function selectUpcomingItems(
  items: MobileCalendarItem[],
  todayYmd: string,
  limit = 3,
  excludeStartYmd?: string,
): MobileCalendarItem[] {
  if (!todayYmd) return [];
  return [...items]
    .filter((item) => {
      const startYmd = item.startDate.slice(0, 10);
      if (startYmd < todayYmd) return false;
      if (excludeStartYmd && startYmd === excludeStartYmd) return false;
      return true;
    })
    .sort(
      (a, b) =>
        a.startDate.localeCompare(b.startDate) || a.dealName.localeCompare(b.dealName, "ko"),
    )
    .slice(0, limit);
}

type MobileUpcomingScheduleProps = {
  items: MobileCalendarItem[];
  todayYmd: string;
  onOpenCampaign: (campaignKey: string) => void;
};

export const MobileUpcomingSchedule = React.memo(function MobileUpcomingSchedule({
  items,
  todayYmd,
  onOpenCampaign,
}: MobileUpcomingScheduleProps) {
  return (
    <section aria-label="다가오는 일정">
      <h2 className={cn(SECTION_TITLE, "px-1 pb-2.5 pt-3")}>다가오는 일정</h2>
      {items.length === 0 ? (
        <p className="phone-card px-5 py-4 text-sm text-slate-600">다가오는 일정 없음</p>
      ) : (
        <ul className={CARD_LIST}>
          {items.map((item) => (
            <CampaignCard
              key={item.key}
              photo={<CampaignPhoto row={itemPhoto(item)} />}
              name={item.dealName}
              seller={sellerWithRound(item)}
              right={<StatusBadge status={item.status as CampaignStatus} className="h-5 rounded-md px-1.5 text-[11px]" />}
              // 아직 시작 전이라 빈 막대다
              below={<MobilePeriodBar startDate={item.startDate} endDate={item.endDate} onYmd={todayYmd} className="ml-[70px] mt-1.5" />}
              onOpen={() => onOpenCampaign(item.key)}
            />
          ))}
        </ul>
      )}
    </section>
  );
});
