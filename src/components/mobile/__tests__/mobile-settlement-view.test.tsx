// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MobileSettlementView } from "../mobile-settlement-view";
import { manwonText } from "../mobile-campaign-parts";
import { settlementSteps, sortSettlementUnits } from "../mobile-settlement-board";
import { buildSettlementPending, buildSettlementUnits } from "../mobile-settlement-pending-sheet";
import type { CampaignRow } from "@/lib/crm-types";

const campaign: CampaignRow = {
  id: "camp-1",
  dealId: "deal-1",
  sellerId: "seller-1",
  campaignName: null,
  dealName: "보조배터리",
  partnerName: "명성",
  sellerName: "쁘띠 오가명",
  snsType: "INSTAGRAM",
  snsHandle: "@gaon",
  startDate: "2026-05-17",
  endDate: "2026-05-26",
  periodUnset: false,
  salesChannel: "OWN_MALL",
  baseNaverLink: "",
  generatedTrackingLink: "",
  actualSales: 10_000_000,
  settlementSales: 2_500_000,
  sellerExpense: 1_500_000,
  operatingProfit: 800_000,
  totalMarginRate: 30,
  sellerMarginRate: 15,
  netMarginRate: 15,
  status: "SETTLEMENT_IN_PROGRESS",
  isManualMargin: false,
  isDepositReceived: false,
  isPayoutCompleted: false,
  expectedDepositDate: "2026-06-12",
  expectedPayoutDate: "2026-06-22",
  assignedTo: null,
  updatedAt: "2026-06-01T00:00:00.000Z",
  deal: {
    brandName: "보바",
    costPrice: 0,
    sellingPrice: 0,
  },
  followerHistory: [],
  activityHistory: [],
  notes: [],
};

const renderView = (props: Partial<Parameters<typeof MobileSettlementView>[0]> = {}) =>
  render(<MobileSettlementView campaigns={[campaign]} onOpenCampaign={vi.fn()} onRefresh={vi.fn()} loading={false} {...props} />);

const row = (id: string, overrides: Partial<CampaignRow>): CampaignRow => ({
  ...campaign,
  id,
  settlementSales: 0,
  isSupplierPayoutCompleted: false,
  ...overrides,
});

