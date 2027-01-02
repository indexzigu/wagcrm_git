// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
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

const mockSetStageFilter = vi.fn();
const mockSetTeamFilter = vi.fn();
const mockSetSearchQuery = vi.fn();
const mockSetViewMode = vi.fn();

let mockViewMode: "kanban" | "table" | "timeline" = "kanban";
let mockStageFilter = "ALL";
let mockTeamFilter: string | null = null;
let mockSearchQuery = "";

vi.mock("@/hooks/use-stage-filter", () => ({
  useStageFilter: () => ({
    stageFilter: mockStageFilter,
    setStageFilter: mockSetStageFilter,
    teamFilter: mockTeamFilter,
    setTeamFilter: mockSetTeamFilter,
    searchQuery: mockSearchQuery,
    setSearchQuery: mockSetSearchQuery,
    savedView: "DEFAULT",
    setSavedView: vi.fn(),
    viewMode: mockViewMode,
    setViewMode: mockSetViewMode,
  }),
}));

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

const sampleCampaigns: CampaignRow[] = [
  makeCampaign({ id: "c1", status: "PROPOSAL", sellerName: "셀러1" }),
  makeCampaign({ id: "c2", status: "PREPARATION", sellerName: "셀러2" }),
  makeCampaign({ id: "c3", status: "ACTIVE", sellerName: "셀러3" }),
  makeCampaign({ id: "c4", status: "SETTLEMENT_WAIT", sellerName: "셀러4" }),
];

