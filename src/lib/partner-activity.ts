import type { CampaignRow } from "@/lib/crm-types";
import { getSettlementProgress, type SettlementProgressInput } from "@/lib/settlement-progress";
import { foldByGroup, foldedUnitLabel, isOverdueKst } from "@/lib/settlement-stage";
import { resolveCampaignInvoiceSlots, resolveCampaignMoneySlots } from "@/lib/tax-filing-board";

/**
 * 거래처 화면이 보여 줄 「지금 걸려 있는 일」 — 진행 중인 판매와 남은 정산(순수 로직, 읽기 전용).
 *
 * 정산 단계·완료 판정은 정산 관리와 같은 `getSettlementProgress` 를 쓰고 여기서 새로 정하지 않는다.
 * 다른 점은 하나다: 상대가 **이 거래처인 단계만** 남긴다. 공급사와 통화할 때 셀러 지급이 남은 것은 볼 일이 아니다.
 */
export type PartnerActivityCampaign = SettlementProgressInput &
  Pick<CampaignRow, "expectedDepositDate" | "expectedPayoutDate" | "expectedSupplierPayoutDate"> & {
    id: string;
    groupId: string | null;
    groupName: string | null;
    status: string;
    dealName: string;
    sellerName: string;
    roundNumber: number | null;
    endDate: string;
    /** 상품을 대는 거래처. */
    supplierPartnerId: string | null;
    /** 셀러의 소속사. */
    sellerPartnerId: string | null;
  };

export type PartnerSale = {
  campaignId: string;
  dealName: string;
  sellerName: string;
  status: "ACTIVE" | "CLOSED";
  endDate: string;
};

export type PartnerSettlement = {
  campaignId: string;
  dealName: string;
  sellerName: string;
  /** 다음에 할 단계(「공급사 계산서 수취」). */
  step: string;
  /** 대금 단계의 예정일. 계산서 단계나 날짜를 안 넣은 대금은 null. */
  dueDate: string | null;
  overdue: boolean;
};

export type PartnerActivity = { sales: PartnerSale[]; settlements: PartnerSettlement[] };
export type PartnerActivityResponse = { partners: Record<string, PartnerActivity> };

type Side = "SUPPLIER" | "SELLER";

const withRound = (c: PartnerActivityCampaign) =>
  c.roundNumber != null ? `${c.sellerName} ${c.roundNumber}차` : c.sellerName;

function nextStepFor(campaign: PartnerActivityCampaign, side: Side, now: Date) {
  const invoices = new Map(resolveCampaignInvoiceSlots(campaign).map((slot) => [slot.field as string, slot]));
  const moneys = new Map(resolveCampaignMoneySlots(campaign.salesChannel).map((slot) => [slot.key as string, slot]));
  const left = getSettlementProgress(campaign).steps.filter(
    (s) => !s.done && (invoices.get(s.key) ?? moneys.get(s.key))?.counterpart === side,
  );
  if (left.length === 0) return null;
  // 날짜가 지난 입금·지급은 앞 단계(계산서)가 비어 있어도 먼저 보인다 — 「미완료」 뒤에 숨지 않게.
  const isLate = (key: string) => {
    const field = moneys.get(key)?.expectedField;
    return field != null && isOverdueKst(campaign[field], now);
  };
  const step = left.find((s) => isLate(s.key)) ?? left[0];
  const money = moneys.get(step.key);
  return { label: step.label, dueDate: money ? campaign[money.expectedField] ?? null : null };
}

/** 이 갈래의 상대 거래처별로 모은다 — 공급사는 상품을 댄 곳, 셀러 쪽은 셀러의 소속사. */
function byPartner(rows: PartnerActivityCampaign[], side: Side): Map<string, PartnerActivityCampaign[]> {
  const result = new Map<string, PartnerActivityCampaign[]>();
  for (const c of rows) {
    const partnerId = side === "SUPPLIER" ? c.supplierPartnerId : c.sellerPartnerId;
    if (partnerId) result.set(partnerId, [...(result.get(partnerId) ?? []), c]);
  }
  return result;
}

export function buildPartnerActivity(
  campaigns: PartnerActivityCampaign[],
  settlementStatuses: readonly string[],
  now: Date,
): Record<string, PartnerActivity> {
  const partners: Record<string, PartnerActivity> = {};
  const of = (id: string) => (partners[id] ??= { sales: [], settlements: [] });

  for (const side of ["SUPPLIER", "SELLER"] as const) {
    for (const [partnerId, rows] of byPartner(campaigns, side)) {
      for (const status of ["ACTIVE", "CLOSED"] as const) {
        for (const unit of foldByGroup(rows.filter((c) => c.status === status))) {
          const sales = of(partnerId).sales;
          // 공급사와 소속사가 같은 거래처면 한 번만 센다.
          if (sales.some((sale) => sale.campaignId === unit[0].id)) continue;
          sales.push({
            campaignId: unit[0].id,
            dealName: foldedUnitLabel(unit.map((c) => c.dealName), unit[0].groupName),
            sellerName: withRound(unit[0]),
            status,
            endDate: unit[0].endDate,
          });
        }
      }
    }
  }

  const settling = campaigns.filter((c) => settlementStatuses.includes(c.status));
  for (const side of ["SUPPLIER", "SELLER"] as const) {
    for (const [partnerId, rows] of byPartner(settling, side)) {
      // 묶어 정산하는 캠페인은 한 건으로 센다(정산 표면 공통 규칙).
      for (const unit of foldByGroup(rows)) {
        // 묶음 안에 채널이 섞이면 단계 구성이 다르다 — 남은 단계가 있는 첫 캠페인을 쓴다.
        const steps = unit.map((c) => nextStepFor(c, side, now)).filter((step) => step != null);
        const next = steps.find((step) => isOverdueKst(step.dueDate, now)) ?? steps[0];
        if (!next) continue;
        of(partnerId).settlements.push({
          campaignId: unit[0].id,
          dealName: foldedUnitLabel(unit.map((c) => c.dealName), unit[0].groupName),
          sellerName: withRound(unit[0]),
          step: next.label,
          dueDate: next.dueDate,
          overdue: isOverdueKst(next.dueDate, now),
        });
      }
    }
  }

  for (const activity of Object.values(partners)) {
    activity.sales.sort((a, b) => a.endDate.localeCompare(b.endDate));
    // 날짜가 지난 것, 날짜 없는 할 일(계산서), 예정일 순.
    activity.settlements.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));
  }
  return partners;
}
