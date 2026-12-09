import { describe, expect, it } from "vitest";
import { getSettlementProgress, type SettlementProgressInput } from "../settlement-progress";

const base: SettlementProgressInput = {
  salesChannel: "OWN_MALL",
  sellerTaxType: null,
  sellerCompanyBusinessNumber: "123-45-67890",
  supplierInvoiceIssuedAt: null,
  sellerInvoiceIssuedAt: null,
  isDepositReceived: false,
  isPayoutCompleted: false,
  isSupplierPayoutCompleted: false,
};

describe("getSettlementProgress — 정산진행 단계 자동 판정", () => {
  it("자사몰: 계산서 두 장 수취 → 공급사·셀러 지급 순서, 아무것도 안 됐으면 첫 단계가 다음", () => {
    const progress = getSettlementProgress(base);
    expect(progress.steps.map((s) => s.label)).toEqual([
      "공급사 계산서 수취",
      "셀러 계산서 수취",
      "공급사 지급",
      "셀러 지급",
    ]);
    expect(progress.doneCount).toBe(0);
    expect(progress.next?.label).toBe("공급사 계산서 수취");
  });

  it("브랜드몰: 공급사 발행·셀러 수취 + 공급사 입금·셀러 지급", () => {
    const progress = getSettlementProgress({ ...base, salesChannel: "BRAND_MALL" });
    expect(progress.steps.map((s) => s.label)).toEqual([
      "공급사 계산서 발행",
      "셀러 계산서 수취",
      "공급사 입금",
      "셀러 지급",
    ]);
  });

  it("셀러몰: 공급사 수취·셀러 발행 + 셀러 입금·공급사 지급", () => {
    const progress = getSettlementProgress({ ...base, salesChannel: "SELLER_MALL" });
    expect(progress.steps.map((s) => s.label)).toEqual([
      "공급사 계산서 수취",
      "셀러 계산서 발행",
      "셀러 입금",
      "공급사 지급",
    ]);
  });

  it("기록된 날짜·완료 표시로 완료를 판정하고 다음 단계를 넘긴다", () => {
    const progress = getSettlementProgress({
      ...base,
      supplierInvoiceIssuedAt: "2026-07-01",
      sellerInvoiceIssuedAt: "2026-07-02",
      isSupplierPayoutCompleted: true,
    });
    expect(progress.doneCount).toBe(3);
    expect(progress.next?.label).toBe("셀러 지급");
  });

  it("모두 기록되면 다음 단계가 없다", () => {
    const progress = getSettlementProgress({
      ...base,
      supplierInvoiceIssuedAt: "2026-07-01",
      sellerInvoiceIssuedAt: "2026-07-02",
      isSupplierPayoutCompleted: true,
      isPayoutCompleted: true,
    });
    expect(progress.next).toBeNull();
    expect(progress.doneCount).toBe(progress.totalCount);
  });

  it("개인 셀러는 셀러 계산서 단계가 빠지지만 셀러 지급은 남는다", () => {
    const progress = getSettlementProgress({ ...base, sellerTaxType: "INDIVIDUAL", sellerCompanyBusinessNumber: null });
    const labels = progress.steps.map((s) => s.label);
    expect(labels).not.toContain("셀러 계산서 수취");
    expect(labels).toContain("셀러 지급");
  });
});
