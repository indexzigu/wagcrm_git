// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MobileHomeView } from "../mobile-home-view";
import type { DesktopDashboardData } from "@/lib/desktop-dashboard";

// 하위 카드는 자체 테스트가 소유 — 여기서는 홈 뷰의 구성(카드 존재·순서)만 검증한다.
vi.mock("../mobile-home-pulse-card", () => ({
  MobileHomeSalesCard: ({ goals }: { goals: { label: string; actual: number }[] }) => (
    <div data-testid="sales-card">{goals.map((goal) => `${goal.label} ${goal.actual}`).join(", ")}</div>
  ),
  MobileHomeTopCampaigns: () => <div data-testid="top-campaigns" />,
}));
vi.mock("../mobile-home-tasks-card", () => ({ MobileHomeTasksCard: () => <div data-testid="tasks-card" /> }));

function makeData(overrides: Partial<DesktopDashboardData> = {}): DesktopDashboardData {
  return {
    selectedMonth: "2026-07",
    goals: {
      monthTarget: 100_000_000,
      annualTarget: 1_000_000_000,
      monthActual: 42_000_000,
      ytdActual: 480_000_000,
      prevMonthTarget: null,
      prevMonthActual: 0,
      prevPrevMonthTarget: null,
      prevPrevMonthActual: 0,
    },
    exceptions: { overdueReminders: 0, pendingApprovals: 0 },
    dataIntegrityIssues: [],
    ...overrides,
  } as unknown as DesktopDashboardData;
}

describe("MobileHomeView", () => {
  it("오늘 판매, 바로가기, 잘 팔리는 공구, 확인할 일, 곧 오갈 돈 순서다", () => {
    render(<MobileHomeView isAdmin cashCard={<div data-testid="cash-card" />} initialData={makeData()} />);
    expect(screen.getByRole("heading", { level: 1, name: "홈" })).toBeInTheDocument();
    const order = [
      screen.getByTestId("sales-card"),
      screen.getByRole("navigation", { name: "바로가기" }),
      screen.getByTestId("top-campaigns"),
      screen.getByTestId("tasks-card"),
      screen.getByTestId("cash-card"),
    ];
    for (const [index, element] of order.slice(1).entries()) {
      expect(order[index].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("이번 달과 올해의 실적을 넘긴다", () => {
    render(<MobileHomeView isAdmin cashCard={null} initialData={makeData()} />);
    expect(screen.getByTestId("sales-card")).toHaveTextContent("이번 달 42000000, 올해 480000000");
  });

  it("결재함 입구는 관리자에게만 있다", () => {
    const { rerender } = render(<MobileHomeView isAdmin cashCard={null} initialData={makeData()} />);
    expect(screen.getByRole("link", { name: "결재함" })).toHaveAttribute("href", "/approvals");
    rerender(<MobileHomeView isAdmin={false} cashCard={null} initialData={makeData()} />);
    expect(screen.queryByRole("link", { name: "결재함" })).toBeNull();
    expect(screen.getByRole("link", { name: "자금 일정" })).toBeInTheDocument();
  });
});
