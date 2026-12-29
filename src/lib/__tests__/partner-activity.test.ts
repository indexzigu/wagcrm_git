import { describe, expect, it } from "vitest";
import { buildPartnerActivity, type PartnerActivityCampaign } from "../partner-activity";
import { SETTLEMENT_STAGE_STATUSES } from "../settlement-stage";

const NOW = new Date("2026-12-30T03:00:00Z");
const campaign = (over: Partial<PartnerActivityCampaign> = {}): PartnerActivityCampaign => ({
  id: "c1", groupId: null, groupName: null, status: "SETTLEMENT_WAIT", dealName: "유산균", sellerName: "하늘무드", roundNumber: 1,
  endDate: "2026-12-10", supplierPartnerId: "supplier", sellerPartnerId: "agency",
  // 셀러몰이 아닌 자사몰 — 공급사 지급·셀러 지급 두 갈래가 모두 있다.
  salesChannel: "OWN_MALL" as PartnerActivityCampaign["salesChannel"],
  sellerTaxType: "BUSINESS" as PartnerActivityCampaign["sellerTaxType"], sellerCompanyBusinessNumber: "1",
  expectedDepositDate: null, expectedPayoutDate: "2027-01-05", expectedSupplierPayoutDate: "2026-12-29",
  isDepositReceived: false, isPayoutCompleted: false, isSupplierPayoutCompleted: false,
  supplierInvoiceIssuedAt: null, sellerInvoiceIssuedAt: null, ...over,
});
const build = (rows: PartnerActivityCampaign[]) => buildPartnerActivity(rows, SETTLEMENT_STAGE_STATUSES, NOW);

describe("거래처별 걸려 있는 일", () => {
  it("상대가 그 거래처인 다음 단계만 남긴다", () => {
    const result = build([campaign({ expectedSupplierPayoutDate: "2027-01-03" })]);
    expect(result.supplier.settlements.map((s) => [s.step, s.dueDate])).toEqual([["공급사 계산서 수취", null]]);
    expect(result.agency.settlements.map((s) => s.step)).toEqual(["셀러 계산서 수취"]);
  });

  it("계산서를 받았으면 지급이 다음이고, 예정일이 지난 것은 어제까지다", () => {
    const received = { supplierInvoiceIssuedAt: "2026-12-20" };
    expect(build([campaign(received)]).supplier.settlements[0]).toMatchObject({ step: "공급사 지급", dueDate: "2026-12-29", overdue: true });
    expect(build([campaign({ ...received, expectedSupplierPayoutDate: "2026-12-30" })]).supplier.settlements[0].overdue).toBe(false);
  });

  it("그 거래처 몫이 끝났으면 셀러 몫이 남아도 공급사에는 뜨지 않는다", () => {
    const result = build([campaign({ supplierInvoiceIssuedAt: "2026-12-20", isSupplierPayoutCompleted: true })]);
    expect(result.supplier).toBeUndefined();
    expect(result.agency.settlements).toHaveLength(1);
  });

  it("묶어 정산하는 캠페인은 한 건으로 센다", () => {
    const result = build([campaign({ id: "a", groupId: "g", dealName: "유산균" }), campaign({ id: "b", groupId: "g", dealName: "쉐이크" })]);
    expect(result.supplier.settlements.map((s) => s.dealName)).toEqual(["유산균 외 1건"]);
  });

  it("판매중·판매마감은 판매로, 정산 단계는 정산으로 나뉜다", () => {
    const result = build([campaign({ status: "ACTIVE" }), campaign({ id: "c2", status: "CLOSED", endDate: "2026-12-05" }), campaign({ id: "c3", status: "COMPLETED" })]);
    expect(result.supplier.sales.map((s) => s.campaignId)).toEqual(["c2", "c1"]);
    expect(result.supplier.settlements).toEqual([]);
    // 셀러 소속사도 판매가 도는 동안은 「지금 거래 없음」이 아니다.
    expect(result.agency.sales.map((s) => s.campaignId)).toEqual(["c2", "c1"]);
  });

  it("지급일이 지났으면 계산서가 비어 있어도 지난 지급을 먼저 보인다", () => {
    expect(build([campaign()]).supplier.settlements[0]).toMatchObject({ step: "공급사 지급", overdue: true });
  });

  it("묶음 판매도 한 건, 공급사와 소속사가 같은 거래처면 한 번만 센다", () => {
    const active = { status: "ACTIVE", sellerPartnerId: "supplier" };
    expect(build([campaign({ ...active, id: "a", groupId: "g" }), campaign({ ...active, id: "b", groupId: "g" })]).supplier.sales).toHaveLength(1);
  });
});
