// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InflowReportClient } from "../inflow-report-client";
import type { InflowLinkRow } from "@/lib/inflow-report";

vi.mock("../crm-shell", () => ({ CrmShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

const NOW = new Date("2026-12-30T03:00:00Z");
const row = (over: Partial<InflowLinkRow>): InflowLinkRow => ({
  code: "k1", shortUrl: "https://go.example/k1", label: null, campaignId: "c1", campaignName: "유산균 - 하늘무드 1차", dealName: "유산균",
  sellerName: "하늘무드", roundNumber: 1, startDate: new Date("2026-12-28"), endDate: new Date("2027-01-03"), isActive: true, expiresAt: null,
  clicks: 7, visitDays: 7, dailyClicks: [5, 0, 2], stage: "selling", botClicks: 0, lastClickAt: new Date("2026-12-29T16:02:00Z"),
  ogTitle: null, ogImage: null, ogFetchedAt: null, sales: null, salesSource: null, sellerExpense: null, operatingProfit: null, quantity: null,
  revenuePerClick: null, costPerClick: null, profitPerClick: null, previousRoundClicks: null, ...over,
});

describe("유입 리포트 목록", () => {
  afterEach(() => vi.unstubAllGlobals());
  const links = [
    row({ code: "closed", dealName: "쉐이크", stage: "closed", dailyClicks: [1], lastClickAt: new Date("2026-12-19T09:05:00Z") }),
    row({}),
    row({ code: "k0", shortUrl: "https://go.example/k0", dealName: "세럼", stage: "silent", clicks: 0, dailyClicks: [0, 0, 0], lastClickAt: null }),
  ];

  it("판매 중인데 클릭 없는 링크가 맨 위에 오고, 그 자리에서 링크를 복사한다", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<InflowReportClient report={{ generatedAt: NOW, links }} />);

    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["판매 중인데 클릭 없음1", "판매중1", "마감1"]);
    const silent = screen.getByRole("rowgroup", { name: "판매 중인데 클릭 없음" });
    fireEvent.click(within(silent).getByRole("button", { name: "링크 복사" }));
    await waitFor(() => expect(within(silent).getByRole("button", { name: "복사됨" })).toBeInTheDocument());
    expect(writeText).toHaveBeenCalledWith("https://go.example/k0");
    // 복사는 상세를 열지 않는다.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("날짜별 클릭은 막대와 함께 글로도 읽히고, 마지막 클릭은 한국 날짜로 오늘·날짜를 가른다", () => {
    render(<InflowReportClient report={{ generatedAt: NOW, links }} />);
    expect(screen.getByRole("img", { name: "날짜별 클릭: 1일째 5, 2일째 0, 3일째 2" }).children).toHaveLength(3);
    expect(screen.getByText("오늘 01:02")).toBeInTheDocument();
    expect(screen.getByText("12.19 18:05")).toBeInTheDocument();
  });

  it("「판매중만」은 마감한 링크를 뺀다", () => {
    render(<InflowReportClient report={{ generatedAt: NOW, links }} />);
    fireEvent.click(screen.getByRole("radio", { name: "판매중만" }));
    expect(screen.queryByText("쉐이크")).not.toBeInTheDocument();
    expect(screen.getByText("세럼")).toBeInTheDocument();
  });
});
