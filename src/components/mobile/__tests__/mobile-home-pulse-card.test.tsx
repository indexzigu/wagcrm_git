// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MobileHomeSalesCard, MobileHomeTopCampaigns } from "../mobile-home-pulse-card";
import { MobileTodaySummaryBar } from "../mobile-today-summary-bar";
import type { MobilePulseResponse } from "@/lib/mobile-pulse-data";

function makePulse(overrides: Partial<MobilePulseResponse> = {}): MobilePulseResponse {
  return {
    asOf: "2026-07-15T05:00:00.000Z",
    today: { orders: 8, quantity: 15, revenue: 1_240_000 },
    cumulative: { orders: 340, quantity: 400, revenue: 38_200_000 },
    byCampaign: [
      { campaignId: "camp-1", dealName: "비타민C 앰플", sellerName: "하늘맘", todayOrders: 3, todayRevenue: 312_000 },
      { campaignId: "camp-2", dealName: "콜라겐 젤리", sellerName: "봄날셀러", todayOrders: 2, todayRevenue: 210_000 },
      { campaignId: "camp-3", dealName: "유산균 스틱", sellerName: "숲속댁", todayOrders: 1, todayRevenue: 99_000 },
      { campaignId: "camp-4", dealName: "오메가3", sellerName: "바다맘", todayOrders: 1, todayRevenue: 55_000 },
    ],
    fulfillment: { ordered: 12, shipping: 5, completed: 23 },
    daily: { today: "2026-07-15", truncated: false, campaigns: [] },
    ...overrides,
  };
}

function stubFetch(payload: MobilePulseResponse) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => payload });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// 테스트마다 새 QueryClient(retry 끔) — 캐시 누수·재시도 지연 없이 결정론적으로 돈다.
function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  stubFetch(makePulse());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const GOALS = [
  { label: "이번 달", actual: 42_000_000, target: 100_000_000 },
  { label: "올해", actual: 480_000_000, target: null },
];
const HomePulse = () => (
  <>
    <MobileHomeSalesCard goals={GOALS} />
    <MobileHomeTopCampaigns />
  </>
);

describe("홈의 오늘 판매와 잘 팔리는 공구", () => {
  it("오늘 판매가 만원 단위로, 그 아래 목표까지의 비율이 나온다", async () => {
    renderWithClient(<HomePulse />);
    const card = screen.getByRole("region", { name: "판매" });
    await waitFor(() => expect(card).toHaveTextContent("오늘 판매124만원주문 8건"));
    expect(card).toHaveTextContent("이번 달 4,200만원목표 1억원의 42%");
    expect(card).toHaveTextContent("올해 4억 8,000만원목표 미설정");
  });

  it("byCampaign 상위 3건만 사진 옆에 보이고 누르면 그 캠페인이 열린다", async () => {
    renderWithClient(<HomePulse />);
    await waitFor(() => expect(screen.getByText("비타민C 앰플")).toBeInTheDocument());
    expect(screen.getByText("하늘맘")).toBeInTheDocument();
    expect(screen.getByText("비타민C 앰플").closest("li")).toHaveTextContent("31만원");
    expect(screen.getByText("비타민C 앰플").closest("a")).toHaveAttribute("href", "/pipeline?campaignId=camp-1");
    expect(screen.getByText("콜라겐 젤리")).toBeInTheDocument();
    expect(screen.getByText("유산균 스틱")).toBeInTheDocument();
    // 4번째 캠페인은 상위 3건 밖 — 미노출
    expect(screen.queryByText("오메가3")).not.toBeInTheDocument();
  });

  it("오늘 주문 0건 캠페인은 리스트에서 제외하고, 전부 0건이면 빈 문구를 보여준다", async () => {
    stubFetch(
      makePulse({
        byCampaign: [
          { campaignId: "camp-1", dealName: "비타민C 앰플", sellerName: "하늘맘", todayOrders: 0, todayRevenue: 0 },
        ],
      }),
    );
    renderWithClient(<HomePulse />);
    await waitFor(() => expect(screen.getByRole("region", { name: "판매" })).toHaveTextContent("124만원"));
    expect(screen.queryByText("비타민C 앰플")).not.toBeInTheDocument();
    expect(screen.getByText("오늘 들어온 주문이 아직 없습니다")).toBeInTheDocument();
  });

  it("마운트 시 1회만 fetch 한다(자동 폴링 금지)", async () => {
    const fetchMock = stubFetch(makePulse());
    renderWithClient(<HomePulse />);
    await waitFor(() => expect(screen.getByRole("region", { name: "판매" })).toHaveTextContent("124만원"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/mobile/pulse", { cache: "no-store" });
  });

  it("홈 카드와 일정 요약 바가 캐시를 공유해 한 클라이언트에서 fetch 1회로 렌더된다 (사용량 절감 계약 2026-07-23)", async () => {
    const fetchMock = stubFetch(makePulse());
    renderWithClient(
      <>
        <HomePulse />
        <MobileTodaySummaryBar />
      </>,
    );
    await waitFor(() => expect(screen.getByRole("region", { name: "판매" })).toHaveTextContent("124만원"));
    await waitFor(() => expect(screen.getByText("배송중")).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("새로고침 버튼으로 수동 재조회한다", async () => {
    const fetchMock = stubFetch(makePulse());
    renderWithClient(<HomePulse />);
    await waitFor(() => expect(screen.getByRole("region", { name: "판매" })).toHaveTextContent("124만원"));

    await userEvent.click(screen.getByRole("button", { name: "오늘 판매 새로고침" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("새로고침에 실패하면 전 숫자를 오늘 판매로 남겨 두지 않는다", async () => {
    renderWithClient(<HomePulse />);
    const card = screen.getByRole("region", { name: "판매" });
    await waitFor(() => expect(card).toHaveTextContent("124만원"));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await userEvent.click(screen.getByRole("button", { name: "오늘 판매 새로고침" }));
    await waitFor(() => expect(card).toHaveTextContent("오늘 판매를 불러오지 못했습니다"));
    expect(card).not.toHaveTextContent("124만원");
    consoleSpy.mockRestore();
  });

  it("펄스 실패 시 실패 문구를 명시한다(에러 삼킴 금지)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    renderWithClient(<HomePulse />);
    await waitFor(() => {
      expect(screen.getByText("오늘 판매를 불러오지 못했습니다")).toBeInTheDocument();
    });
    expect(consoleSpy).toHaveBeenCalled();
    consoleSpy.mockRestore();
  });
});
