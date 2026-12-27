/** `operator-limits.ts` 의 판정에 필요한 현재 값을 읽어 403 응답까지 만드는 서버 쪽 절반. 막히지 않으면 null. */
import { NextResponse } from "next/server";
import { ADMIN_ONLY_REASON, type UserRole } from "@/lib/auth-roles";
import { campaignPatchLimit, dealPartnerLimit, groupMembershipLimit, partnerAccountLimit, partnerBusinessNumberLimit, sellerPartnerLimit, settledCampaignLimit } from "@/lib/operator-limits";
import { getPrisma } from "@/lib/prisma";

const MARKS = {
  isDepositReceived: true,
  isPayoutCompleted: true,
  isSupplierPayoutCompleted: true,
  supplierInvoiceIssuedAt: true,
  sellerInvoiceIssuedAt: true,
  accountingCompletedAt: true,
  expectedDepositDate: true,
  expectedPayoutDate: true,
  expectedSupplierPayoutDate: true,
} as const;

export function adminOnlyResponse(limit: string | null): NextResponse | null {
  return limit ? NextResponse.json({ error: limit, reason: ADMIN_ONLY_REASON }, { status: 403 }) : null;
}

/** 그룹을 만들거나 멤버를 넣고 빼고 해체하기 전 — 그룹의 멤버와 새로 넣을 캠페인을 모두 본다. */
export async function denyGroupMembership(
  role: UserRole | undefined,
  { groupId, campaignIds = [] }: { groupId?: string; campaignIds?: string[] },
): Promise<NextResponse | null> {
  if (role !== "operator") return null;
  const campaigns = await getPrisma().salesCampaign.findMany({
    where: { OR: [{ id: { in: campaignIds } }, ...(groupId ? [{ groupId }] : [])] },
    select: { status: true, ...MARKS, group: { select: { ...MARKS, invoiceInfo: true } } },
  });
  return adminOnlyResponse(groupMembershipLimit(role, campaigns));
}

export async function denyCampaignRelink(role: UserRole | undefined, id: string, dealId: string): Promise<NextResponse | null> {
  if (role !== "operator") return null;
  const campaign = await getPrisma().salesCampaign.findUnique({ where: { id }, select: { status: true } });
  return adminOnlyResponse(campaign && campaignPatchLimit(role, { dealId }, campaign.status));
}

export async function denyOrderFileReplace(role: UserRole | undefined, id: string): Promise<NextResponse | null> {
  if (role !== "operator") return null;
  const campaign = await getPrisma().salesCampaign.findUnique({ where: { id }, select: { status: true } });
  return adminOnlyResponse(campaign && settledCampaignLimit(role, campaign.status));
}

const SETTLING = { status: { in: ["SETTLEMENT_IN_PROGRESS", "COMPLETED"] } };

export async function denyPartnerPayeeChange(
  role: UserRole | undefined,
  id: string,
  { bankAccount, businessNumber }: { bankAccount?: string | null; businessNumber?: string | null },
): Promise<NextResponse | null> {
  if (role !== "operator" || (bankAccount === undefined && businessNumber === undefined)) return null;
  const prisma = getPrisma();
  const [partner, sellerWithAccount, settling] = await Promise.all([
    prisma.partner.findUnique({ where: { id }, select: { bankAccount: true, businessNumber: true } }),
    prisma.seller.findFirst({ where: { agencyId: id, accountNumber: { not: null }, NOT: { accountNumber: "" } }, select: { id: true } }),
    prisma.salesCampaign.findFirst({
      where: {
        ...SETTLING,
        OR: [{ seller: { agencyId: id } }, { deal: { partnerId: id } }, { campaignDeals: { some: { deal: { partnerId: id } } } }],
      },
      select: { id: true },
    }),
  ]);
  return adminOnlyResponse(
    partnerAccountLimit(
      role,
      bankAccount,
      partner && { bankAccount: partner.bankAccount, hasSellerAccount: sellerWithAccount !== null, hasSettling: settling !== null },
    ) ?? partnerBusinessNumberLimit(role, businessNumber, partner && { businessNumber: partner.businessNumber, hasSettling: settling !== null }),
  );
}

/** 사업자등록증을 읽으면 사업자번호가 무엇으로 바뀔지 미리 알 수 없어, 정산이 시작된 거래처면 통째로 막는다. */
export async function denyPartnerLicenseUpload(role: UserRole | undefined, id: string): Promise<NextResponse | null> {
  return denyPartnerPayeeChange(role, id, { businessNumber: "읽기 전" });
}

export async function denyDealPartnerChange(
  role: UserRole | undefined,
  dealId: string,
  partnerId: string | null | undefined,
): Promise<NextResponse | null> {
  if (role !== "operator" || partnerId === undefined) return null;
  const [deal, viaItems] = await Promise.all([
    getPrisma().deal.findUnique({ where: { id: dealId }, select: { partnerId: true, campaigns: { where: SETTLING, select: { status: true }, take: 1 } } }),
    getPrisma().salesCampaign.findMany({ where: { ...SETTLING, campaignDeals: { some: { dealId } } }, select: { status: true }, take: 1 }),
  ]);
  return adminOnlyResponse(dealPartnerLimit(role, partnerId, deal && { ...deal, campaigns: [...deal.campaigns, ...viaItems] }));
}

export async function denySellerPartnerChange(
  role: UserRole | undefined,
  sellerId: string,
  partnerId: string | null | undefined,
): Promise<NextResponse | null> {
  if (role !== "operator" || partnerId === undefined) return null;
  const seller = await getPrisma().seller.findUnique({
    where: { id: sellerId },
    select: {
      agencyId: true,
      accountNumber: true,
      agency: { select: { bankAccount: true } },
      campaigns: { where: SETTLING, select: { id: true }, take: 1 },
    },
  });
  return adminOnlyResponse(sellerPartnerLimit(role, partnerId, seller && { ...seller, hasSettling: seller.campaigns.length > 0 }));
}
