import { describe, expect, it } from "vitest";
import {
  addDays,
  buildAmountPatch,
  buildCashFlowPlan,
  parseWon,
  sumNaverIncome,
  type CashFlowCampaign,
} from "@/lib/cash-flow-plan";

const TODAY = "2026-03-10";

function campaign(over: Partial<CashFlowCampaign>): CashFlowCampaign {
  return {
    id: "c1", groupId: null, groupName: null, dealName: "가상상품", sellerName: "가상셀러", roundNumber: 1,
    status: "SETTLEMENT_IN_PROGRESS", salesChannel: "OWN_MALL_NAVER",
    startDate: "2026-02-01", endDate: "2026-02-10",
    expectedDepositDate: null, expectedPayoutDate: null, expectedSupplierPayoutDate: null,
    settlementSales: null, sellerExpense: null, actualSales: 5000, actualPayoutAmount: null, settlementGoodsCost: null,
    isDepositReceived: false, isPayoutCompleted: false, isSupplierPayoutCompleted: false,
    isManualSellerExpense: false, isManualSettlementSales: false,
    ...over,
  };
}
const plan = (campaigns: CashFlowCampaign[], balance: number | null = 1000, naverIncome: { date: string; amount: number }[] = []) =>
  buildCashFlowPlan({ campaigns, naverIncome, balance, today: TODAY });

