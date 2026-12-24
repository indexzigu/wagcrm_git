import { getPrisma } from "@/lib/prisma";
import {
  OFFICIAL_MALL_CHANNEL,
  latestPerSeller,
  type ChannelPriceInput,
  type ChannelPriceRecordView,
} from "@/lib/price-monitor/channel-prices";
import type { OfficialMallProduct } from "@/lib/price-monitor/official-mall";
import { buildMonitorWindowWhere } from "@/lib/price-monitor/query-builder";

/** 화면에 보여 줄 기록의 기간 — 더 오래된 가격은 지금 판단에 쓰이지 않는다. */
const VIEW_WINDOW_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

function kstDayStart(now: Date): Date {
  return new Date(Math.floor((now.getTime() + KST_OFFSET_MS) / DAY_MS) * DAY_MS - KST_OFFSET_MS);
}

// 채널별 판매 가격 기록 저장소. dealId 는 옵션 딜 그대로다(구성마다 가격이 다르다).
export const channelPriceRecordRepository = {
  async findLatestByDealIds(dealIds: readonly string[]): Promise<Record<string, ChannelPriceRecordView[]>> {
    const rows = await getPrisma().channelPriceRecord.findMany({
      where: { dealId: { in: [...dealIds] }, observedAt: { gte: new Date(Date.now() - VIEW_WINDOW_DAYS * DAY_MS) } },
      orderBy: { observedAt: "desc" },
      select: {
        id: true, dealId: true, channel: true, source: true, mall: true,
        price: true, shippingFee: true, url: true, observedAt: true,
      },
    });
    const byDeal: Record<string, ChannelPriceRecordView[]> = {};
    for (const row of rows) {
      (byDeal[row.dealId] ??= []).push({ ...row, observedAt: row.observedAt.toISOString() });
    }
    return Object.fromEntries(Object.entries(byDeal).map(([id, list]) => [id, latestPerSeller(list)]));
  },

  async findOfficialMallUrls(dealIds: readonly string[]): Promise<Record<string, string>> {
    const rows = await getPrisma().deal.findMany({
      where: { id: { in: [...dealIds] }, officialMallUrl: { not: null } },
      select: { id: true, officialMallUrl: true },
    });
    return Object.fromEntries(rows.map((row) => [row.id, row.officialMallUrl!]));
  },

  async dealExists(dealId: string): Promise<boolean> {
    return (await getPrisma().deal.count({ where: { id: dealId } })) > 0;
  },

  create(dealId: string, input: ChannelPriceInput) {
    return getPrisma().channelPriceRecord.create({ data: { dealId, ...input, source: "MANUAL" } });
  },

  async remove(dealId: string, id: string): Promise<number> {
    // 공식몰 자동 기록은 지워도 다음 날 다시 생기므로 연결 해제로만 없앤다.
    return (await getPrisma().channelPriceRecord.deleteMany({ where: { id, dealId, source: "MANUAL" } })).count;
  },

  /** 공식몰 가격은 하루 한 줄 — 같은 날 다시 읽으면 그 줄을 고친다. */
  async saveOfficial(dealId: string, url: string, product: OfficialMallProduct, now = new Date()): Promise<void> {
    const prisma = getPrisma();
    // 읽는 사이 오너가 연결을 풀거나 바꿨으면 옛 상품 가격을 남기지 않는다.
    if ((await prisma.deal.count({ where: { id: dealId, officialMallUrl: url } })) === 0) return;
    const data = { price: product.price, shippingFee: product.shippingFee, url, observedAt: now };
    const today = await prisma.channelPriceRecord.findFirst({
      where: { dealId, source: "OFFICIAL", observedAt: { gte: kstDayStart(now) } },
      select: { id: true },
    });
    if (today) await prisma.channelPriceRecord.update({ where: { id: today.id }, data });
    else await prisma.channelPriceRecord.create({ data: { dealId, channel: OFFICIAL_MALL_CHANNEL, source: "OFFICIAL", ...data } });
  },

  async linkOfficialMall(dealId: string, url: string): Promise<void> {
    const prisma = getPrisma();
    const deal = await prisma.deal.findUnique({ where: { id: dealId }, select: { officialMallUrl: true } });
    // 다른 상품으로 바꾸면 옛 상품에서 읽은 가격이 새 상품 가격처럼 남지 않게 지운다.
    if (deal?.officialMallUrl && deal.officialMallUrl !== url) await channelPriceRecordRepository.unlinkOfficialMall(dealId);
    await prisma.deal.update({ where: { id: dealId }, data: { officialMallUrl: url } });
  },

  async unlinkOfficialMall(dealId: string): Promise<void> {
    const prisma = getPrisma();
    await prisma.$transaction([
      prisma.deal.update({ where: { id: dealId }, data: { officialMallUrl: null } }),
      prisma.channelPriceRecord.deleteMany({ where: { dealId, source: "OFFICIAL" } }),
    ]);
  },

  /** 지금 최저가 점검 기간에 든 판매 조건 중 공식몰 주소가 연결된 것. */
  async findOfficialMallTargets(now: Date): Promise<Array<{ dealId: string; url: string }>> {
    const { deal, campaign } = buildMonitorWindowWhere(now);
    const rows = await getPrisma().campaignDeal.findMany({
      where: { deal: { ...deal, officialMallUrl: { not: null } }, campaign },
      select: { dealId: true, deal: { select: { officialMallUrl: true } } },
    });
    return [...new Map(rows.map((row) => [row.dealId, { dealId: row.dealId, url: row.deal.officialMallUrl! }])).values()];
  },
};
