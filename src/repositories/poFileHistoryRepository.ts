import { prisma } from '@/lib/order-converter/prisma';
import {
  PO_FILE_ISSUED_ACTION,
  PO_FILE_LOOKBACK_DAYS,
  readIssuedOrderIds,
  type IssuedPoFile,
} from '@/lib/order-converter/po-file-history';

// 「주문확인」으로 내려받은 발주서에 어떤 상품주문이 실렸는지의 기록(판정은 po-file-history.ts).
// OrderActionLog 에 서버가 직접 남긴다 — 화면이 보내는 버튼 기록은 유실될 수 있다. 작업 기록 패널에는
// 보이지 않는다(action-log GET 이 버튼 기록만 읽는다).

const DAY_MS = 86_400_000;

export const poFileHistoryRepository = {
  async listRecent(campaignId: string, nowMs: number): Promise<IssuedPoFile[]> {
    const rows = await prisma.orderActionLog.findMany({
      where: {
        campaignId,
        action: PO_FILE_ISSUED_ACTION,
        createdAt: { gte: new Date(nowMs - PO_FILE_LOOKBACK_DAYS * DAY_MS) },
      },
      select: { createdAt: true, details: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => ({ issuedAt: row.createdAt, productOrderIds: readIssuedOrderIds(row.details) }));
  },

  async record(campaign: { id: string; name: string }, productOrderIds: string[]): Promise<void> {
    await prisma.orderActionLog.create({
      data: {
        campaignId: campaign.id,
        campaignName: campaign.name,
        action: PO_FILE_ISSUED_ACTION,
        status: 'OK',
        successCount: productOrderIds.length,
        details: { productOrderIds },
      },
    });
  },
};
