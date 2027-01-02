// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SettlementTable } from "../settlement-table";
import { SettlementCompletedTable } from "../settlement-completed-table";
import type { CampaignRow } from "@/lib/crm-types";

const campaign = {
  id: "c1",
  dealName: "테스트 상품",
  sellerName: "테스트 셀러",
  partnerName: "테스트 거래처",
  deal: { brandName: "테스트 브랜드" },
  startDate: "2026-01-01T00:00:00Z",
  endDate: "2026-01-05T00:00:00Z",
  salesChannel: "BRAND_MALL",
  status: "SETTLEMENT_IN_PROGRESS",
  actualSales: 1000,
  operatingProfit: 100,
} as unknown as CampaignRow;

const common = {
  campaigns: [campaign],
  onSelectCampaign: vi.fn(),
  loading: false,
  selectedIds: [],
  onToggleRow: vi.fn(),
  onToggleAll: vi.fn(),
};
const headers = () => screen.getAllByRole("columnheader").map((th) => th.textContent).filter(Boolean);

/** 정산 금액은 줄을 눌러야 보이면 안 된다 — 목록에서 바로 비교하는 값이다. 옆 칸이 열린 동안만 접는다. */
describe("정산 표의 열", () => {
  it("정산중 목록은 모든 열을 바로 보인다", () => {
    const { rerender, container } = render(<SettlementTable {...common} />);
    expect(headers()).toEqual(["캠페인명", "브랜드", "거래처", "계산서", "입금·지급", "총거래액", "수수료매출", "셀러지급액", "영업이익"]);
    expect(container.querySelectorAll("col")).toHaveLength(container.querySelectorAll("tbody td").length);

    rerender(<SettlementTable {...common} docked />);
    expect(headers()).toEqual(["캠페인명", "계산서", "입금·지급", "총거래액", "셀러지급액", "영업이익"]);
    expect(container.querySelectorAll("col")).toHaveLength(container.querySelectorAll("tbody td").length);
  });

  it("정산완료 목록은 비용과 이익률까지 바로 보인다", () => {
    const { rerender, container } = render(<SettlementCompletedTable {...common} reportCampaigns={[]} />);
    expect(headers()).toEqual([
      "캠페인명", "브랜드", "거래처", "총거래액", "수수료매출", "셀러지급액", "운영비", "공제세액", "기타비용", "영업이익률", "영업이익",
    ]);
    expect(screen.getByText("10.0%")).toBeInTheDocument();
    expect(container.querySelectorAll("col")).toHaveLength(container.querySelectorAll("tbody td").length);

    rerender(<SettlementCompletedTable {...common} reportCampaigns={[]} docked />);
    expect(headers()).toEqual(["캠페인명", "총거래액", "수수료매출", "셀러지급액", "운영비", "영업이익률", "영업이익"]);
    expect(container.querySelectorAll("col")).toHaveLength(container.querySelectorAll("tbody td").length);
  });
});
