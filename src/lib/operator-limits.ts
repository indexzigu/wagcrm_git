/**
 * operator 에게 남기지 않는 수정 — 라우트는 열려 있지만 칸에 따라 관리자만 고칠 수 있는 것들.
 * 라우트 단위 경계는 `operator-routes.ts` 다. **순수 모듈**(화면도 같은 목록으로 입구를 숨긴다).
 */
import { ADMIN_ONLY_MESSAGE, type UserRole } from "@/lib/auth-roles";
import type { CampaignStatus } from "@/lib/crm-types";
import type { CampaignPatchData } from "@/services/campaignPatchService";
import type { UpdateSellerInput } from "@/lib/validations/seller";

/** 돈이 오간 사실과 정산 금액·날짜·계산서 — 정산 관리에서만 고치는 칸이다. */
export const ADMIN_ONLY_CAMPAIGN_FIELDS = [
  "isDepositReceived",
  "depositReceivedAt",
  "isPayoutCompleted",
  "payoutCompletedAt",
  "isSupplierPayoutCompleted",
  "supplierPayoutCompletedAt",
  "expectedDepositDate",
  "expectedPayoutDate",
  "expectedSupplierPayoutDate",
  "supplierInvoiceIssuedAt",
  "sellerInvoiceIssuedAt",
  "invoiceInfo",
  "accountingCompletedAt",
  "isManualSettlementSales",
  "isManualSellerExpense",
  "isManualTaxExpense",
  "settlementSales",
  "sellerExpense",
  "taxExpense",
  "settlementSupplyCost",
  "settlementGoodsCost",
  "sellerFeeBasisOverride",
  "settlementItems",
] as const satisfies readonly (keyof CampaignPatchData)[];

const FINISHED: CampaignStatus = "COMPLETED";

/** 막히면 화면에 그대로 보여줄 문구, 괜찮으면 null. */
export function campaignPatchLimit(
  role: UserRole | string | undefined,
  data: CampaignPatchData,
  currentStatus: string,
): string | null {
  if (role !== "operator") return null;
  if (currentStatus === FINISHED) return "정산이 끝난 캠페인은 관리자만 고칠 수 있습니다.";
  if (data.status === FINISHED) return "정산 완료 처리는 관리자만 할 수 있습니다.";
  return ADMIN_ONLY_CAMPAIGN_FIELDS.some((field) => data[field] !== undefined)
    ? "정산 금액과 입금·지급 처리는 관리자만 고칠 수 있습니다."
    : null;
}

export function sellerPatchLimit(role: UserRole | undefined, data: UpdateSellerInput): string | null {
  return role === "operator" && (data.residentNumber !== undefined || data.accountNumber !== undefined)
    ? "주민등록번호와 정산 계좌는 관리자만 고칠 수 있습니다."
    : null;
}

/** 비어 있는 계좌를 채우는 것은 거래처 등록의 일부라 열어 둔다. 적힌 계좌를 바꾸는 것만 막는다. */
export function partnerAccountLimit(
  role: UserRole | undefined,
  next: string | null | undefined,
  current: string | null | undefined,
): string | null {
  return role === "operator" && next !== undefined && current && next !== current
    ? "이미 적힌 계좌번호는 관리자만 바꿀 수 있습니다."
    : null;
}

/** 정산 단계 점검표는 계산서 발행일을 함께 바꾼다(`setChecklistItemChecked`). */
export function checklistLimit(role: UserRole | undefined, itemStatus: string): string | null {
  return role === "operator" && itemStatus === "SETTLEMENT_IN_PROGRESS" ? ADMIN_ONLY_MESSAGE : null;
}
