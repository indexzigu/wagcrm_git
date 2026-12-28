// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { MobileCashFlowView } from "../mobile-cash-flow-view";
import { toOperatorView, type CashFlowPageData } from "@/lib/cash-flow-data";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, replace: vi.fn() }) }));
vi.mock("@/lib/prisma", () => ({ getPrisma: vi.fn() }));

const base = {
  campaignId: "c1", title: "가상상품 · 가상셀러 1차", kindLabel: "셀러 지급", direction: "out", dateField: null, confirmed: true, amountField: null,
  needsSales: false, baseline: {}, done: false, flagField: "isPayoutCompleted", undoable: false, seenInBank: null, bankLine: null, partial: null, others: false,
};
const data = {
  today: "2026-03-10",
  isOperator: false,
  balanceFrom: { asOf: "2026-03-10T00:00:00Z", source: "bank" },
  plan: {
    rows: [
      { ...base, key: "due", counterparty: "가상셀러", accounts: [{ holder: "가상셀러", text: "가상은행 000-000" }], date: "2026-03-09", placed: "2026-03-10", amount: 300, overdue: true },
      { ...base, key: "later", counterparty: "나중셀러", accounts: [], date: "2026-03-20", placed: "2026-03-20", amount: 500, overdue: false },
    ],
    others: [], balance: 1000, balances: { "2026-03-10": 700, "2026-03-20": 200 }, range: { from: "2026-03-02", to: "2026-04-01" },
    lowest: { date: "2026-03-20", balance: 200 }, soon: { amount: 300, unknown: 0 }, unknown: 0, stillSelling: 0, noChannel: 0,
  },
  ledger: {
    month: "2026-03",
    items: ["가나상회", "다라상회"].map((counterparty, i) => ({
      id: `m${i}`, date: "2026-03-09", amount: -50, counterparty, category: null, evidence: null, confirmed: false, method: "체크", spentBy: null,
      balance: 1000, linked: null, linkedTitle: null, linkedShortTitle: null, guess: null, hint: null,
    })),
    options: [],
  },
} as unknown as CashFlowPageData;

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(new Response(JSON.stringify({ updated: 1 }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  refresh.mockReset();
});

describe("휴대폰 자금 일정", () => {
  it("보낼 줄을 누르면 계좌와 지급 처리가 나오고, 누르면 완료로 저장한다", async () => {
    const user = userEvent.setup();
    render(<MobileCashFlowView data={data} initialTab="schedule" />);
    await user.click(screen.getByRole("button", { name: /^3\.9.*가상셀러/ }));
    const sheet = screen.getByRole("dialog");
    expect(sheet).toHaveTextContent("가상은행 000-000");
    await user.click(within(sheet).getByRole("button", { name: "지급 처리" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/campaigns/c1/settlement-status");
    expect(JSON.parse(init.body)).toEqual({ isPayoutCompleted: true });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("저장하지 못하면 상세를 닫지 않는다", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 500 }));
    const user = userEvent.setup();
    render(<MobileCashFlowView data={data} initialTab="schedule" />);
    await user.click(screen.getByRole("button", { name: /^3\.9.*가상셀러/ }));
    await user.click(screen.getByRole("button", { name: "지급 처리" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("아직 날이 안 된 지급에는 처리 버튼이 없다", async () => {
    const user = userEvent.setup();
    render(<MobileCashFlowView data={data} initialTab="schedule" />);
    await user.click(screen.getByRole("button", { name: /나중셀러/ }));
    expect(screen.queryByRole("button", { name: "지급 처리" })).toBeNull();
    expect(screen.getByRole("dialog")).toHaveTextContent("미등록");
  });

  it("사용자 미정에서 직원을 고르면 저장하고, 고른 줄은 자리에 남는다", async () => {
    const user = userEvent.setup();
    render(<MobileCashFlowView data={data} initialTab="transactions" />);
    await user.click(screen.getByRole("button", { name: "사용자 미정" }));
    await user.click(within(screen.getByRole("group", { name: "가나상회 카드 사용자" })).getByRole("button", { name: "직원" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/ledger/spender");
    expect(JSON.parse(init.body)).toEqual({ id: "m0", spentBy: "STAFF" });
    expect(screen.getByText("가나상회")).toBeInTheDocument();
  });

  it.each(["schedule", "transactions"] as const)("operator 의 %s 탭에는 잔액·계좌·처리 버튼이 없다", async (tab) => {
    const user = userEvent.setup();
    const { container } = render(<MobileCashFlowView data={toOperatorView(data)} initialTab={tab} />);
    expect(container.textContent).not.toMatch(/잔액|가장 적은 날/);
    expect(screen.queryByRole("group", { name: /카드 사용자/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: tab === "schedule" ? /^3\.9.*가상셀러/ : /가나상회/ }));
    const sheet = screen.getByRole("dialog");
    expect(sheet).not.toHaveTextContent(/계좌|가상은행/);
    expect(within(sheet).getAllByRole("button").map((button) => button.textContent)).toEqual(["닫기"]);
  });
});
