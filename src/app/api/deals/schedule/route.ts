import { connection, NextResponse } from "next/server";
import { requireAuth } from "@/lib/api-auth";
import { isCampaignPeriodUnset } from "@/lib/campaign-period";
import { toKstYmd } from "@/lib/date-utils";
import {
  scheduleWeeks,
  type DealScheduleItem,
  type DealScheduleResponse,
} from "@/lib/deal-schedule";
import { getPrisma } from "@/lib/prisma";
import { sellerDisplayName } from "@/lib/seller-display-name";

/**
 * 판매 조건별 앞으로 8주 캠페인 일정(읽기 전용).
 *
 * `/deals` 의 서버 캐시는 캠페인 쓰기와 일부러 묶지 않았다(cache-policy.ts `deals`). 일정은 캠페인을
 * 만들자마자 보여야 하므로 그 캐시에 싣지 않고 이 라우트가 매번 읽는다.
 */
export async function GET() {
  await connection();
  const auth = await requireAuth();
  if (!auth.authenticated) return auth.response;

  try {
    const weeks = scheduleWeeks(new Date());
    // 저장 시각이 UTC 자정과 KST 자정 둘 다 있어 하루씩 넓게 읽고, 정확한 자르기는 KST 날짜로 한다.
    const from = new Date(Date.parse(`${weeks[0].start}T00:00:00Z`) - 86_400_000);
    const to = new Date(Date.parse(`${weeks[weeks.length - 1].end}T00:00:00Z`) + 2 * 86_400_000);

    const campaigns = await getPrisma().salesCampaign.findMany({
      where: {
        status: { in: ["ACTIVE", "PREPARATION", "PROPOSAL"] },
        startDate: { lt: to },
        endDate: { gte: from },
      },
      select: {
        id: true,
        dealId: true,
        roundNumber: true,
        status: true,
        startDate: true,
        endDate: true,
        periodPlaceholderAt: true,
        seller: { select: { name: true, alias: true } },
        deal: { select: { parentDealId: true } },
        campaignDeals: { select: { dealId: true, deal: { select: { parentDealId: true } } } },
      },
    });

    const items: DealScheduleItem[] = campaigns.flatMap((c) => {
      if (isCampaignPeriodUnset(c)) return [];
      // 목록은 상위 판매 조건만 보인다 — 옵션으로 판 것도 그 상위 줄에 그린다.
      const dealIds = new Set([
        c.deal.parentDealId ?? c.dealId,
        ...c.campaignDeals.map((item) => item.deal.parentDealId ?? item.dealId),
      ]);
      return [...dealIds].map((dealId) => ({
        campaignId: c.id,
        dealId,
        sellerName: sellerDisplayName(c.seller),
        roundNumber: c.roundNumber,
        status: c.status as DealScheduleItem["status"],
        start: toKstYmd(c.startDate),
        end: toKstYmd(c.endDate),
      }));
    });

    return NextResponse.json({ items } satisfies DealScheduleResponse);
  } catch (error) {
    console.error("[GET /api/deals/schedule] Error:", error);
    return NextResponse.json({ error: "일정을 불러오지 못했습니다." }, { status: 500 });
  }
}
