// @vitest-environment jsdom
/** 거래를 대금에 이을 때, 남은 돈이 있으면 완료로 표시하지 않는다. */
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CashFlowTransactions } from "../cash-flow-transactions";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { CampaignOption, LedgerItem } from "@/lib/cash-flow-data";

const patchStatus = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/campaign-patch", () => ({ patchCampaignSettlementStatus: patchStatus }));

const item = {
  id: "m1", date: "2026-03-09", amount: -20_000, counterparty: "가상셀러", category: "SELLER_FEE", evidence: null, confirmed: true, method: "이체",
  spentBy: null, balance: 1000, linked: null, linkedTitle: null, linkedShortTitle: null, guess: null, hint: null,
} as LedgerItem;
const option: CampaignOption = {
  value: "c1|payout", campaignId: "c1", slot: "payout", direction: "out", title: "가상상품 · 가상셀러", shortTitle: "가상상품", kindLabel: "셀러 지급",
  amount: 30_000, paid: 0, done: false, flagField: "isPayoutCompleted",
};

async function pick(over: Partial<CampaignOption>) {
  const props = { items: [item], options: [{ ...option, ...over }], isOperator: false, filter: "all", onFilter: vi.fn(), query: "" };
  render(
    <TooltipProvider>
      <CashFlowTransactions {...(props as ComponentProps<typeof CashFlowTransactions>)} />
    </TooltipProvider>,
  );
  fireEvent.keyDown(screen.getByRole("combobox", { name: "가상셀러 캠페인" }), { key: "Enter" });
  const choice = await screen.findByRole("option", { name: /가상상품/ });
  fireEvent.keyDown(choice, { key: "Enter" });
}

describe("거래를 대금에 잇기", () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true })));
  beforeEach(() => {
    patchStatus.mockClear();
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
  });

  it("남은 돈이 있으면 잇기만 한다", async () => {
    await pick({});
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("combobox", { name: "가상셀러 캠페인" })).toHaveProperty("disabled", false));
    expect(patchStatus).not.toHaveBeenCalled();
  });

  it("앞서 이은 돈과 더해 전체가 되면 완료로 표시한다", async () => {
    await pick({ paid: 10_000 });
    await waitFor(() => expect(patchStatus).toHaveBeenCalledWith("c1", { isPayoutCompleted: true }, expect.anything()));
  });
});
