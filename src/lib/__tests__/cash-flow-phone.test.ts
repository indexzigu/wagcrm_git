import { describe, expect, it } from "vitest";
import { buildHomeCash, buildPhoneGroups, incomeSoon, isMarkable, type CashFlowPlan, type CashFlowRow } from "@/lib/cash-flow-plan";

// 2026-03-11 은 수요일, 그 주는 3.9 ~ 3.15 다.
const TODAY = "2026-03-11";

const row = (key: string, over: Partial<CashFlowRow>): CashFlowRow => ({
  key, campaignId: "c", title: `${key} 1차`, counterparty: key, accounts: [], kindLabel: "셀러 지급", direction: "out", date: null, placed: null,
  dateField: null, amount: 100, confirmed: true, amountField: null, needsSales: false, baseline: {}, overdue: false, done: false,
  flagField: "isPayoutCompleted", undoable: false, seenInBank: null, bankLine: null, partial: null, others: false, ...over,
});
const plan = (rows: CashFlowRow[]): CashFlowPlan => ({
  rows, others: [{ date: "2026-03-10", amount: 5 }], balance: 1000, balances: { "2026-03-15": 700 }, range: { from: TODAY, to: "2026-04-02" },
  lowest: null, soon: { amount: 0, unknown: 0 }, unknown: 0, stillSelling: 0, noChannel: 0,
});

const late = row("늦은지급", { date: "2026-03-06", placed: TODAY, overdue: true });
const todayPay = row("오늘지급", { date: TODAY, placed: TODAY, amount: null });
const sent = row("이미보냄", { date: "2026-03-06", placed: TODAY, overdue: true, seenInBank: "2026-03-10" });
const lateIncome = row("늦은입금", { direction: "in", date: "2026-03-05", overdue: true });
const finished = row("끝난지급", { date: "2026-03-09", placed: "2026-03-09", done: true });
const lastWeek = row("지난주지급", { date: "2026-03-04", placed: "2026-03-04", done: true });
const income = row("다음입금", { direction: "in", date: "2026-03-13", placed: "2026-03-13", amount: 300 });
const farIncome = row("먼입금", { direction: "in", date: "2026-03-20", placed: "2026-03-20", amount: 900 });
const noDate = row("날짜미정", {});
const all = plan([late, todayPay, sent, lateIncome, finished, lastWeek, income, farIncome, noDate]);

describe("휴대폰 지급일정 묶음", () => {
  it("보낼 돈이 먼저, 통장에 이미 찍힌 돈은 보낼 돈에 넣지 않는다", () => {
    const groups = buildPhoneGroups(all, TODAY, "all", "");
    expect(groups.map((group) => [group.label, group.rows.map((item) => item.key)])).toEqual([
      ["지금 보낼 돈", ["늦은지급", "오늘지급"]],
      ["확인할 돈", ["늦은입금", "이미보냄"]],
      ["이번 주", ["끝난지급", "다음입금"]],
      ["다음 주", ["먼입금"]],
      ["날짜 미정", ["날짜미정"]],
    ]);
    expect(groups[2].balance).toBe(700);
  });

  it("거르기와 찾기를 따른다", () => {
    expect(buildPhoneGroups(all, TODAY, "unknown", "").flatMap((group) => group.rows.map((item) => item.key))).toEqual(["오늘지급", "날짜미정"]);
    expect(buildPhoneGroups(all, TODAY, "all", "먼입금").map((group) => group.label)).toEqual(["다음 주"]);
  });
});

describe("처리 버튼", () => {
  it("날이 됐거나 통장에 찍혔고 금액을 알 때만 누를 수 있다", () => {
    expect([late, sent, lateIncome].every((item) => isMarkable(item, TODAY))).toBe(true);
    expect([todayPay, income, noDate, finished].some((item) => isMarkable(item, TODAY))).toBe(false);
    expect(isMarkable({ ...late, flagField: null }, TODAY)).toBe(false);
  });
});

describe("홈 카드와 7일 안에 받을 돈", () => {
  it("보낼 돈 건수·합계와 가장 가까운 입금을 낸다", () => {
    expect(buildHomeCash(all, TODAY)).toEqual({
      balance: 1000,
      due: { count: 2, amount: 100, unknown: 1 },
      nextIncome: { date: "2026-03-13", count: 1, amount: 300, unknown: 0 },
    });
    expect(buildHomeCash(plan([]), TODAY)).toEqual({ balance: 1000, due: { count: 0, amount: 0, unknown: 0 }, nextIncome: null });
  });

  it("금액을 모르는 입금이 더 이르면 그날을 다음 입금으로 낸다", () => {
    const unknown = row("미정입금", { direction: "in", date: "2026-03-12", placed: "2026-03-12", amount: null });
    expect(buildHomeCash(plan([income, unknown]), TODAY).nextIncome).toEqual({ date: "2026-03-12", count: 1, amount: 0, unknown: 1 });
    const sameDay = { ...unknown, date: "2026-03-13", placed: "2026-03-13" };
    expect(buildHomeCash(plan([income, sameDay]), TODAY).nextIncome).toEqual({ date: "2026-03-13", count: 2, amount: 300, unknown: 1 });
  });

  it("8일째 입금과 지난 입금은 빼고 센다", () => {
    expect(incomeSoon(all, TODAY)).toEqual({ amount: 300, unknown: 0 });
  });
});
