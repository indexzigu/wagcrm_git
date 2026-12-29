// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

// 주문 관리 「목록」 보기 — 카드가 기본이고, 목록은 줄마다 지금 누를 버튼 하나만 보이며,
// 펼치면 기존 카드(버튼 전부)가 그대로 나온다. 외부 호출은 전부 fetch 목이다.
vi.mock("../crm-shell", () => ({ CrmShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

const base = { template: "brand", sellerName: "테스트 셀러", tasks: [], mappings: [], salesCampaigns: [], dailyStats: [], insights: null, isActive: true };
const list = [
  { ...base, id: "wait", name: "대기 캠페인", pendingCount: 2, pendingDelayDays: { "3": 1 } },
  { ...base, id: "settled", name: "정산 끝난 캠페인", isActive: false, isCollapsed: true },
  { ...base, id: "todo", name: "할 일 캠페인", newOrderBeforeCount: 3 },
];

vi.mock("@/hooks/useCampaigns", () => ({
  useCampaigns: () => ({
    campaigns: list, isLoading: false, fetchCampaigns: vi.fn(), createCampaign: vi.fn(), updateCampaign: vi.fn(),
    deleteCampaign: vi.fn(), toggleCampaignStatus: vi.fn(),
    syncMeta: { lastSync: null, syncing: false, syncType: null }, refreshNow: vi.fn(), refreshing: false,
  }),
}));
vi.mock("@/hooks/useNaverProducts", () => ({ useNaverProducts: () => ({ naverProducts: [], isFetchingNaver: false, fetchNaverProducts: vi.fn() }) }));
vi.mock("@/hooks/useClaims", () => ({ useClaims: () => ({ claims: [], isLoading: false, error: null, refetch: vi.fn() }) }));

import OrderDashboard from "../order-dashboard";

const fetchMock = vi.fn();
beforeEach(() => {
  window.localStorage.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ ...list[1], isCollapsed: undefined, logs: [], trackingMap: {} }) }) as Response);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const openList = () => { render(<OrderDashboard />); fireEvent.click(screen.getByRole("radio", { name: "목록" })); };

describe("주문 관리 목록 보기", () => {
  it("기본은 카드이고, 고른 보기는 다시 열어도 남는다", () => {
    const view = render(<OrderDashboard />);
    expect(screen.queryAllByTestId("order-list-row")).toHaveLength(0);
    fireEvent.click(screen.getByRole("radio", { name: "목록" }));
    expect(screen.getAllByTestId("order-list-row")).toHaveLength(3);
    view.unmount();
    render(<OrderDashboard />);
    expect(screen.getAllByTestId("order-list-row")).toHaveLength(3);
  });

  it("할 일이 있는 캠페인을 위로 올리고 줄마다 버튼 하나만 보인다", () => {
    openList();
    expect(screen.getAllByTestId("order-list-row").map((r) => r.querySelector("h3")?.textContent)).toEqual(["할 일 캠페인", "대기 캠페인", "정산 끝난 캠페인"]);
    expect(screen.getByRole("button", { name: "할 일 캠페인 주문확인" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "대기 캠페인 송장회신" })).toBeTruthy();
    expect(screen.queryByText("발주요청")).toBeNull();
    expect(screen.getByText("지연 1")).toBeTruthy();
  });

  it("줄의 버튼은 그 캠페인의 기존 동작을 부르고 줄을 펼치지 않는다", async () => {
    openList();
    fireEvent.click(screen.getByRole("button", { name: "대기 캠페인 송장회신" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/api/fetch-emails"))).toBe(true));
    expect(screen.queryByText("발주요청")).toBeNull();
  });

  it("줄을 펼치면 기존 카드의 버튼이 모두 나오고 다시 누르면 접힌다", () => {
    openList();
    const name = () => screen.getAllByRole("button", { name: "할 일 캠페인" })[0];
    fireEvent.click(name());
    for (const label of ["발주요청", "송장등록", "캠페인 메뉴"]) expect(screen.getByText(label)).toBeTruthy();
    fireEvent.click(name());
    expect(screen.queryByText("발주요청")).toBeNull();
  });

  it("정산 끝난 줄은 눌렀을 때만 상세를 받아 바로 펼친다", async () => {
    openList();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/campaigns/settled"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "정산 끝난 캠페인" }));
    await waitFor(() => expect(screen.getByText("발주요청")).toBeTruthy());
  });
});
