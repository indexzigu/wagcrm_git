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
  // `invoiceInfo` 의 다른 이름이다(`resolveSettlementStates`).
  "notesFromImport",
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

/** 정산 금액을 다시 계산하게 만드는 칸 — 매출을 적는 정산 대기까지는 operator 의 일이고, 정산이 시작되면 잠긴다. */
export const LOCKED_ONCE_SETTLING_FIELDS = [
  "startDate",
  "endDate",
  "returnPeriodEndDate",
  "sellerTaxType",
  "actualSales",
  "operatingExpense",
  "miscExpense",
  "quantity",
  "itemCount",
  "campaignDeals",
  "totalMarginRate",
  "sellerMarginRate",
  "netMarginRate",
  "isManualMargin",
  "salesChannel",
  "dealId",
  "sellerId",
] as const satisfies readonly (keyof CampaignPatchData)[];

/** 조합 캠페인은 이 칸을 형제에게도 쓴다(`fanOutMemberSchedule`·`propagateGroupStatus`). */
const GROUP_SHARED_FIELDS = ["status", "startDate", "endDate", "returnPeriodEndDate"] as const satisfies readonly (keyof CampaignPatchData)[];

const SETTLING: CampaignStatus = "SETTLEMENT_IN_PROGRESS";
const FINISHED: CampaignStatus = "COMPLETED";

/** 정산이 시작돼 operator 에게 금액과 단계가 잠긴 상태인가. */
export const isSettlementLocked = (status: string) => status === SETTLING || status === FINISHED;

/** 막히면 화면에 그대로 보여줄 문구, 괜찮으면 null. */
export function campaignPatchLimit(
  role: UserRole | string | undefined,
  data: CampaignPatchData,
  currentStatus: string,
): string | null {
  if (role !== "operator") return null;
  if (currentStatus === FINISHED) return "정산이 끝난 캠페인은 관리자만 고칠 수 있습니다.";
  if (data.status === FINISHED) return "정산 완료 처리는 관리자만 할 수 있습니다.";
  // 단계를 되돌리면 잠긴 금액이 다시 열리므로 상태도 함께 잠근다.
  if (
    currentStatus === SETTLING &&
    ((data.status !== undefined && data.status !== SETTLING) || LOCKED_ONCE_SETTLING_FIELDS.some((field) => data[field] !== undefined))
  ) {
    return "정산 중인 캠페인의 금액과 단계는 관리자만 바꿀 수 있습니다.";
  }
  return ADMIN_ONLY_CAMPAIGN_FIELDS.some((field) => data[field] !== undefined)
    ? "정산 금액과 입금·지급 처리는 관리자만 고칠 수 있습니다."
    : null;
}

/** 조합 캠페인의 일정·상태 수정이 정산 중이거나 끝난 형제까지 바꾸는지 본다. */
export function groupSiblingLimit(
  role: UserRole | string | undefined,
  data: CampaignPatchData,
  siblingStatuses: readonly string[],
): string | null {
  const shared = Object.fromEntries(GROUP_SHARED_FIELDS.filter((field) => data[field] !== undefined).map((field) => [field, data[field]]));
  if (role !== "operator" || Object.keys(shared).length === 0) return null;
  const limited = siblingStatuses.some((status) => campaignPatchLimit(role, shared as CampaignPatchData, status) !== null);
  return limited ? "조합에 정산 중이거나 정산이 끝난 캠페인이 있어 관리자만 바꿀 수 있습니다." : null;
}

export function campaignCreateLimit(role: UserRole | undefined, status: string): string | null {
  return role === "operator" && isSettlementLocked(status) ? "정산 단계로 바로 등록하는 것은 관리자만 할 수 있습니다." : null;
}

/** 묶거나 풀면 입금·지급·계산서 기록의 주인이 바뀐다(그룹이 있으면 그룹 행이 정본). */
type SettlementMarks = {
  isDepositReceived: boolean;
  isPayoutCompleted: boolean;
  isSupplierPayoutCompleted: boolean;
  supplierInvoiceIssuedAt: Date | null;
  sellerInvoiceIssuedAt: Date | null;
  accountingCompletedAt: Date | null;
  expectedDepositDate: Date | null;
  expectedPayoutDate: Date | null;
  expectedSupplierPayoutDate: Date | null;
  /** 그룹 행의 계산서 정보. 그룹이 없어지면 함께 사라진다. */
  invoiceInfo?: string | null;
};

export function groupMembershipLimit(
  role: UserRole | undefined,
  campaigns: readonly (SettlementMarks & { status: string; group: SettlementMarks | null })[],
): string | null {
  if (role !== "operator") return null;
  const hasMarks = (row: SettlementMarks) =>
    row.isDepositReceived ||
    row.isPayoutCompleted ||
    row.isSupplierPayoutCompleted ||
    Boolean(row.supplierInvoiceIssuedAt || row.sellerInvoiceIssuedAt || row.accountingCompletedAt) ||
    Boolean(row.expectedDepositDate || row.expectedPayoutDate || row.expectedSupplierPayoutDate || row.invoiceInfo);
  return campaigns.some(
    (row) => isSettlementLocked(row.status) || hasMarks(row) || (row.group !== null && hasMarks(row.group)),
  )
    ? "정산이 시작된 캠페인은 관리자만 묶거나 풀 수 있습니다."
    : null;
}