describe("CrmDashboard view mode switching", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockViewMode = "kanban";
    mockStageFilter = "ALL";
    mockTeamFilter = null;
    mockSearchQuery = "";
    localStorage.clear();
  });

  it("페이지 머리(<header>·h1 제목·건수 부제)를 그리지 않는다", () => {
    const { container } = render(<CrmDashboard initialData={makeInitialData(sampleCampaigns)} />);
    expect(container.querySelector("header")).toBeNull();
    expect(container.querySelector("h1")).toBeNull();
    expect(screen.queryByText(/^판매중 \d+건 · 지연 \d+건$/)).toBeNull();
  });

  it("보기 전환 분할 버튼은 카드 도구줄(단계 칩 줄)에 있다", () => {
    render(<CrmDashboard initialData={makeInitialData(sampleCampaigns)} />);
    const row = screen.getByRole("group", { name: "단계 필터" }).parentElement as HTMLElement;
    const group = within(row).getByRole("radiogroup", { name: "보기 전환" });
    expect(within(group).getByRole("radio", { name: "칸반" })).toBeInTheDocument();
    expect(within(group).getByRole("radio", { name: "테이블" })).toBeInTheDocument();
  });

  it("주요 버튼 「캠페인 등록」은 카드 도구줄 오른쪽 끝에 한 벌만 있다(리뉴얼 전 순서: 검색 → 보기 전환 → 조합 → 등록)", () => {
    render(<CrmDashboard initialData={makeInitialData(sampleCampaigns)} />);
    const row = screen.getByRole("group", { name: "단계 필터" }).parentElement as HTMLElement;
    const create = within(row).getByRole("button", { name: "캠페인 등록" });
    expect(screen.getAllByRole("button", { name: "캠페인 등록" })).toHaveLength(1);
    const controls = create.parentElement as HTMLElement;
    const order = [
      within(controls).getByRole("textbox", { name: "캠페인 검색" }).closest("[data-slot='input-group']") ??
        within(controls).getByRole("textbox", { name: "캠페인 검색" }),
      within(controls).getByRole("radiogroup", { name: "보기 전환" }),
      within(controls).getByRole("button", { name: /조합 캠페인/ }),
      create,
    ];
    for (let k = 1; k < order.length; k++) {
      expect(order[k - 1].compareDocumentPosition(order[k]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(controls.lastElementChild).toBe(create);
  });

  it("merges search and 조합 캠페인 into the stage filter row (no separate control row)", () => {
    render(<CrmDashboard initialData={makeInitialData(sampleCampaigns)} />);
    const filterGroup = screen.getByRole("group", { name: "단계 필터" });
    // 단계 칩과 검색·조합 캠페인이 **한 가로줄**(칩 왼쪽, 조작 오른쪽)이어야 한다 — 종전엔 조작만 담긴
    // 별도 줄이 칩 위에 있었다.
    const row = filterGroup.parentElement as HTMLElement;
    expect(row.className).toContain("justify-between");
    expect(row.className).not.toContain("flex-col");
    expect(within(row).getByRole("textbox", { name: "캠페인 검색" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: /조합 캠페인/ })).toBeInTheDocument();
  });

  it("/pipeline(진행 고정·칸반): 검색·조합 캠페인은 빠른 필터와 같은 도구줄에 붙고, 조작만 담긴 줄은 없다", () => {
    mockStageFilter = "PROGRESS";
    const { container } = render(
      <CrmDashboard initialData={makeInitialData(sampleCampaigns)} lockedStageFilter="PROGRESS" />,
    );
    const quick = screen.getByRole("button", { name: /^전체 \d/ });
    const toolbar = quick.parentElement!.parentElement as HTMLElement;
    expect(within(toolbar).getByRole("textbox", { name: "캠페인 검색" })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: /조합 캠페인/ })).toBeInTheDocument();
    expect(within(toolbar).getByRole("radiogroup", { name: "보기 전환" })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "캠페인 등록" })).toBeInTheDocument();
    expect(screen.getAllByRole("textbox", { name: "캠페인 검색" })).toHaveLength(1);
    expect(screen.getAllByRole("radiogroup", { name: "보기 전환" })).toHaveLength(1);
    // 카드 머리의 조작 줄(border-b 묶음)이 비어 남지 않는다 — 필터가 없으면 아예 그리지 않는다.
    expect(container.querySelector('[data-slot="pipeline-card-head"]')).toBeNull();
  });

  it("/pipeline(진행 고정·칸반): 보기 전환·캠페인 등록은 정확히 한 벌이고 도구줄 안에만 있다", () => {
    mockStageFilter = "PROGRESS";
    render(<CrmDashboard initialData={makeInitialData(sampleCampaigns)} lockedStageFilter="PROGRESS" />);
    const toolbar = screen.getByRole("button", { name: /^전체 \d/ }).parentElement!.parentElement as HTMLElement;
    const toggles = screen.getAllByRole("radiogroup", { name: "보기 전환" });
    const creates = screen.getAllByRole("button", { name: "캠페인 등록" });
    expect(toggles).toHaveLength(1);
    expect(creates).toHaveLength(1);
    expect(toolbar.contains(toggles[0])).toBe(true);
    expect(toolbar.contains(creates[0])).toBe(true);
    // 단계 칩 줄(데이터 매트릭스 도구줄)은 진행 고정 화면에 없다 — 조작이 그쪽에 한 벌 더 서지 않는다.
    expect(screen.queryByRole("group", { name: "단계 필터" })).toBeNull();
  });

  it("실행 보드에서 필터 결과가 비면 도구줄이 「조건에 맞는 캠페인 없음」을 알리고 검색칸 안에 초기화를 두며, 보드 위에 새 줄을 띄우지 않는다", () => {
    mockStageFilter = "PROGRESS";
    mockSearchQuery = "존재하지않는검색어";
    const { container } = render(
      <CrmDashboard initialData={makeInitialData(sampleCampaigns)} lockedStageFilter="PROGRESS" />,
    );
    const quick = screen.getByRole("button", { name: /^전체 \d/ });
    const toolbar = quick.parentElement!.parentElement as HTMLElement;
    expect(within(toolbar).getByText("조건에 맞는 캠페인 없음")).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "필터 초기화" })).toBeInTheDocument();
    expect(within(toolbar).getByRole("textbox", { name: "캠페인 검색" })).toBeInTheDocument();
    // 검색을 치는 순간 보드 위에 적용 중 필터 줄이 생기면 보드·검색칸이 아래로 밀린다(화면 튐).
    expect(container.querySelector('[data-slot="pipeline-card-head"]')).toBeNull();
  });

  it("defaults to kanban active state", () => {
    render(<CrmDashboard initialData={makeInitialData(sampleCampaigns)} />);

    expect(screen.getByRole("radio", { name: "칸반" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "테이블" })).toHaveAttribute("aria-checked", "false");
  });

  it("calls setViewMode('table') when table button is clicked", async () => {
    const user = userEvent.setup();
    render(<CrmDashboard initialData={makeInitialData(sampleCampaigns)} />);

    await user.click(screen.getByRole("radio", { name: "테이블" }));
    expect(mockSetViewMode).toHaveBeenCalledWith("table");
  });

  it("calls setViewMode('kanban') when kanban button is clicked", async () => {
    const user = userEvent.setup();
    mockViewMode = "table";
    render(<CrmDashboard initialData={makeInitialData(sampleCampaigns)} />);

    await user.click(screen.getByRole("radio", { name: "칸반" }));
    expect(mockSetViewMode).toHaveBeenCalledWith("kanban");
  });

  it("renders stage filter controls in kanban mode", () => {
    render(<CrmDashboard initialData={makeInitialData(sampleCampaigns)} />);
    const filterGroup = screen.getByRole("group", { name: "단계 필터" });
    expect(within(filterGroup).getByText("전체")).toBeInTheDocument();
    expect(within(filterGroup).getByText("영업")).toBeInTheDocument();
    expect(within(filterGroup).getByText("진행")).toBeInTheDocument();
    expect(within(filterGroup).getByText("정산")).toBeInTheDocument();
  });

  it("does not reset filters while switching view mode", async () => {
    const user = userEvent.setup();
    mockStageFilter = "PROGRESS";
    mockTeamFilter = "team-1";
    mockSearchQuery = "셀러";

    render(<CrmDashboard initialData={makeInitialData(sampleCampaigns)} />);
    await user.click(screen.getByRole("radio", { name: "테이블" }));

    expect(mockSetStageFilter).not.toHaveBeenCalled();
    expect(mockSetTeamFilter).not.toHaveBeenCalled();
    expect(mockSetSearchQuery).not.toHaveBeenCalled();
  });

  // 보기 전환 고정(오너 승인 시안 2026-12-27) — 종전엔 칸반↔테이블에서 버튼이 147px 밀리고 빠른 필터가 사라졌다.
  describe("/pipeline 도구줄은 세 보기가 같다", () => {
    const data = makeInitialData([
      makeCampaign({ id: "c3", status: "ACTIVE", sellerName: "셀러3", actualSales: null }),
      makeCampaign({ id: "c5", status: "ACTIVE", sellerName: "셀러5", actualSales: 1000 }),
    ]);
    const board = (initialData = data) => <CrmDashboard initialData={initialData} lockedStageFilter="PROGRESS" />;
    beforeEach(() => {
      mockStageFilter = "PROGRESS";
    });

    it.each(["kanban", "table", "timeline"] as const)("%s: 보기 전환이 맨 앞, 등록이 맨 뒤, 빠른 필터가 있다", (view) => {
      mockViewMode = view;
      const { container } = render(board());
      const toolbar = container.querySelector<HTMLElement>('[data-slot="pipeline-toolbar"]')!;
      const toggle = within(toolbar).getByRole("radiogroup", { name: "보기 전환" });
      expect(toolbar.firstElementChild).toBe(toggle);
      expect(within(toggle).getAllByRole("radio").map((r) => r.textContent)).toEqual(["칸반", "테이블", "타임라인"]);
      expect(within(toolbar).getAllByRole("button", { name: /^(전체|오늘 처리|지연) \d+$/ })).toHaveLength(3);
      expect(toolbar.lastElementChild!.lastElementChild).toBe(within(toolbar).getByRole("button", { name: "캠페인 등록" }));
      expect(screen.getAllByRole("radiogroup", { name: "보기 전환" })).toHaveLength(1);
      expect(container.querySelector('[data-slot="pipeline-card-head"]')).toBeNull();
      // 칸반의 열을 바꾸는 조작이라 칸반에만 있다.
      expect(Boolean(within(toolbar).queryByRole("button", { name: "정산·종료 캠페인 보기" }))).toBe(view === "kanban");
    });

    it("칸반도 빠른 필터와 「정산·종료」 탭에 따라 카드가 바뀐다", async () => {
      const user = userEvent.setup();
      const done = makeCampaign({ id: "c9", status: "COMPLETED", sellerName: "셀러9", actualSales: 1000 });
      render(board(makeInitialData([...data.campaigns, done])));
      expect(screen.getByText("셀러5")).toBeInTheDocument();
      expect(screen.queryByText("셀러9")).toBeNull();
      await user.click(screen.getByRole("button", { name: "정산·종료 캠페인 보기" }));
      expect(screen.getByText("셀러9")).toBeInTheDocument();
      // 열을 통째로 바꾸는 버튼이라, 거르기는 진행 열로 돌아와서 본다.
      expect(screen.queryByText("셀러5")).toBeNull();
      await user.click(screen.getByRole("button", { name: "정산·종료 캠페인 보기", pressed: true }));
      await user.click(screen.getByRole("button", { name: "총거래액미입력 1" }));
      expect(screen.getByText("셀러3")).toBeInTheDocument();
      expect(screen.queryByText("셀러5")).toBeNull();
    });

    it("고른 빠른 필터가 보기를 바꿔도 남고, 테이블 줄도 같은 판정으로 걸러진다", async () => {
      const user = userEvent.setup();
      const { rerender } = render(board());
      await user.click(screen.getByRole("button", { name: "총거래액미입력 1" }));
      mockViewMode = "table";
      rerender(board());
      expect(screen.getByRole("button", { name: "총거래액미입력 1" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "셀러3" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "셀러5" })).toBeNull();
    });

    it("빠른 필터 결과가 비면 안내와 초기화가 나오고, 초기화하면 줄이 돌아온다", async () => {
      const user = userEvent.setup();
      mockViewMode = "table";
      const { rerender } = render(board());
      await user.click(screen.getByRole("button", { name: "총거래액미입력 1" }));
      // 검색이 겹쳐 0건이 돼도, 지금 고른 거르기는 줄에 남아 있어야 되돌릴 수 있다.
      mockSearchQuery = "존재하지않는검색어";
      rerender(board());
      expect(screen.getByRole("button", { name: /^총거래액미입력/ })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByText("필터 조건에 맞는 캠페인 없음")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "전체 필터 초기화" }));
      mockSearchQuery = "";
      rerender(board());
      expect(screen.getByRole("button", { name: "셀러5" })).toBeInTheDocument();
    });

    it("마우스로 바꾸면 전환 효과가 붙고, 화살표 키로 바꾸면 붙지 않는다", async () => {
      const user = userEvent.setup();
      const { container, rerender } = render(board());
      await user.click(screen.getByRole("radio", { name: "테이블" }));
      mockViewMode = "table";
      rerender(board());
      expect(container.querySelectorAll(".animate-in")).toHaveLength(1);
      screen.getByRole("radio", { name: "테이블" }).focus();
      await user.keyboard("{ArrowRight}");
      expect(mockSetViewMode).toHaveBeenLastCalledWith("timeline");
      mockViewMode = "timeline";
      rerender(board());
      expect(container.querySelectorAll(".animate-in")).toHaveLength(0);
    });
  });
});
