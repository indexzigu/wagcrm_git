// @vitest-environment jsdom
/** operator 의 자금 일정에는 잔액 자리(칸·그래프·안내)가 아예 없다. 관리자는 그대로다. */
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { CashFlowClient } from "../cash-flow-client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { toOperatorView, type CashFlowPageData } from "@/lib/cash-flow-data";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }) }));
vi.mock("../crm-shell", () => ({ CrmShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("../cash-flow-graph", () => ({ CashFlowGraph: () => <div data-testid="graph" /> }));

const data: CashFlowPageData = {
  today: "2026-03-10",
  isOperator: false,
  balanceFrom: { asOf: "2026-03-10T00:00:00Z", source: "bank" },
  plan: {
    rows: [{
      key: "c1:payout", campaignId: "c1", title: "가상상품 · 가상셀러", counterparty: "가상셀러", accounts: [], kindLabel: "셀러 지급",
      direction: "out", date: "2026-03-12", placed: "2026-03-12", dateField: null, amount: 300, confirmed: true, amountField: null,
      needsSales: false, baseline: {}, overdue: false, done: false, flagField: null, undoable: false, seenInBank: null, bankLine: null, partial: null, others: false,
    }],
    others: [], balance: 1000, balances: { "2026-03-12": 700 }, range: { from: "2026-03-09", to: "2026-04-05" },
    lowest: { date: "2026-03-12", balance: 700 }, soon: { amount: 300, unknown: 0 }, unknown: 0, stillSelling: 0, noChannel: 0,
  },
  ledger: {
    month: "2026-03",
    items: [{
      id: "m1", date: "2026-03-09", amount: -50, counterparty: "가나상회", category: null, evidence: null, confirmed: false, method: "체크", spentBy: null,
      balance: 1000, linked: null, linkedTitle: null, linkedShortTitle: null, guess: null, hint: null,
    }],
    options: [],
  },
} as CashFlowPageData;

const show = (view: CashFlowPageData, tab: "schedule" | "transactions") =>
  render(
    <TooltipProvider>
      <CashFlowClient data={view} initialTab={tab} />
    </TooltipProvider>,
  );

describe("자금 일정", () => {
  it.each(["schedule", "transactions"] as const)("operator 의 %s 탭에는 잔액이라는 말도 빈자리도 없다", (tab) => {
    const { container, queryByTestId } = show(toOperatorView(data), tab);
    expect(container.textContent).toContain(tab === "schedule" ? "가상셀러" : "가나상회");
    expect(container.textContent).not.toMatch(/잔액|가장 적은 날|모자라는 돈/);
    expect(container.querySelector("[data-slot=skeleton]")).toBeNull();
    expect(queryByTestId("graph")).toBeNull();
  });

  it("관리자는 잔액·그래프·가장 적은 날을 본다", () => {
    const { container, getByTestId } = show(data, "schedule");
    expect(container.textContent).toContain("통장 잔액");
    expect(container.textContent).toContain("가장 적은 날");
    expect(getByTestId("graph")).toBeTruthy();
  });
});