/** 보는 것까지 관리자 전용인 셀러 신원 칸. */
export const SELLER_IDENTITY_FIELDS = ["realName", "residentNumber"] as const;

export function sellerPatchLimit(role: UserRole | undefined, data: UpdateSellerInput): string | null {
  return role === "operator" && (data.residentNumber !== undefined || data.accountNumber !== undefined || data.realName !== undefined)
    ? "실명·주민등록번호·정산 계좌는 관리자만 고칠 수 있습니다."
    : null;
}

/** 비어 있는 계좌를 채우는 것은 거래처 등록의 일부라 열어 둔다. 이미 받을 계좌가 정해져 있으면 막는다. */
export function partnerAccountLimit(
  role: UserRole | undefined,
  next: string | null | undefined,
  current: { bankAccount: string | null; hasSellerAccount: boolean; hasSettling: boolean } | null,
): string | null {
  if (role !== "operator" || !current || next === undefined || (next || null) === (current.bankAccount || null)) return null;
  if (current.bankAccount) return "이미 적힌 계좌번호는 관리자만 바꿀 수 있습니다.";
  return current.hasSellerAccount || current.hasSettling
    ? "정산이 시작됐거나 셀러 계좌가 적힌 거래처의 계좌는 관리자만 넣을 수 있습니다."
    : null;
}

/** 소속 거래처의 사업자번호는 셀러의 세금 처리(원천징수·계산서)를 가른다. 정산이 시작된 뒤에는 막는다. */
export function partnerBusinessNumberLimit(
  role: UserRole | undefined,
  next: string | null | undefined,
  current: { businessNumber: string | null; hasSettling: boolean } | null,
): string | null {
  return role === "operator" && current?.hasSettling && next !== undefined && (next || null) !== (current.businessNumber || null)
    ? "정산이 시작된 캠페인이 있는 거래처의 사업자번호는 관리자만 바꿀 수 있습니다."
    : null;
}

export function sellerCreateLimit(role: UserRole | undefined, data: { residentNumber?: string; accountNumber?: string }): string | null {
  return role === "operator" && (data.residentNumber || data.accountNumber)
    ? "주민등록번호와 정산 계좌는 관리자만 넣을 수 있습니다."
    : null;
}

/** 판매가 끝나 정산에 들어간 캠페인의 근거 자료(주문 파일)를 갈아 끼우지 못하게 한다. */
export function settledCampaignLimit(role: UserRole | undefined, status: string): string | null {
  return role === "operator" && isSettlementLocked(status) ? "정산이 시작된 캠페인의 주문 파일은 관리자만 바꿀 수 있습니다." : null;
}

/** 셀러의 소속 거래처를 바꾸면 돈 받을 계좌가 바뀐다. 계좌가 적혀 있으면 막는다. */
export function sellerPartnerLimit(
  role: UserRole | undefined,
  nextPartnerId: string | null | undefined,
  current: { agencyId: string | null; accountNumber: string | null; agency: { bankAccount: string | null } | null; hasSettling: boolean } | null,
): string | null {
  if (role !== "operator" || !current || nextPartnerId === undefined || (nextPartnerId || null) === current.agencyId) return null;
  return current.agency?.bankAccount || current.accountNumber || current.hasSettling
    ? "정산이 시작됐거나 정산 계좌가 적힌 셀러의 거래처 연결은 관리자만 바꿀 수 있습니다."
    : null;
}

/** 거래처를 바꾸면 공급 대금을 받을 계좌가 바뀐다. 정산이 시작된 캠페인이 하나라도 쓰는 판매 조건이면 막는다. */
export function dealPartnerLimit(
  role: UserRole | undefined,
  nextPartnerId: string | null | undefined,
  current: { partnerId: string | null; campaigns: readonly { status: string }[] } | null,
): string | null {
  if (role !== "operator" || !current || nextPartnerId === undefined || (nextPartnerId || null) === current.partnerId) return null;
  return current.campaigns.some((campaign) => isSettlementLocked(campaign.status))
    ? "정산이 시작된 캠페인이 있는 판매 조건의 거래처는 관리자만 바꿀 수 있습니다."
    : null;
}

/** 정산 단계 점검표는 계산서 발행일을 함께 바꾼다(`setChecklistItemChecked`). 항목·옮길 단계·캠페인의 상태를 함께 넘긴다. */
export function checklistLimit(role: UserRole | undefined, ...statuses: (string | undefined)[]): string | null {
  return role === "operator" && statuses.some((status) => status !== undefined && isSettlementLocked(status)) ? ADMIN_ONLY_MESSAGE : null;
}
