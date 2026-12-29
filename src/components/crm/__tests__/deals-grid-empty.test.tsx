// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { scheduleWeeks } from "@/lib/deal-schedule";
import { DealsGrid, type DealRow } from "../deals-grid";

/**
 * 검색·필터가 빗나가 0건인 것과 딜이 하나도 없는 것은 다른 상태다 — 종전에는 둘 다
 * 「등록된 딜이 없습니다」라 검색 실패를 딜이 사라진 것으로 읽게 했다(interfaces 점검 #9).
 */
describe("DealsGrid 빈 상태", () => {
  it("필터가 걸린 0건은 조건 불일치로 말하고 필터를 푸는 길을 준다", () => {
    const onClearFilters = vi.fn();
    render(<DealsGrid initialDeals={[]} isFiltered onClearFilters={onClearFilters} />);

    expect(screen.getByText("해당하는 판매 조건 없음")).toBeInTheDocument();
    expect(screen.queryByText("등록된 판매 조건 없음")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "필터 초기화" }));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });

  it("검색어가 있으면 무엇으로 찾았는지 말한다", () => {
    render(<DealsGrid initialDeals={[]} isFiltered filterQuery="콜라겐" onClearFilters={vi.fn()} />);

    expect(screen.getByText("'콜라겐'에 맞는 판매 조건 없음")).toBeInTheDocument();
  });

  it("필터가 없으면 등록 안내를 보인다", () => {
    render(<DealsGrid initialDeals={[]} />);

    expect(screen.getByText("등록된 판매 조건 없음")).toBeInTheDocument();
    expect(screen.queryByText("해당하는 판매 조건 없음")).not.toBeInTheDocument();
  });
});

describe("DealsGrid 8주 일정", () => {
  const deal: DealRow = {
    id: "d1", dealName: "콜라겐 젤리", partnerName: "거래처", partnerId: "p1", costPrice: 1000, sellingPrice: 45000,
    totalCommissionRate: 31, sellerCount: 0, status: "CONFIRMED", campaignCount: 1, taskCount: 0, createdAt: "2026-01-01T00:00:00Z",
  };
  const weeks = scheduleWeeks(new Date());
  const item = {
    campaignId: "c1", dealId: "d1", sellerName: "하늘무드", roundNumber: 2, status: "ACTIVE" as const,
    start: weeks[1].start, end: weeks[1].end,
  };

  it("잡힌 주에는 캠페인 막대가, 빈 주에는 「캠페인 만들기」가 있다", () => {
    const onCreateCampaign = vi.fn();
    const onSelect = vi.fn();
    render(<DealsGrid initialDeals={[deal]} schedule={{ state: "ready", items: [item] }} onCreateCampaign={onCreateCampaign} onSelect={onSelect} />);

    expect(screen.getByRole("link", { name: /하늘무드 2차 .* 판매중/ })).toHaveAttribute("href", "/pipeline?campaignId=c1");
    const add = screen.getAllByRole("button", { name: /캠페인 만들기$/ });
    expect(add).toHaveLength(7);
    // Tab 은 줄당 한 번, 나머지 주는 화살표로.
    expect(add.filter((button) => button.tabIndex === 0)).toHaveLength(1);
    add[0].focus();
    fireEvent.keyDown(add[0], { key: "ArrowRight" });
    expect(add[1]).toHaveFocus();
    fireEvent.click(add[1]);
    expect(onCreateCampaign).toHaveBeenCalledWith(deal, weeks[2]);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("일정을 못 읽었으면 빈 주로 보이지 않고 다시 시도할 수 있다", () => {
    const onRetrySchedule = vi.fn();
    render(<DealsGrid initialDeals={[deal]} schedule={{ state: "error" }} onCreateCampaign={vi.fn()} onRetrySchedule={onRetrySchedule} />);

    expect(screen.queryByRole("button", { name: /캠페인 만들기$/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(onRetrySchedule).toHaveBeenCalledTimes(1);
  });
});
