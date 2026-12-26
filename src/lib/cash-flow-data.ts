import { toKstYmd } from "@/lib/date-utils";
import { numberFromDecimal } from "@/lib/campaign-row";
import { buildCashFlowPlan, sumNaverIncome, type CashFlowPlan, type NaverIncome } from "@/lib/cash-flow-plan";
import { SETTLEMENT_CAMPAIGN_SELECT, toMobileSettlementCampaign } from "@/lib/mobile-settlement-data";
import { getPrisma } from "@/lib/prisma";
import { PRE_SETTLEMENT_SALE_STATUSES, SETTLEMENT_STAGE_STATUSES } from "@/lib/settlement-stage";
import { cashBalanceRepository } from "@/repositories/cashBalanceRepository";

export type CashBalance = { amount: number; asOf: string };
export type CashFlowPageData = { today: string; balance: CashBalance | null; plan: CashFlowPlan };

async function loadNaverIncome(today: string): Promise<NaverIncome[]> {
  const prisma = getPrisma();
  const kind = { productOrderId: true, productOrderType: true, settleType: true } as const;
  const pending = await prisma.naverSettlementCase.findMany({
    where: { settled: false, settleExpectDate: { gte: new Date(`${today}T00:00:00+09:00`) } },
    select: { ...kind, settleExpectDate: true, settleExpectAmount: true },
  });
  if (pending.length === 0) return [];
  const settled = await prisma.naverSettlementCase.findMany({
    where: { settled: true, productOrderId: { in: [...new Set(pending.map((row) => row.productOrderId))] } },
    select: kind,
  });
  return sumNaverIncome(pending, settled);
}

export async function getCashFlowPageData(now: Date): Promise<CashFlowPageData> {
  const today = toKstYmd(now);
  const [rows, naverIncome, balance] = await Promise.all([
    getPrisma().salesCampaign.findMany({
      where: { status: { in: [...PRE_SETTLEMENT_SALE_STATUSES, ...SETTLEMENT_STAGE_STATUSES] } },
      select: { ...SETTLEMENT_CAMPAIGN_SELECT, isManualSellerExpense: true, isManualSettlementSales: true },
      // 묶음의 대표는 첫 멤버다 — 저장할 때마다 바뀌지 않는 순서여야 한다.
      orderBy: [{ startDate: "asc" }, { id: "asc" }],
    }),
    loadNaverIncome(today),
    cashBalanceRepository.findLatest(),
  ]);
  const campaigns = rows.map((row) => ({
    ...toMobileSettlementCampaign(row),
    isManualSellerExpense: row.isManualSellerExpense,
    isManualSettlementSales: row.isManualSettlementSales,
  }));
  const amount = balance ? numberFromDecimal(balance.amount) : null;
  return {
    today,
    balance: balance && amount != null ? { amount, asOf: balance.asOf.toISOString() } : null,
    plan: buildCashFlowPlan({ campaigns, naverIncome, balance: amount, today }),
  };
}
