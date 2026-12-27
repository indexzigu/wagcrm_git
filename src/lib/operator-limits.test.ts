import { describe, expect, it } from "vitest";
import {
  ADMIN_ONLY_CAMPAIGN_FIELDS,
  LOCKED_ONCE_SETTLING_FIELDS,
  campaignCreateLimit,
  campaignPatchLimit,
  dealPartnerLimit,
  sellerCreateLimit,
  checklistLimit,
  groupMembershipLimit,
  groupSiblingLimit,
  partnerAccountLimit,
  partnerBusinessNumberLimit,
  sellerPartnerLimit,
  sellerPatchLimit,
  settledCampaignLimit,
} from "./operator-limits";

describe("campaignPatchLimit", () => {
  it("operator 는 일정·상태·메모 같은 진행 수정을 한다", () => {
    expect(campaignPatchLimit("operator", { status: "ACTIVE" }, "PROPOSED")).toBeNull();
    expect(campaignPatchLimit("operator", { status: "SETTLEMENT_WAIT" }, "ACTIVE")).toBeNull();
    expect(campaignPatchLimit("operator", { startDate: "2026-03-01", endDate: "2026-03-05" }, "ACTIVE")).toBeNull();
  });

  it("정산 칸은 하나라도 있으면 막힌다 — 비우는 것(null)도 수정이다", () => {
    for (const field of ADMIN_ONLY_CAMPAIGN_FIELDS) {
      expect(campaignPatchLimit("operator", { [field]: null }, "ACTIVE"), field).not.toBeNull();
    }
  });

  it("정산 완료로 넘기거나 끝난 캠페인을 고치는 것은 막힌다", () => {
    expect(campaignPatchLimit("operator", { status: "COMPLETED" }, "SETTLEMENT_IN_PROGRESS")).not.toBeNull();
    expect(campaignPatchLimit("operator", { startDate: "2026-03-01" }, "COMPLETED")).not.toBeNull();
  });

  it("정산이 시작되면 금액을 다시 계산하게 만드는 칸과 단계가 잠긴다", () => {
    for (const field of LOCKED_ONCE_SETTLING_FIELDS) {
      expect(campaignPatchLimit("operator", { [field]: null }, "SETTLEMENT_WAIT"), field).toBeNull();
      expect(campaignPatchLimit("operator", { [field]: null }, "SETTLEMENT_IN_PROGRESS"), field).not.toBeNull();
    }
    expect(campaignPatchLimit("operator", { status: "SETTLEMENT_WAIT" }, "SETTLEMENT_IN_PROGRESS")).not.toBeNull();
    expect(campaignPatchLimit("operator", { campaignName: "이름" }, "SETTLEMENT_IN_PROGRESS")).toBeNull();
  });

  it("처음부터 정산 완료로 만들 수 없다", () => {
    expect(campaignCreateLimit("operator", "COMPLETED")).not.toBeNull();
    expect(campaignCreateLimit("operator", "SETTLEMENT_IN_PROGRESS")).not.toBeNull();
    expect(settledCampaignLimit("operator", "COMPLETED")).not.toBeNull();
    expect(settledCampaignLimit("operator", "SETTLEMENT_WAIT")).toBeNull();
    expect(campaignCreateLimit("operator", "PROPOSAL")).toBeNull();
    expect(campaignCreateLimit("admin", "COMPLETED")).toBeNull();
  });

  it("관리자는 막히지 않는다", () => {
    expect(campaignPatchLimit("admin", { status: "COMPLETED", isPayoutCompleted: true }, "COMPLETED")).toBeNull();
  });
});

describe("조합 캠페인", () => {
  it("형제에게 번지는 수정은 형제가 끝났거나 정산 중이면 막힌다", () => {
    expect(groupSiblingLimit("operator", { status: "ACTIVE" }, ["COMPLETED"])).not.toBeNull();
    expect(groupSiblingLimit("operator", { endDate: "2026-03-05" }, ["ACTIVE", "COMPLETED"])).not.toBeNull();
    expect(groupSiblingLimit("operator", { returnPeriodEndDate: "2026-03-05" }, ["COMPLETED"])).not.toBeNull();
    expect(groupSiblingLimit("operator", { status: "ACTIVE" }, ["SETTLEMENT_IN_PROGRESS"])).not.toBeNull();
    expect(groupSiblingLimit("operator", { status: "ACTIVE" }, ["PROPOSAL"])).toBeNull();
    expect(groupSiblingLimit("operator", { campaignName: "이름" }, ["COMPLETED"])).toBeNull();
    expect(groupSiblingLimit("admin", { status: "ACTIVE" }, ["COMPLETED"])).toBeNull();
  });

  it("정산이 시작됐거나 입금·지급·계산서 기록이 있으면 묶거나 풀 수 없다", () => {
    const clean = {
      isDepositReceived: false, isPayoutCompleted: false, isSupplierPayoutCompleted: false,
      supplierInvoiceIssuedAt: null, sellerInvoiceIssuedAt: null, accountingCompletedAt: null,
      expectedDepositDate: null, expectedPayoutDate: null, expectedSupplierPayoutDate: null,
    };
    const row = { ...clean, status: "ACTIVE", group: null };
    expect(groupMembershipLimit("operator", [row, { ...row, group: clean }])).toBeNull();
    expect(groupMembershipLimit("operator", [row, { ...row, status: "COMPLETED" }])).not.toBeNull();
    expect(groupMembershipLimit("operator", [{ ...row, isPayoutCompleted: true }])).not.toBeNull();
    expect(groupMembershipLimit("operator", [{ ...row, group: { ...clean, isDepositReceived: true } }])).not.toBeNull();
    expect(groupMembershipLimit("operator", [{ ...row, group: { ...clean, supplierInvoiceIssuedAt: new Date(0) } }])).not.toBeNull();
    expect(groupMembershipLimit("operator", [{ ...row, group: { ...clean, expectedPayoutDate: new Date(0) } }])).not.toBeNull();
    expect(groupMembershipLimit("operator", [{ ...row, group: { ...clean, invoiceInfo: "{}" } }])).not.toBeNull();
    expect(groupMembershipLimit("admin", [{ ...row, status: "COMPLETED" }])).toBeNull();
  });
});

