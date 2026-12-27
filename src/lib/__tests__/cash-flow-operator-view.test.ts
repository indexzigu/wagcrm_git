import { describe, expect, it } from "vitest";
import { toOperatorView, type CashFlowPageData } from "@/lib/cash-flow-data";
import { buildCashFlowPlan, buildWeeks, type CashFlowRow } from "@/lib/cash-flow-plan";

const BALANCE = 7_654_321;
const ACCOUNT = "가상은행 000-000-000001";

const row: CashFlowRow = {
  key: "c1:payout", campaignId: "c1", title: "가상상품 · 가상셀러", counterparty: "가상셀러",
  accounts: [{ holder: "김가상", text: ACCOUNT }], kindLabel: "셀러 지급", direction: "out",
  date: "2026-03-12", placed: "2026-03-12", dateField: "expectedPayoutDate", amount: 300, confirmed: true,
  amountField: "sellerExpense", needsSales: false, baseline: { sellerExpense: 300 }, overdue: false, done: false,
  flagField: "isPayoutCompleted", undoable: false, seenInBank: null, bankLine: null, others: false,
};
const data: CashFlowPageData = {
  today: "2026-03-10",
  isOperator: false,
  balanceFrom: { asOf: "2026-03-10T00:00:00Z", source: "bank" },
  plan: {
    rows: [row], others: [], balance: BALANCE, balances: { "2026-03-10": BALANCE }, range: { from: "2026-03-02", to: "2026-04-01" },
    lowest: { date: "2026-03-12", balance: BALANCE }, soon: { amount: 300, unknown: 0 }, unknown: 0, stillSelling: 0, noChannel: 0,
  },
  ledger: {
    month: "2026-03",
    items: [{
      id: "m1", date: "2026-03-09", amount: -50, counterparty: "가나상회", category: null, evidence: null, confirmed: false, method: "체크",
      balance: BALANCE, linked: null, linkedTitle: null, linkedShortTitle: null, guess: null, hint: null,
    }],
    options: [],
  },
};

describe("오퍼레이터에게 보내는 자금 일정", () => {
  const view = toOperatorView(data);

  it("응답 어디에도 잔액과 계좌번호가 없다", () => {
    const sent = JSON.stringify(view);
    expect(sent).not.toContain(String(BALANCE));
    expect(sent).not.toContain(ACCOUNT);
    expect(view.balanceFrom).toBeNull();
  });

  it("일정과 거래는 보이지만 고치거나 처리할 수 없다", () => {
    expect(view.plan.rows[0]).toMatchObject({
      counterparty: "가상셀러", amount: 300, date: "2026-03-12", campaignId: null, dateField: null, amountField: null, flagField: null,
    });
    expect(view.ledger.items[0]).toMatchObject({ counterparty: "가나상회", amount: -50 });
  });

  it("통장에 이미 찍힌 지급은 오퍼레이터의 주간 합계에도 한 번만 든다", () => {
    const plan = buildCashFlowPlan({
      campaigns: [{
        id: "c1", groupId: null, groupName: null, dealName: "가상상품", sellerName: "가상셀러", roundNumber: 1,
        status: "SETTLEMENT_IN_PROGRESS", salesChannel: "OWN_MALL_NAVER", startDate: "2026-02-01", endDate: "2026-02-10",
        expectedDepositDate: null, expectedPayoutDate: "2026-03-09", expectedSupplierPayoutDate: null,
        settlementSales: null, sellerExpense: 300, actualSales: 5000, actualPayoutAmount: null, settlementGoodsCost: 0,
        isDepositReceived: false, isPayoutCompleted: false, isSupplierPayoutCompleted: false,
        isManualSellerExpense: false, isManualSettlementSales: false,
        depositReceivedAt: null, payoutCompletedAt: null, supplierPayoutCompletedAt: null, closed: false,
        partnerName: "가상상사", sellerNames: ["김가상"], sellerAccount: null, partnerAccount: null,
      }],
      naverIncome: [], typed: null, today: "2026-03-10",
      bank: {
        moves: [{ id: "m1", at: "2026-03-09T01:00:00Z", amount: -300, balance: 700, counterparty: "김가상", campaignId: null, moneySlot: null }],
        before: null, olderLinked: [],
      },
    });
    const operator = toOperatorView({ ...data, plan });
    expect(buildWeeks(operator.plan, "2026-03-10", "all", "")[0].out).toBe(300);
  });
});
