// @vitest-environment jsdom
/** 나눠 오간 대금의 금액 칸은 남은 돈을 보여 주지만, 고칠 때는 전체 금액을 연다. 남은 돈이 전체 금액으로 저장되면 안 된다. */
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CashFlowClient } from "../cash-flow-client";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { CashFlowPageData } from "@/lib/cash-flow-data";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }) }));
vi.mock("../crm-shell", () => ({ CrmShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("../cash-flow-graph", () => ({ CashFlowGraph: () => null }));

const data = {
  today: "2026-03-10",
  isOperator: false,
  balanceFrom: null,
  plan: {
    rows: [{
      key: "c1:payout", campaignId: "c1", title: "가상상품 · 가상셀러", counterparty: "가상셀러", accounts: [], kindLabel: "셀러 지급",
      direction: "out", date: "2026-03-12", placed: "2026-03-12", dateField: null, amount: 20_000, confirmed: true, amountField: "sellerExpense",
      needsSales: false, baseline: {}, overdue: false, done: false, flagField: null, undoable: false, seenInBank: null, bankLine: null,
      partial: { total: 30_000, paid: 10_000, lastDate: "2026-03-09" }, others: false,
    }],
    others: [], balance: null, balances: {}, range: { from: "2026-03-09", to: "2026-04-05" },
    lowest: null, soon: { amount: 20_000, unknown: 0 }, unknown: 0, stillSelling: 0, noChannel: 0,
  },
  ledger: { month: "2026-03", items: [], options: [] },
} as unknown as CashFlowPageData;

it("남은 돈을 누르면 전체 금액을 고친다", () => {
  render(
    <TooltipProvider>
      <CashFlowClient data={data} initialTab="schedule" />
    </TooltipProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /20,000.* 고치기/ }));
  const input = screen.getByLabelText<HTMLInputElement>(/전체 금액/);
  expect(input.value.replace(/\D/g, "")).toBe("30000");
});
