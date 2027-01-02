// @vitest-environment jsdom
/** 판매 관리 옆 정보 칸 — 지금 보기에 보이는 캠페인만 붙든다. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CampaignRow, DashboardData } from "@/lib/crm-types";

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
    [key: string]: unknown;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/pipeline",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

let mockViewMode: "kanban" | "table" = "kanban";

vi.mock("@/hooks/use-stage-filter", () => ({
  useStageFilter: () => ({
    stageFilter: "PROGRESS",
    setStageFilter: vi.fn(),
    teamFilter: null,
    setTeamFilter: vi.fn(),
    searchQuery: "",
    setSearchQuery: vi.fn(),
    savedView: "DEFAULT",
    setSavedView: vi.fn(),
    viewMode: mockViewMode,
    setViewMode: vi.fn(),
  }),
}));

vi.mock("@/hooks/use-wide-screen", () => ({ useWideScreen: () => true }));
vi.mock("../campaign-creation-sheet", () => ({ CampaignCreationSheet: () => null }));
vi.mock("../campaign-creation-form", () => ({ CampaignCreationForm: () => null }));
vi.mock("../campaign-side-panel", () => ({ CampaignSidePanel: () => null }));
vi.mock("../floating-action-button", () => ({ FloatingActionButton: () => null }));
vi.mock("../data-source-banner", () => ({ DataSourceBanner: () => null }));
vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: () => <button aria-label="사이드바 토글" />,
}));

import { CrmDashboard } from "../crm-dashboard";

function makeCampaign(overrides: Partial<CampaignRow> = {}): CampaignRow {
  return {
    id: "camp-1",
    dealId: "deal-1",
    sellerId: "seller-1",
    dealName: "Test Deal",
    partnerName: "Partner",
    sellerName: "Seller",
    snsType: "INSTAGRAM",
    snsHandle: "@test",
    startDate: "2026-01-15",
    endDate: "2026-12-31",
    salesChannel: "OWN_MALL",
    baseNaverLink: "",
    generatedTrackingLink: "",
    actualSales: null,
    totalMarginRate: 30,
    sellerMarginRate: 10,
    netMarginRate: 20,
    status: "PROPOSAL",
    isManualMargin: false,
    assignedTo: null,
    updatedAt: "2026-01-01T00:00:00Z",
    followerHistory: [],
    activityHistory: [],
    notes: [],
    ...overrides,
  } as CampaignRow;
}

function makeInitialData(campaigns: CampaignRow[]): DashboardData {
  return {
    deals: [],
    sellers: [],
    campaigns,
    apiCallLogs: [],
    assets: [],
    storage: {
      supabaseLimitBytes: 1073741824,
      supabaseWarningBytes: 858993459,
      supabaseEstimatedBytes: 0,
      googleDriveConnected: false,
      recentAssets: [],
    },
    teams: [
      { id: "team-1", name: "팀 A" },
      { id: "team-2", name: "팀 B" },
    ],
  };
}

describe("판매 관리 옆 정보 칸", () => {
  const data = makeInitialData([
    makeCampaign({ id: "run", status: "ACTIVE", dealName: "판매중 상품", sellerName: "판매중 셀러" }),
    makeCampaign({ id: "drop", status: "DROPPED", dealName: "드랍 상품", sellerName: "드랍 셀러" }),
  ]);
  const pane = () => screen.queryByRole("complementary", { name: "캠페인 정보" });

  beforeEach(() => {
    mockViewMode = "kanban";
    localStorage.clear();
  });

  it("드랍 칸의 카드도 눌러서 열 수 있다", async () => {
    const user = userEvent.setup();
    render(<CrmDashboard initialData={data} lockedStageFilter="PROGRESS" />);
    await user.click(screen.getByRole("button", { name: "정산·종료 캠페인 보기" }));
    await user.click(screen.getByText("드랍 셀러"));
    expect(pane()).toHaveTextContent("드랍 상품");
  });

  it("보던 칸이 화면에서 빠지면 옆 칸도 닫힌다 — 안 보이는 캠페인의 단계를 옮기지 않게", async () => {
    const user = userEvent.setup();
    render(<CrmDashboard initialData={data} lockedStageFilter="PROGRESS" />);
    await user.click(screen.getByText("판매중 셀러"));
    expect(pane()).toHaveTextContent("판매중 상품");
    await user.click(screen.getByRole("button", { name: "정산·종료 캠페인 보기" }));
    expect(pane()).toBeNull();
  });
});
