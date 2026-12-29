import { connection, NextResponse } from "next/server";
import { requireAuth } from "@/lib/api-auth";
import type { CampaignRow } from "@/lib/crm-types";
import { toKstYmd } from "@/lib/date-utils";
import { buildPartnerActivity, type PartnerActivityResponse } from "@/lib/partner-activity";
import { getPrisma } from "@/lib/prisma";
import { sellerDisplayName } from "@/lib/seller-display-name";
import { SETTLEMENT_STAGE_STATUSES } from "@/lib/settlement-stage";

const ymd = (date: Date | null) => (date ? toKstYmd(date) : null);

/** 묶음 캠페인이면 이 값들은 묶음이 정본이다(CG-1) — 비어 있어도 멤버의 낡은 값으로 돌아가지 않는다. */
const EVENT_FIELDS = {
  expectedDepositDate: true,
  expectedPayoutDate: true,
  expectedSupplierPayoutDate: true,
  isDepositReceived: true,
  isPayoutCompleted: true,
  isSupplierPayoutCompleted: true,
  supplierInvoiceIssuedAt: true,
  sellerInvoiceIssuedAt: true,
} as const;

/**
 * 거래처별 진행 중인 판매·남은 정산(읽기 전용, 금액 없음).
 *
 * 거래처 목록의 서버 캐시는 캠페인 쓰기와 일부러 묶지 않았다(cache-policy.ts `partners`) — 그래서 따로 읽는다.
 */
export async function GET() {
  await connection();
  const auth = await requireAuth();
  if (!auth.authenticated) return auth.response;

  try {
    const rows = await getPrisma().salesCampaign.findMany({
      where: { status: { in: ["ACTIVE", "CLOSED", ...SETTLEMENT_STAGE_STATUSES] } },
      orderBy: { id: "asc" },
      select: {
        id: true,
        groupId: true,
        roundNumber: true,
        status: true,
        salesChannel: true,
        sellerTaxType: true,
        endDate: true,
        ...EVENT_FIELDS,
        group: { select: { name: true, ...EVENT_FIELDS } },
        deal: { select: { dealName: true, partnerId: true } },
        seller: { select: { name: true, alias: true, agencyId: true, agency: { select: { businessNumber: true } } } },
      },
    });

    const partners = buildPartnerActivity(
      rows.map((row) => {
        const owner = row.group ?? row;
        return {
          id: row.id,
          groupId: row.groupId,
          groupName: row.group?.name ?? null,
          status: row.status,
          dealName: row.deal.dealName,
          sellerName: sellerDisplayName(row.seller),
          roundNumber: row.roundNumber,
          endDate: toKstYmd(row.endDate),
          supplierPartnerId: row.deal.partnerId,
          sellerPartnerId: row.seller.agencyId,
          salesChannel: row.salesChannel as CampaignRow["salesChannel"],
          sellerTaxType: row.sellerTaxType,
          sellerCompanyBusinessNumber: row.seller.agency?.businessNumber ?? null,
          expectedDepositDate: ymd(owner.expectedDepositDate),
          expectedPayoutDate: ymd(owner.expectedPayoutDate),
          expectedSupplierPayoutDate: ymd(owner.expectedSupplierPayoutDate),
          isDepositReceived: owner.isDepositReceived,
          isPayoutCompleted: owner.isPayoutCompleted,
          isSupplierPayoutCompleted: owner.isSupplierPayoutCompleted,
          supplierInvoiceIssuedAt: ymd(owner.supplierInvoiceIssuedAt),
          sellerInvoiceIssuedAt: ymd(owner.sellerInvoiceIssuedAt),
        };
      }),
      SETTLEMENT_STAGE_STATUSES,
      new Date(),
    );
    return NextResponse.json({ partners } satisfies PartnerActivityResponse);
  } catch (error) {
    console.error("[GET /api/partners/activity] Error:", error);
    return NextResponse.json({ error: "거래 현황을 불러오지 못했습니다." }, { status: 500 });
  }
}