describe("MobileSettlementView", () => {
  it("줄마다 셀러·회차·매출총이익과 대금 차례를 적고, 누르면 그 캠페인을 연다", () => {
    const onOpenCampaign = vi.fn();
    const target = row("one", { roundNumber: 3, settlementSales: 2_500_000, sellerExpense: 1_500_000 });
    renderView({ campaigns: [target], onOpenCampaign });
    expect(screen.getByText("3차").parentElement).toHaveTextContent("쁘띠 오가명 3차");
    expect(screen.getByText("매출총이익").previousSibling).toHaveTextContent("100만원");
    // 자사몰은 입금 칸이 없다 — 공급사 지급과 셀러 지급뿐이다.
    expect(screen.getByText("공급사에 보내기")).toBeInTheDocument();
    expect(screen.getByText("셀러에게 보내기")).toBeInTheDocument();
    expect(screen.queryByText(/받기$/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("보조배터리"));
    expect(onOpenCampaign).toHaveBeenCalledWith(target);
  });

  it("날짜가 지난 대금만 「지남」으로 알린다", () => {
    vi.useFakeTimers({ now: new Date("2026-06-25T03:00:00Z") });
    try {
      renderView();
      expect(screen.getByText("6.22 지남")).toHaveClass("text-status-urgent-text");
    } finally {
      vi.useRealTimers();
    }
  });

  it("조합 멤버 하나의 이름으로 찾아도 조합 전체 금액을 보인다", () => {
    const pair = [
      row("a", { groupId: "g", dealName: "가루", startDate: "2026-05-02", settlementSales: 300_000, sellerExpense: 100_000 }),
      row("b", { groupId: "g", dealName: "나무", startDate: "2026-05-01", settlementSales: 900_000, sellerExpense: 100_000 }),
    ];
    renderView({ campaigns: pair });
    fireEvent.click(screen.getByRole("button", { name: "정산 검색" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "가루" } });
    expect(screen.getByRole("button", { name: /나무 외 1/ })).toBeInTheDocument();
    expect(screen.getAllByText(/^찾은 캠페인 · /)).not.toHaveLength(0);
    expect(screen.getByText("매출총이익").previousSibling).toHaveTextContent("100만원");
  });

  it("정산완료는 목록에 없고, 정산을 시작하기 전(정산대기)은 있다", () => {
    renderView({
      campaigns: [row("done", { dealName: "끝난것", status: "COMPLETED" }), row("wait", { dealName: "기다림", status: "SETTLEMENT_WAIT" })],
    });
    expect(screen.queryByText("끝난것")).not.toBeInTheDocument();
    expect(screen.getByText("기다림")).toBeInTheDocument();
  });

  it("조회 실패면 복구 안내를 보이고 금액은 0원이 아니라 모름이다", () => {
    const onRefresh = vi.fn();
    renderView({ campaigns: null, loadError: true, onRefresh });
    expect(screen.getByRole("alert")).toHaveTextContent("정산 목록을 불러오지 못했습니다.");
    expect(screen.getByText("보낼 돈").nextSibling).toHaveTextContent(/^-$/);
    expect(screen.queryByText("정산할 캠페인이 없습니다.")).not.toBeInTheDocument();
    const retry = screen.getByRole("button", { name: "다시 불러오기" });
    expect(retry).toHaveClass("h-11");
    fireEvent.click(retry);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("불러오는 중이면 빈 문구 대신 로딩 상태를 알린다", () => {
    renderView({ campaigns: null, loading: true });
    expect(screen.getByRole("status")).toHaveTextContent("불러오는 중");
    expect(screen.queryByText("정산할 캠페인이 없습니다.")).not.toBeInTheDocument();
  });
});

describe("대금 차례", () => {
  const steps = (overrides: Partial<CampaignRow>) => settlementSteps(buildSettlementUnits([row("s", overrides)])[0]);

  it("셀러몰은 셀러가 먼저 뗀 몫을 끝난 일로 맨 앞에 둔다", () => {
    const result = steps({ salesChannel: "SELLER_MALL", sellerExpense: 70_000, isDepositReceived: true });
    expect(result.map((step) => [step.label, step.done])).toEqual([
      ["셀러가 먼저 뗌", true],
      ["셀러에게 받기", true],
      ["공급사에 보내기", false],
    ]);
    expect(result[0].display).toEqual({ kind: "AMOUNT", amount: 70_000 });
  });

  it("셀러지급액을 모르면 먼저 뗀 몫을 지어내지 않는다", () => {
    expect(steps({ salesChannel: "SELLER_MALL", sellerExpense: null }).map((step) => step.label)).not.toContain("셀러가 먼저 뗌");
  });

  it("남은 날짜가 가까운 순서, 날짜 미정, 모두 끝난 것 순서다", () => {
    const own = { expectedPayoutDate: null, expectedSupplierPayoutDate: null };
    const units = buildSettlementUnits([
      row("none", own),
      row("finished", { isPayoutCompleted: true, isSupplierPayoutCompleted: true }),
      row("late", { ...own, expectedPayoutDate: "2026-07-20" }),
      row("soon", { ...own, expectedPayoutDate: "2026-07-02" }),
    ]);
    expect(sortSettlementUnits(units).map((unit) => unit.campaign.id)).toEqual(["soon", "late", "none", "finished"]);
  });
});

/** 합계는 데스크톱 정산 헤더·홈 자금 칩과 같은 SSOT(`buildSettlementPending`)의 결과여야 한다. */
describe("MobileSettlementView — 대기 합계는 슬롯 SSOT 와 같다", () => {
  it("공급사 지급 다리와 조합 캠페인이 섞여도 SSOT 합계를 그대로 적는다", () => {
    const campaigns = [
      // 자사몰 = [공급사 지급, 셀러 지급]. 셀러 지급은 끝났고 공급사 지급만 남았다.
      row("own", {
        salesChannel: "OWN_MALL",
        actualSales: 1_000_000,
        sellerExpense: 100_000,
        settlementGoodsCost: 600_000,
        isPayoutCompleted: true,
      }),
      // 셀러몰 조합 캠페인(멤버 2건) — 입금 근거가 `settlementSales` 가 아니다.
      row("grp-a", {
        salesChannel: "SELLER_MALL",
        groupId: "grp-1",
        actualSales: 2_000_000,
        settlementSales: 300_000,
        sellerExpense: 50_000,
        settlementGoodsCost: 1_200_000,
      }),
      row("grp-b", {
        salesChannel: "SELLER_MALL",
        groupId: "grp-1",
        actualSales: 1_500_000,
        settlementSales: 200_000,
        sellerExpense: 40_000,
        settlementGoodsCost: 900_000,
      }),
    ];
    const expected = buildSettlementPending(campaigns, "");
    // 양성 대조 — 픽스처가 옛 손수 식과 실제로 갈려야 이 단언이 회귀를 잡는다.
    const legacyDeposit = campaigns
      .filter((c) => c.salesChannel !== "OWN_MALL" && !c.isDepositReceived)
      .reduce((sum, c) => sum + (c.settlementSales || 0), 0);
    const legacyPayout = campaigns
      .filter((c) => !c.isPayoutCompleted)
      .reduce((sum, c) => sum + (c.sellerExpense || 0), 0);
    expect(expected.deposit.total).toBeGreaterThan(0);
    expect(expected.payout.total).toBeGreaterThan(0);
    expect(expected.deposit.total).not.toBe(legacyDeposit);
    expect(expected.payout.total).not.toBe(legacyPayout);

    renderView({ campaigns });
    expect(screen.getByText("받을 돈").nextSibling).toHaveTextContent(manwonText(expected.deposit.total));
    expect(screen.getByText("보낼 돈").nextSibling).toHaveTextContent(manwonText(expected.payout.total));
  });
});
