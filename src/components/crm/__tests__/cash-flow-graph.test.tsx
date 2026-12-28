// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CashFlowGraph } from "@/components/crm/cash-flow-graph";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { CashFlowPlan, CashFlowRow } from "@/lib/cash-flow-plan";

const TODAY = "2026-03-10";
const row: CashFlowRow = {
  key: "c1:payout", campaignId: "c1", title: "가상상품", counterparty: "김가상", accounts: [], kindLabel: "셀러 지급", direction: "out",
  date: TODAY, placed: TODAY, dateField: null, amount: 300, confirmed: true, amountField: null, needsSales: false, baseline: {},
  overdue: false, done: false, flagField: "isPayoutCompleted", undoable: false, seenInBank: null, bankLine: null, partial: null, others: false,
};

function todayLabel(rows: CashFlowRow[], others: CashFlowPlan["others"]) {
  const plan: CashFlowPlan = {
    rows, others, balance: 700, balances: { [TODAY]: 700 }, range: { from: "2026-03-09", to: "2026-03-11" },
    lowest: null, soon: { amount: 0, unknown: 0 }, unknown: 0, stillSelling: 0, noChannel: 0,
  };
  render(
    <TooltipProvider>
      <CashFlowGraph plan={plan} today={TODAY} selected={null} onSelect={vi.fn()} />
    </TooltipProvider>,
  );
  return screen.getByRole("button", { name: /3월 10일|3\.10/ }).getAttribute("aria-label");
}

describe("그래프의 날짜별 설명", () => {
  it("화면보다 앞서 통장에서 나간 지급은 오늘 나갈 돈으로 적지 않는다", () => {
    expect(todayLabel([{ ...row, seenInBank: "2026-02-18" }], [])).not.toContain("지급");
  });

  it("통장에 이미 찍힌 지급은 캠페인 외 출금으로만 적는다", () => {
    const label = todayLabel([{ ...row, seenInBank: TODAY, bankLine: "others:2026-03-09" }], [{ date: TODAY, amount: 300 }]);
    expect(label).toContain("캠페인 외 300");
    expect(label).not.toContain("지급");
  });

  it("예정일이 지나 오늘에 놓인 지급도 통장에 찍혔으면 오늘 칸에 적지 않는다", () => {
    const day = "2026-03-09";
    const label = todayLabel([{ ...row, date: day, seenInBank: day, bankLine: `others:${day}` }], [{ date: day, amount: 300 }]);
    expect(label).toMatch(/잔액 700원$/);
  });

  it("통장에 이미 찍힌 입금은 한 번만 더한다", () => {
    const bankLine = `bank:${TODAY}:가상상사`;
    const deposit = { ...row, direction: "in" as const, kindLabel: "입금", amount: 800 };
    const label = todayLabel([{ ...deposit, seenInBank: TODAY, bankLine }, { ...deposit, key: bankLine, done: true }], []);
    expect(label).toContain("입금 800");
  });

  it("아직 통장에 없는 지급은 그대로 적는다", () => {
    const label = todayLabel([row], [{ date: TODAY, amount: 50 }]);
    expect(label).toContain("지급 300 · 캠페인 외 50");
  });
});