describe("계좌·주민등록번호·점검표", () => {
  it("정산이 시작된 캠페인이 쓰는 판매 조건은 거래처를 바꿀 수 없다", () => {
    const deal = { partnerId: "p1", campaigns: [{ status: "ACTIVE" }] };
    const settling = { partnerId: "p1", campaigns: [{ status: "SETTLEMENT_IN_PROGRESS" }] };
    expect(dealPartnerLimit("operator", "p2", deal)).toBeNull();
    expect(dealPartnerLimit("operator", "p2", settling)).not.toBeNull();
    expect(dealPartnerLimit("operator", null, settling)).not.toBeNull();
    expect(dealPartnerLimit("operator", "p1", settling)).toBeNull();
    expect(dealPartnerLimit("operator", undefined, settling)).toBeNull();
    expect(dealPartnerLimit("admin", "p2", settling)).toBeNull();
  });

  it("정산이 시작된 뒤에는 거래처 사업자번호를 바꿀 수 없다", () => {
    const partner = { businessNumber: null, hasSettling: true };
    expect(partnerBusinessNumberLimit("operator", "0000000000", partner)).not.toBeNull();
    expect(partnerBusinessNumberLimit("operator", "0000000000", { ...partner, hasSettling: false })).toBeNull();
    expect(partnerBusinessNumberLimit("operator", undefined, partner)).toBeNull();
    expect(partnerBusinessNumberLimit("admin", "0000000000", partner)).toBeNull();
  });

  it("셀러를 등록할 때도 주민등록번호는 관리자만 넣는다", () => {
    expect(sellerCreateLimit("operator", { residentNumber: "가짜" })).not.toBeNull();
    expect(sellerCreateLimit("operator", { accountNumber: "가상은행 1" })).not.toBeNull();
    expect(sellerCreateLimit("operator", {})).toBeNull();
    expect(sellerCreateLimit("admin", { residentNumber: "가짜" })).toBeNull();
  });

  it("계좌가 적힌 셀러의 거래처 연결은 관리자만 바꾼다", () => {
    const blank = { agencyId: null, accountNumber: null, agency: null, hasSettling: false };
    expect(sellerPartnerLimit("operator", "p2", { ...blank, hasSettling: true })).not.toBeNull();
    const linked = { agencyId: "p1", accountNumber: null, agency: { bankAccount: "가상은행 1" }, hasSettling: false };
    expect(sellerPartnerLimit("operator", "p2", blank)).toBeNull();
    expect(sellerPartnerLimit("operator", "p2", { ...blank, accountNumber: "가상은행 1" })).not.toBeNull();
    expect(sellerPartnerLimit("operator", "p2", linked)).not.toBeNull();
    expect(sellerPartnerLimit("operator", null, linked)).not.toBeNull();
    expect(sellerPartnerLimit("operator", "p1", linked)).toBeNull();
    expect(sellerPartnerLimit("admin", "p2", linked)).toBeNull();
  });

  it("셀러의 주민등록번호와 정산 계좌는 관리자만 고친다", () => {
    expect(sellerPatchLimit("operator", { residentNumber: "" })).not.toBeNull();
    expect(sellerPatchLimit("operator", { accountNumber: "가상은행 1" })).not.toBeNull();
    expect(sellerPatchLimit("operator", { name: "가상셀러" })).toBeNull();
    expect(sellerPatchLimit("admin", { residentNumber: "" })).toBeNull();
  });

  it("거래처 계좌는 비어 있을 때만 operator 가 채운다", () => {
    const blank = { bankAccount: null, hasSellerAccount: false, hasSettling: false };
    const filled = { ...blank, bankAccount: "가상은행 1" };
    expect(partnerAccountLimit("operator", "가상은행 1", blank)).toBeNull();
    expect(partnerAccountLimit("operator", "가상은행 1", { ...blank, hasSellerAccount: true })).not.toBeNull();
    expect(partnerAccountLimit("operator", "가상은행 1", { ...blank, hasSettling: true })).not.toBeNull();
    expect(partnerAccountLimit("operator", null, { ...blank, hasSettling: true })).toBeNull();
    expect(partnerAccountLimit("operator", "가상은행 1", filled)).toBeNull();
    expect(partnerAccountLimit("operator", undefined, filled)).toBeNull();
    expect(partnerAccountLimit("operator", "가상은행 2", filled)).not.toBeNull();
    expect(partnerAccountLimit("operator", null, filled)).not.toBeNull();
    expect(partnerAccountLimit("admin", "가상은행 2", filled)).toBeNull();
  });

  it("정산 단계 점검표는 관리자만 고친다", () => {
    expect(checklistLimit("operator", "SETTLEMENT_IN_PROGRESS")).not.toBeNull();
    expect(checklistLimit("operator", "ACTIVE", "COMPLETED")).not.toBeNull();
    expect(checklistLimit("operator", "ACTIVE", "ACTIVE", undefined)).toBeNull();
    expect(checklistLimit("admin", "SETTLEMENT_IN_PROGRESS")).toBeNull();
  });
});
