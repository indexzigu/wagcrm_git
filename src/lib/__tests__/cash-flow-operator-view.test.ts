import { describe, expect, it } from "vitest";
import { toOperatorView, type CashFlowPageData } from "@/lib/cash-flow-data";
import { buildWeeks, type CashFlowRow } from "@/lib/cash-flow-plan";

const BALANCE = 7_654_321;
const ACCOUNT = "가상은행 000-000-000001";

const row: CashFlowRow = {
  key: "c1:payout", campaignId: "c1", title: "가상상품 · 가상셀러", counterparty: "가상셀러",
  accounts: [{ holder: "김가상", text: ACCOUNT }], kindLabel: "셀러 지급", direction: "out",
  date: "2026-03-12", placed: "2026-03-12", dateField: "expectedPayoutDate", amount: 300, confirmed: true,
  amountField: "sellerExpense", needsSales: false, baseline: { sellerExpense: 300 }, overdue: false, done: false,
  flagField: "isPayoutCompleted", undoable: false, seenInBank: null, bankLine: null, partial: null, others: false,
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
      id: "m1", date: "2026-03-09", amount: -50, counterparty: "가나상회", category: null, evidence: null, confirmed: false, method: "체크", spentBy: null,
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
    const paid = { ...row, date: "2026-03-09", placed: "2026-03-10", seenInBank: "2026-03-09", bankLine: "others:2026-03-09" };
    const plan = { ...data.plan, rows: [paid], others: [{ date: "2026-03-09", amount: 300 }] };
    const operator = toOperatorView({ ...data, plan });
    expect(buildWeeks(operator.plan, "2026-03-10", "all", "")[0].out).toBe(300);
    expect(operator.plan.rows[0].seenInBank).toBe("2026-03-09");
  });
});