describe("자금 일정", () => {
  it("날짜순으로 잔액을 빼고 더해 가장 적은 날을 찾는다", () => {
    const result = plan(
      [
        campaign({ sellerExpense: 300, expectedPayoutDate: "2026-03-12", settlementGoodsCost: 900, expectedSupplierPayoutDate: "2026-03-15" }),
      ],
      1000,
      [{ date: "2026-03-20", amount: 500 }],
    );
    expect(result.days.map((d) => [d.date, d.balance])).toEqual([
      ["2026-03-12", 700], ["2026-03-15", -200], ["2026-03-20", 300],
    ]);
    expect(result.lowest).toEqual({ date: "2026-03-15", balance: -200 });
    expect(result.outgoing).toBe(1200);
  });

  it("날짜나 금액을 모르면 추정하지 않고 채울 목록으로 뺀다", () => {
    const result = plan([campaign({ sellerExpense: 300, expectedSupplierPayoutDate: "2026-03-15" })]);
    expect(result.toFill.map((r) => [r.kindLabel, r.date, r.amount])).toEqual([
      ["공급사 지급", "2026-03-15", null],
      ["셀러 지급", null, 300],
    ]);
    expect(result.unknownPayouts).toBe(2);
    expect(result.outgoing).toBe(0);
    expect(result.lowest).toEqual({ date: TODAY, balance: 1000 });
  });

  it("지난 지급은 오늘 나갈 돈으로 세고, 지난 입금은 잔액에 넣지 않는다", () => {
    const result = plan([
      campaign({ salesChannel: "BRAND_MALL", settlementSales: 800, expectedDepositDate: "2026-03-01", sellerExpense: 200, expectedPayoutDate: "2026-03-05" }),
    ]);
    expect(result.days).toHaveLength(1);
    expect(result.days[0]).toMatchObject({ date: TODAY, balance: 800 });
    expect(result.days[0].rows[0]).toMatchObject({ date: "2026-03-05", overdue: true });
    expect(result.lateDeposits.map((r) => r.amount)).toEqual([800]);
  });

  it("적은 금액만 확정이고 자동 계산은 예상이다. 자동 0 은 모르는 금액이다", () => {
    const base = { isSupplierPayoutCompleted: true, expectedPayoutDate: "2026-03-12" };
    const confirmed = (c: Partial<CashFlowCampaign>) => plan([campaign({ ...base, ...c })]).days[0]?.rows[0].confirmed;
    expect(confirmed({ sellerExpense: 300 })).toBe(false);
    expect(confirmed({ sellerExpense: 300, isManualSellerExpense: true })).toBe(true);
    expect(confirmed({ sellerExpense: 300, actualPayoutAmount: 290 })).toBe(true);
    expect(plan([campaign({ ...base, sellerExpense: 0 })]).toFill).toHaveLength(1);
  });

  it("끝난 칸과 다른 계산서에 합쳐진 물품대금(0)은 나오지 않는다", () => {
    const result = plan([campaign({ isPayoutCompleted: true, settlementGoodsCost: 0 })]);
    expect(result.days).toEqual([]);
    expect(result.toFill).toEqual([]);
  });

  it("묶음은 한 줄로 접고, 멤버 하나라도 물품대금을 모르면 합계를 모른다", () => {
    const member = { groupId: "g", groupName: "가상묶음", expectedPayoutDate: "2026-03-12", expectedSupplierPayoutDate: "2026-03-12" };
    const result = plan([
      campaign({ ...member, id: "a", sellerExpense: 100, settlementGoodsCost: 500 }),
      campaign({ ...member, id: "b", sellerExpense: 50 }),
    ]);
    expect(result.days[0].rows).toHaveLength(1);
    expect(result.days[0].rows[0]).toMatchObject({ title: "가상묶음", amount: 150, campaignId: "a", amountField: null });
    expect(result.toFill).toHaveLength(1);
    expect(result.toFill[0]).toMatchObject({ kindLabel: "공급사 지급", amount: null, amountField: null });
  });

  it("묶음에서 수수료를 모르는 멤버가 있으면 일부 합계를 전체로 내놓지 않는다", () => {
    const member = { groupId: "g", isSupplierPayoutCompleted: true, expectedPayoutDate: "2026-03-12" };
    for (const unknown of [null, 0]) {
      const result = plan([
        campaign({ ...member, id: "a", sellerExpense: 100 }),
        campaign({ ...member, id: "b", sellerExpense: unknown }),
      ]);
      expect(result.days).toEqual([]);
      expect(result.toFill[0].amount).toBeNull();
      expect(result.unknownPayouts).toBe(1);
    }
  });

  it("저장되지 않거나 이후 매출을 막는 금액은 적게 하지 않는다", () => {
    const base = { isSupplierPayoutCompleted: true, expectedPayoutDate: "2026-03-12" };
    expect(plan([campaign({ ...base, actualSales: null })]).toFill[0]).toMatchObject({ amountField: null, needsSales: true });
    expect(plan([campaign({ ...base, sellerExpense: 100, endDate: "2026-03-11" })]).days[0].rows[0].amountField).toBeNull();
    expect(plan([campaign({ ...base, sellerExpense: 100 })]).days[0].rows[0].amountField).toBe("sellerExpense");
  });

  it("네이버 정산은 낡은 예정 줄만 빼고 취소 차감은 남긴다", () => {
    const row = {
      productOrderId: "o1", productOrderType: "PROD_ORDER", settleType: "NORMAL",
      settleExpectDate: new Date("2026-03-12T00:00:00Z"),
    };
    expect(
      sumNaverIncome(
        [
          { ...row, settleExpectAmount: 1000 },
          { ...row, settleType: "NORMAL_CANCEL", settleExpectAmount: -300 },
          { ...row, productOrderId: "o2", settleExpectAmount: 500 },
        ],
        [row],
      ),
    ).toEqual([{ date: "2026-03-12", amount: 200 }]);
    expect(plan([], 1000, [{ date: TODAY, amount: 500 }]).days).toEqual([]);
  });

  it("판매 기간 중이거나 채널이 없으면 채우라고 하지 않고 수만 센다", () => {
    const result = plan([
      campaign({ id: "a", status: "ACTIVE", endDate: "2026-03-15" }),
      campaign({ id: "b", salesChannel: "UNSPECIFIED" }),
    ]);
    expect(result).toMatchObject({ toFill: [], days: [], stillSelling: 2, noChannel: 1 });
  });

  it("잔액을 안 적었으면 남는 잔액을 지어내지 않는다", () => {
    const result = plan([campaign({ isSupplierPayoutCompleted: true, sellerExpense: 300, expectedPayoutDate: "2026-03-12" })], null);
    expect(result.lowest).toBeNull();
    expect(result.days[0].balance).toBeNull();
  });

  it("금액 저장은 수동 표시를 함께 보낸다", () => {
    expect(buildAmountPatch("sellerExpense", 10)).toEqual({ sellerExpense: 10, isManualSellerExpense: true });
    expect(buildAmountPatch("settlementSales", 10)).toEqual({ settlementSales: 10, isManualSettlementSales: true });
    expect(buildAmountPatch("settlementGoodsCost", 10)).toEqual({ settlementGoodsCost: 10 });
  });

  it("금액 글자를 읽는다", () => {
    expect(parseWon("1,234,000원")).toBe(1234000);
    expect(parseWon("-5000")).toBe(-5000);
    expect(parseWon("십만")).toBeNull();
    expect(parseWon("1.5")).toBeNull();
    expect(parseWon("")).toBeNull();
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
  });
});
