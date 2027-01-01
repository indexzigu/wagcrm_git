// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardHome, formatAxisWon } from "../dashboard-home";
import type { DesktopDashboardData } from "@/lib/desktop-dashboard";
import { buildTaxableRevenueTracker } from "@/lib/taxable-revenue-tracker";
import type { OrderWorkSummary } from "@/lib/order-converter/order-work";
import {
  DASHBOARD_SCOPE_CAPTION,
  DASHBOARD_YTD_SCOPE_CAPTION,
} from "@/lib/dashboard-scope";

vi.mock("recharts", () => ({
  ComposedChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Area: () => null,
  Bar: () => null,
  Line: () => null,
  CartesianGrid: () => null,
  XAxis: () => null,
  YAxis: () => null,
}));

vi.mock("@/components/ui/chart", () => ({
  ChartContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ChartTooltip: () => null,
  ChartTooltipContent: () => null,
}));

// 「오늘 처리할 일」의 주문·승인대기 원천은 react-query 훅이다(사이드바 배지와 공유 캐시) — 여기서는
// 훅 값을 고정해 홈이 원천을 모아 카드에 넘기는지만 본다. 카드 자체의 표시 계약은
// today-work-card.test.tsx, 행 규칙은 src/lib/__tests__/today-work.test.ts 가 본다.
const hookState = vi.hoisted(() => ({
  orders: undefined as unknown,
  approvalsCount: 0,
  automationWaiting: [] as unknown[] | undefined,
  automationError: false,
  sheetFeedStall: null as unknown,
  sheetFeedError: false,
}));
vi.mock("@/hooks/useOrderWorkSummary", () => ({
  useOrderWorkSummary: () => ({
    data: hookState.orders,
    dataUpdatedAt: Date.now(),
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("@/hooks/useAutomationIncidents", () => ({
  useWaitingAutomationIncidents: () => ({
    data: hookState.automationError ? undefined : hookState.automationWaiting,
    isLoading: false,
    isError: hookState.automationError,
    refetch: vi.fn(),
  }),
}));
vi.mock("@/hooks/useLedgerSheetFeed", () => ({
  useLedgerSheetFeedStall: () => ({
    data: hookState.sheetFeedError ? undefined : hookState.sheetFeedStall,
    isLoading: false,
    isError: hookState.sheetFeedError,
    refetch: vi.fn(),
  }),
}));
vi.mock("@/hooks/useApprovalInbox", () => ({
  useApprovalInbox: () => ({ count: hookState.approvalsCount, isLoading: false, isError: false, refetch: vi.fn() }),
}));

vi.mock("@/components/ui/animated-number", () => ({
  AnimatedNumber: ({ value, format = "number", decimalPlaces = 0, suffix = "" }: any) => {
    let display = String(value);
    if (format === "percent") {
      display = value.toFixed(decimalPlaces) + "%";
    } else if (format === "currency") {
      display = new Intl.NumberFormat("ko-KR", { style: "currency", currency: "KRW" }).format(value);
    } else if (format === "raw") {
      display = decimalPlaces > 0 ? value.toFixed(decimalPlaces) : String(value);
    } else {
      display = new Intl.NumberFormat("ko-KR").format(Math.round(value));
    }
    return <span>{display}{suffix}</span>;
  }
}));

function data(overrides: Partial<DesktopDashboardData> = {}): DesktopDashboardData {
  return {
    selectedMonth: "2026-06",
    latestActiveMonth: { month: "2026-05", revenue: 3000000 },
    goals: {
      monthTarget: null,
      annualTarget: 1000000000,
      monthActual: 80000000,
      ytdActual: 450000000,
      prevMonthTarget: null,
      prevMonthActual: 75000000,
      prevPrevMonthTarget: null,
      prevPrevMonthActual: 60000000,
    },
    ytdHistory: [
      { month: "2024-01", ytd: 50000000 },
      { month: "2024-02", ytd: 120000000 },
      { month: "2024-03", ytd: 200000000 },
      { month: "2024-04", ytd: 260000000 },
      { month: "2024-05", ytd: 335000000 },
      { month: "2024-06", ytd: 450000000 }
    ],
    scale: { weightedCampaignCount: 0.4, operatingDays: 4, prevWeightedCampaignCount: 0, prevOperatingDays: 0, prevPrevWeightedCampaignCount: 0 },
    profitability: { expectedMargin: 0, prevExpectedMargin: 0, prevPrevExpectedMargin: 0 },
    exceptions: { overdueReminders: 23, pendingApprovals: 8 },
    outreach90d: { total: 2, responded: 2, confirmed: 1, converted: 1 },
    trend: [],
    yearlyTrend: [],
    upcomingEvents: [],
    googleCalendarConnected: false,
    revenueGoalSchemaReady: true,
    scheduleGapBriefing: {
      thresholds: { idealDays: 60, minDays: 30, deadlineDays: 21 },
      buckets: [],
      gaps: [],
      funnel: { readyDeals: 0, proposedTasks: 0, negotiatingTasks: 0, stagnantTasks: 0, pendingApproval: 0, totalActive: 0 },
      summary: { totalBuckets: 0, emptyBuckets: 0, dangerBuckets: 0, urgentBuckets: 0, gapCount: 0, riskyGapCount: 0 }
    },
    dataIntegrityIssues: [],
    taxableRevenueTracker: buildTaxableRevenueTracker([], new Date("2026-06-15T03:00:00.000Z")),
    ...overrides,
  };
}

function orderSummary(overrides: Partial<OrderWorkSummary> = {}): OrderWorkSummary {
  return {
    awaitingPo: { lines: 0, campaigns: 0, delayedLines: 0 },
    delayed: { lines: 0, campaigns: 0, invoiceLines: 0, shippingLines: 0 },
    openClaims: { lines: 0, campaigns: 0, unmatchedLines: 0 },
    total: 0,
    lastSyncAt: new Date().toISOString(),
    activeCampaignCount: 1,
    hasSnapshot: true,
    ...overrides,
  };
}

// 6개월 추세 — 카드 표(당월·전월·전전월)는 이 중 뒤 3개월만 숫자로 펼친다.
function trend6(): DesktopDashboardData["trend"] {
  return ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"].map((month, i) => ({
    month,
    revenue: (i + 1) * 1000000,
    expectedMargin: (i + 1) * 100000,
    campaignCount: i + 1,
    goal: null,
  }));
}

describe("DashboardHome 스파크라인 기간 정합", () => {
  // 회귀 방지 계약(오너 결정 2026-07-15): 표는 3개월인데 그래프는 6개월이라 왼쪽 3개 막대에
  // 대응 숫자가 없던 혼란이 원인이었다. 강조 구간(라벨 bold)이 표의 3개월과 어긋나면 그 혼란이
  // 그대로 되돌아온다.
  it("축 라벨은 6개월 전부 노출한다(중간 달 생략은 축이 불연속으로 오독됨 — 오너 2026-07-24)", () => {
    const { container } = render(<DashboardHome initialData={data({ trend: trend6() })} />);
    const axes = container.querySelectorAll('[data-slot="spark-axis"]');
    expect(axes.length).toBeGreaterThan(0);

    for (const axis of axes) {
      const labels = [...axis.children].map((el) => el.textContent);
      expect(labels).toEqual(["1월", "2월", "3월", "4월", "5월", "6월"]);
    }
  });

  it("강조 구간 라벨만 primary bold — 앞 구간은 중립 뮤트로 남긴다", () => {
    const { container } = render(<DashboardHome initialData={data({ trend: trend6() })} />);
    const axis = container.querySelector('[data-slot="spark-axis"]')!;
    const labels = [...axis.children];

    // 앞 3개월(0~2)은 맥락 — bold 금지
    for (const i of [0, 1, 2]) {
      // 중립 뮤트는 알파 없이 하한 토큰 그대로(T-214 — /60 은 흰 카드 위 2.30:1).
      expect(labels[i].className).toMatch(/(^|\s)text-muted-foreground(\s|$)/);
      expect(labels[i].className).not.toContain("font-bold");
    }
    // 최근 3개월(3~5)은 표와 대응 — primary bold
    for (const i of [3, 4, 5]) {
      expect(labels[i].className).toContain("font-bold");
      expect(labels[i].className).toContain("text-[var(--primary)]");
    }
  });

  // 적자 달(음수 순마진)은 조용히 사라지면 안 된다. 과거 y = H-3-(p/max)*(H-6) 공식은 음수 p를
  // viewBox 밖으로 밀어내 선을 잘라먹었다 — 화면에는 "그 달이 없는" 것처럼 보였다.
  it("적자 달은 0선 아래에 그려진다 — viewBox 밖으로 잘려 사라지지 않는다", () => {
    const H = 22;
    const withLoss = trend6().map((t, i) => (i === 4 ? { ...t, expectedMargin: -1_800_000 } : t));
    const { container } = render(<DashboardHome initialData={data({ trend: withLoss })} />);

    // 순마진(line) 카드의 강조 폴리라인 = 마지막 polyline
    const polylines = [...container.querySelectorAll("svg polyline")];
    const focus = polylines[polylines.length - 1];
    const ys = focus
      .getAttribute("points")!
      .split(" ")
      .map((pair) => Number(pair.split(",")[1]));

    // 모든 좌표가 viewBox(0~22) 안에 있어야 한다 — 잘림 없음
    for (const y of ys) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(H);
    }

    // 적자 달(5월 = 강조 3점 중 가운데)은 0선보다 아래(y가 큼)에 있어야 한다
    const zeroLine = container.querySelector("svg line")!;
    const zeroY = Number(zeroLine.getAttribute("y1"));
    expect(ys[1]).toBeGreaterThan(zeroY);
  });

  // D안(오너 결정 2026-07-15)의 핵심은 "경고를 추가하지 않고 교체한다"는 것이다. 추가하면 카드가
  // 17px 자라고, 그 증가가 적자 유무에 따라 생겼다 사라져 KPI 스트립이 데이터에 따라 점프한다.
  it("적자 달이 있으면 note 줄을 경고로 교체한다 — 줄을 늘리지 않는다", () => {
    const withLoss = trend6().map((t, i) => (i === 4 ? { ...t, expectedMargin: -1_800_000 } : t));
    render(<DashboardHome initialData={data({ trend: withLoss })} />);

    expect(screen.getByText("5월 적자")).toBeInTheDocument();
    // 교체됐으므로 순마진 카드의 상용구 note는 사라져야 한다
    expect(screen.queryByText("진행 중 판단용 추정치")).not.toBeInTheDocument();

    // 경고와 note가 동시에 존재하면 줄이 늘어난 것 = 회귀
    const card = screen.getByText("5월 적자").closest('[data-slot="card"]')!;
    expect(card.textContent).not.toContain("진행 중 판단용 추정치");
  });

  // 0 기준선 도입 시 실수하기 쉬운 지점: 0값 달에 최소 높이를 그냥 주면 top=zeroY가 되어 막대가
  // 0선 '아래로' 매달려 적자처럼 보인다. 부호로 방향을 먼저 정한 뒤 바닥값을 줘야 한다.
  it("캠페인 수가 0인 달의 막대는 0선 위에 최소 높이로 남는다 — 아래로 매달리지 않는다", () => {
    const zeroMonth = trend6().map((t, i) => (i === 2 ? { ...t, campaignCount: 0 } : t));
    const { container } = render(<DashboardHome initialData={data({ trend: zeroMonth })} />);

    // 캠페인 수(bars) 카드 = 막대 스파크라인 SVG
    const svgs = [...container.querySelectorAll('svg[viewBox="0 0 120 22"]')];
    const svg = svgs.find((s) => s.querySelector('rect[rx="1"]'))!;
    const bars = [...svg.querySelectorAll("rect")].filter((r) => r.getAttribute("rx") === "1");
    const zeroBar = bars[2];

    const h = Number(zeroBar.getAttribute("height"));
    const top = Number(zeroBar.getAttribute("y"));
    // 전부 양수(0 포함)면 zeroY = H - PAD = 20
    expect(h).toBeGreaterThanOrEqual(2);
    expect(top + h).toBeLessThanOrEqual(20);
  });

  it("표 밖(앞 3개월) 적자는 경고를 띄우지 않는다 — 지금의 행동을 바꾸지 않는다", () => {
    const oldLoss = trend6().map((t, i) => (i === 0 ? { ...t, expectedMargin: -5_000_000 } : t));
    render(<DashboardHome initialData={data({ trend: oldLoss })} />);
    expect(screen.queryByText(/적자$/)).not.toBeInTheDocument();
    expect(screen.getByText("진행 중 판단용 추정치")).toBeInTheDocument();
  });

  it("전부 흑자면 note를 그대로 두고 경고를 띄우지 않는다", () => {
    render(<DashboardHome initialData={data({ trend: trend6() })} />);
    expect(screen.getByText("진행 중 판단용 추정치")).toBeInTheDocument();
    expect(screen.queryByText(/적자$/)).not.toBeInTheDocument();
  });

  it("전부 흑자면 0선을 그리지 않는다 — 0선이 바닥과 같아 잉크만 늘린다", () => {
    const { container } = render(<DashboardHome initialData={data({ trend: trend6() })} />);
    const axis = container.querySelector('[data-slot="spark-axis"]')!;
    expect(axis.parentElement!.querySelector("svg line")).toBeNull();
  });

  it("--chart-2를 쓰지 않는다 — 그 중간 틸은 차트 계열 구분 색이다", () => {
    const { container } = render(<DashboardHome initialData={data({ trend: trend6() })} />);
    const axis = container.querySelector('[data-slot="spark-axis"]')!;
    const spark = axis.parentElement!;
    expect(spark.innerHTML).not.toContain("--chart-2");
  });
});

describe("DashboardHome", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders missing goals without fabricating a zero-percent achievement rate", () => {
    render(<DashboardHome initialData={data()} />);
    expect(screen.getAllByText("미설정").length).toBeGreaterThan(0);
    expect(screen.queryByText("0.0%")).not.toBeInTheDocument();
  });

  it("does not show recent active month context when the current month has no sales", () => {
    render(<DashboardHome initialData={data()} />);
    expect(screen.queryByText(/최근 실적/)).not.toBeInTheDocument();
  });

  // 「오늘 처리할 일」(2026-10-18): 주문·영업 팔로업·정산 지연·승인대기·데이터 점검을 한 목록으로.
  it("모든 원천이 0건이면 「오늘 처리할 일」이 한 줄로 접힌다", async () => {
    hookState.orders = orderSummary();
    hookState.approvalsCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ tasks: [], settlements: [] }) }),
    );
    render(<DashboardHome initialData={data()} />);
    expect(await screen.findByText("오늘 처리할 일이 없습니다")).toBeInTheDocument();
    // 종전 핵심 업무 탭 카드(축하 빈 상태)와 빠른 정산 창은 흡수됐다.
    expect(screen.queryByText(/오늘 할 일이 모두 완료/)).not.toBeInTheDocument();
  });

  it("원천을 모아 행으로 — 지연된 정산 한 건은 그 캠페인 상세로, 데이터 점검은 아래 탭으로 간다", async () => {
    hookState.orders = orderSummary({ awaitingPo: { lines: 4, campaigns: 2, delayedLines: 0 }, total: 4 });
    hookState.approvalsCount = 2;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ tasks: [{ id: "t-1" }, { id: "t-2" }], settlements: [{ id: "camp-9" }] }),
      }),
    );
    const { container } = render(
      <DashboardHome
        initialData={data({
          dataIntegrityIssues: [
            { campaignId: "c-1", campaignName: "점검캠페인", type: "MISSING_SALES", label: "매출 미입력" },
          ] as unknown as DesktopDashboardData["dataIntegrityIssues"],
        })}
      />,
    );
    const settlement = (await screen.findByText("정산 지연")).closest("a")!;
    expect(settlement).toHaveAttribute("href", "/settlement?campaign=camp-9");
    expect(screen.getByText("영업 팔로업").closest("a")).toHaveAttribute("href", "/outreach");
    expect(screen.getByText("승인대기").closest("a")).toHaveAttribute("href", "/approvals");
    expect(screen.getByText("발주 대기").closest("a")).toHaveAttribute("href", "/order-converter");
    const check = container.querySelector('a[data-row="data-check"]')!;
    expect(check).toHaveAttribute("href", "/#data-check");
    expect(container.querySelector("#data-check")).not.toBeNull();
  });

  // 크론 자가 복구 2단계(2026-10-18): 오너 조치를 기다리는 자동화 작업.
  it("조치대기 자동화 작업이 있으면 「자동화 작업 조치대기」 줄이 자동화 작업 상태로 간다", async () => {
    hookState.orders = orderSummary();
    hookState.approvalsCount = 0;
    hookState.automationWaiting = [
      {
        id: "i-1",
        jobKey: "naver-order-sync",
        kind: "A",
        errorKind: "auth",
        status: "waiting_owner",
        ownerAction: null,
        firstSeenAt: "2026-10-17T00:00:00.000Z",
        normalizedAt: null,
        occurrences: 1,
        cause: null,
        causeConfidence: null,
      },
    ];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ tasks: [], settlements: [] }) }));
    render(<DashboardHome initialData={data()} />);
    const row = (await screen.findByText("자동화 작업 조치대기")).closest("a")!;
    expect(row).toHaveAttribute("href", "/settings/integrations#automation-status");
    expect(screen.getByText("네이버 발주 동기화 · 인증 실패")).toBeInTheDocument();
    hookState.automationWaiting = [];
  });

  it("자동화 작업을 불러오지 못하면 실패 원천에 「자동화 작업 조치대기」를 싣고 「없다」고 하지 않는다", async () => {
    hookState.orders = orderSummary();
    hookState.approvalsCount = 0;
    hookState.automationError = true;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ tasks: [], settlements: [] }) }));
    render(<DashboardHome initialData={data()} />);
    expect(await screen.findByText("자동화 작업 조치대기 건수를 불러오지 못했습니다.")).toBeInTheDocument();
    expect(screen.queryByText("오늘 처리할 일이 없습니다")).not.toBeInTheDocument();
    hookState.automationError = false;
  });

  it("시트 연동이 끊기면 줄을 보이고, 상태를 못 읽으면 실패 원천에 싣는다", async () => {
    hookState.orders = orderSummary();
    hookState.approvalsCount = 0;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ tasks: [], settlements: [] }) }));
    hookState.sheetFeedStall = { kind: "no-arrival", at: "2026-12-17T16:30:00.000Z" };
    const first = render(<DashboardHome initialData={data()} />);
    expect(await screen.findByText(/통장 거래가 12-\u206018 이후 시트에서 오지 않았어요/)).toBeInTheDocument();
    first.unmount();
    hookState.sheetFeedStall = null;
    hookState.sheetFeedError = true;
    render(<DashboardHome initialData={data()} />);
    expect(await screen.findByText("통장 연동 건수를 불러오지 못했습니다.")).toBeInTheDocument();
    hookState.sheetFeedError = false;
  });

  // 오너 2026-10-06: 퍼널 트랙의 빈 구간이 slate-100(흰 카드 대비 1.09:1)이라 안 보였다 → slate-300.
  // 약한 행이 --chart-2 @.45 로 남으면 slate-300 위 대비가 1.58 로 묻힌다 — 네이비 농도 사다리(1 / .6)로 고정.
  it("영업 전환 퍼널은 보이는 트랙(slate-300) 위에 네이비 농도 사다리로 그린다", () => {
    const { container } = render(
      <DashboardHome initialData={data({ outreach90d: { total: 40, responded: 18, confirmed: 6, converted: 6 } })} />,
    );
    const card = screen.getByText("최근 90일 영업 전환").closest('[data-slot="card"]') ?? container;
    const tracks = [...card.querySelectorAll("div.h-2\\.5.rounded-full")];
    expect(tracks).toHaveLength(3);
    for (const track of tracks) {
      expect(track.className).toContain("bg-slate-300");
      expect(track.className).not.toContain("bg-slate-100");
      const fill = track.firstElementChild as HTMLElement;
      expect(fill.style.backgroundColor).toBe("var(--chart-1)");
    }
    expect(tracks.map((t) => (t.firstElementChild as HTMLElement).style.opacity)).toEqual(["0.6", "0.6", "1"]);
  });

  it("does not render lagging indicators on the realtime board", () => {
    render(<DashboardHome initialData={data()} />);
    expect(screen.queryByText("확정 손익")).not.toBeInTheDocument();
    expect(screen.queryByText("정산 노출액")).not.toBeInTheDocument();
  });

  // v5 3-Zone 밴드 구조 — 첫 밴드는 단일 연속 원장 KPI 스트립
  it("첫 밴드는 단일 연속 원장 KPI 스트립(이번 달 거래액·연간 매출 누적 등)이다", () => {
    const { container } = render(<DashboardHome initialData={data()} />);
    const stack = container.querySelector("main > div.space-y-6")!;
    // 맨 위에 범위 안내 줄은 없고, 첫 밴드(kpi-strip)가 곧 첫 줄이다.
    const firstBand = stack.querySelector('[data-band="kpi-strip"]')!;
    expect(firstBand).not.toBeNull();
    expect(firstBand.contains(screen.getByRole("heading", { name: "이번 달 거래액" }))).toBe(true);
    expect(firstBand.contains(screen.getByRole("heading", { name: "연간 매출 누적" }))).toBe(true);
    expect(firstBand.contains(screen.getByRole("heading", { name: "예상 매출총이익" }))).toBe(true);
    expect(firstBand.contains(screen.getByRole("heading", { name: "월 환산 캠페인 수" }))).toBe(true);
    // 진한 청록 목표 판이 거래액·연간 누적 두 칸을 한 덩어리로 묶고, 페이지에서 유일하게 가장 높이 뜬다.
    const hero = firstBand.querySelector('[data-slot="goal-hero"]')!;
    expect(hero).not.toBeNull();
    expect(hero.contains(screen.getByRole("heading", { name: "이번 달 거래액" }))).toBe(true);
    expect(hero.contains(screen.getByRole("heading", { name: "연간 매출 누적" }))).toBe(true);
    expect(hero).toHaveClass("bg-hero-deep", "shadow-soft-lg");
    expect(container.querySelectorAll(".shadow-soft-lg")).toHaveLength(1);
  });

  it("밴드 순서 — 목표 판·지표 → 차트·오늘 처리할 일 → 일정·점검 → 과세기준·영업 전환", () => {
    const { container } = render(<DashboardHome initialData={data()} />);
    const stack = container.querySelector("main > div.space-y-6")!;
    const bands = [...stack.querySelectorAll(":scope > [data-band]")].map((el) => el.getAttribute("data-band"));
    expect(bands).toEqual(["kpi-strip", "ops-core", "schedule-checks", "aux-metrics"]);
    // 2줄: 거래액 차트 + 오늘 처리할 일 (일정 커버리지는 3줄로 옮겼다)
    const opsCore = stack.querySelector('[data-band="ops-core"]')!;
    expect(opsCore.querySelector('[data-band="sales-chart"]')).not.toBeNull();
    expect(opsCore.contains(screen.getByRole("heading", { name: "오늘 처리할 일" }))).toBe(true);
    expect(opsCore.contains(screen.getByRole("heading", { name: "일정 커버리지" }))).toBe(false);
    // 3줄: 일정 커버리지 → 다가올 14일 일정 + 점검(#data-check)
    const scheduleChecks = stack.querySelector('[data-band="schedule-checks"]')!;
    expect(scheduleChecks.contains(screen.getByRole("heading", { name: "일정 커버리지" }))).toBe(true);
    expect(scheduleChecks.contains(screen.getByRole("heading", { name: "다가올 14일 일정" }))).toBe(true);
    expect(scheduleChecks.querySelector("#data-check")).not.toBeNull();
    // 4줄: 과세기준매출 + 최근 90일 영업 전환 — 탭 뒤가 아니라 항상 보인다
    const aux = stack.querySelector('[data-band="aux-metrics"]')!;
    expect(aux.textContent).toContain("과세기준매출");
    expect(aux.textContent).toContain("최근 90일 영업 전환");
  });

  it("「오늘 처리할 일」 데이터 점검 행의 목적지(#data-check)가 재배치 뒤에도 남는다", () => {
    const { container } = render(<DashboardHome initialData={data()} />);
    const anchor = container.querySelector("#data-check")!;
    expect(anchor).not.toBeNull();
    expect(anchor.textContent).toContain("데이터 점검");
  });

  it("활성 셀러 카드는 없다 — 판단을 바꾸지 않는 개수 카드(오너 2026-10-17)", () => {
    render(<DashboardHome initialData={data()} />);
    expect(screen.queryByText("활성 셀러 현황")).not.toBeInTheDocument();
    expect(screen.queryByText(/재계약 검토/)).not.toBeInTheDocument();
  });

  it("자동화 작업 상태(구 시스템 레이더)는 대시보드에 없다 — 설정 → 외부 연동 진단으로 옮겼다", () => {
    render(<DashboardHome initialData={data()} />);
    expect(screen.queryByText("자동화 작업 상태")).not.toBeInTheDocument();
    expect(screen.queryByText("시스템 레이더")).not.toBeInTheDocument();
  });

  it("데스크톱 대시보드 맨 위에 범위 안내 줄이 없다 — 첫 줄이 곧 핵심 실적 밴드다", () => {
    const { container } = render(<DashboardHome initialData={data()} />);
    const stack = container.querySelector("main > div.space-y-6")!;
    expect(stack.firstElementChild?.getAttribute("data-band")).toBe("kpi-strip");
    expect(container.textContent).not.toContain("드랍 캠페인 제외");
    // 히어로 짧은 캡션 두 개(모바일 히어로가 여전히 쓴다)도 데스크톱에는 없다.
    expect(container.textContent).not.toContain(DASHBOARD_SCOPE_CAPTION);
    expect(container.textContent).not.toContain(DASHBOARD_YTD_SCOPE_CAPTION);
  });

  it("거래액 차트에 범례가 있다 — 계열을 색만으로 가르지 않는다", () => {
    const { container } = render(<DashboardHome initialData={data({ trend: trend6() })} />);
    const legend = container.querySelector('[data-slot="chart-legend"]')!;
    expect(legend).not.toBeNull();
    expect(legend.textContent).toContain("총거래액");
    expect(legend.textContent).toContain("매출총이익");
  });

  it("매출총이익 막대는 청록 면색이다 — 대기 주황(--chart-4 = --status-pending 값)은 심각도 축이라 쓰지 않는다", () => {
    const { container } = render(<DashboardHome initialData={data({ trend: trend6() })} />);
    const legend = container.querySelector('[data-slot="chart-legend"]')!;
    expect(legend.innerHTML).toContain("var(--fill-teal-1)");
    expect(legend.innerHTML).not.toContain("--chart-4");
    expect(container.innerHTML).not.toContain("var(--chart-4)");
    // 막대 fill 은 chartConfig → ChartContainer 의 --color-expectedMargin 으로 흐르는데 jsdom 은 차트를
    // 그리지 않는다(크기 0) — 그래서 막대 색의 출처인 chartConfig 줄을 소스에서 고정한다. 범례·툴팁 견본과 같은 토큰.
    const src = readFileSync(join(__dirname, "..", "dashboard-home.tsx"), "utf8");
    expect(src).toMatch(/expectedMargin:\s*\{\s*label:\s*"매출총이익",\s*color:\s*"var\(--fill-teal-1\)"\s*\}/);
  });

  // 2026-10-18 최종 리뷰 묶음 — 첫 밴드 배치·잘림, 차트 가장자리 대비, 축 눈금.
  it("운영 코어 밴드는 그리드 items-stretch 로 배치된다", () => {
    const { container } = render(<DashboardHome initialData={data()} />);
    const band = container.querySelector('[data-band="ops-core"]')!;
    expect(band).toHaveClass("items-stretch");
    expect(band.contains(screen.getByRole("heading", { name: "오늘 처리할 일" }))).toBe(true);
    // 거래액 추이와 오늘 처리할 일만 한 줄에 선다 — 일정 커버리지가 그 줄에 없어야 두 카드 높이가 같다.
    expect(band.contains(screen.getByRole("heading", { name: "일정 커버리지" }))).toBe(false);
    // 오늘 처리할 일 카드가 열의 높이를 채워(flex-1) 거래액 추이 카드와 높이가 같다.
    const today = screen.getByRole("heading", { name: "오늘 처리할 일" }).closest('[data-slot="card"]')!;
    expect(today).toHaveClass("flex-1");
    const column = today.parentElement!;
    expect(column.children).toHaveLength(1);
  });

  it("일정 커버리지는 3줄 왼쪽 열에서 다가올 14일 일정 위에 선다 — 일정 카드가 남는 높이를 채운다", () => {
    const { container } = render(<DashboardHome initialData={data()} />);
    const band = container.querySelector('[data-band="schedule-checks"]')!;
    const coverage = screen.getByRole("heading", { name: "일정 커버리지" }).closest('[data-slot="card"]')!;
    const schedule = band.querySelector('[data-band="schedule"]')!;
    expect(coverage.parentElement).toBe(schedule.parentElement);
    expect(coverage.compareDocumentPosition(schedule) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(schedule).toHaveClass("flex-1");
  });

  it("실적 카드 당월 줄은 증감을 값 아래로 내릴 수 있다 — 월 라벨과 겹치지 않게", () => {
    const { container } = render(<DashboardHome initialData={data({ trend: trend6() })} />);
    const rows = [...container.querySelectorAll('[data-slot="metric-current-row"]')];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const group = row.lastElementChild!;
      expect(group).toHaveClass("flex-wrap", "min-w-0");
    }
  });

  it("「확정 N건 · 확정률」은 좁으면 줄을 바꾸고 전문을 title 로도 남긴다", () => {
    render(<DashboardHome initialData={data({ outreach90d: { total: 40, responded: 18, confirmed: 6, converted: 6 } })} />);
    const line = screen.getByText(/^확정 6건 · 확정률/);
    expect(line).not.toHaveClass("truncate");
    expect(line).toHaveAttribute("title", "확정 6건 · 확정률 15.0%");
  });

  it("매출총이익 막대·견본은 --chart-2 테두리로 흰 카드 위 가장자리 대비를 낸다", () => {
    const { container } = render(<DashboardHome initialData={data({ trend: trend6() })} />);
    const legend = container.querySelector('[data-slot="chart-legend"]')!;
    expect(legend.innerHTML).toContain("border-color: var(--chart-2)");
    const src = readFileSync(join(__dirname, "..", "dashboard-home.tsx"), "utf8");
    const marginBars = src.match(/<Bar dataKey="expectedMargin"[^>]*>/g) ?? [];
    expect(marginBars).toHaveLength(2);
    for (const bar of marginBars) expect(bar).toContain('stroke="var(--chart-2)" strokeWidth={1}');
  });

  it("Y축 눈금은 1억 이상을 「억」으로 쓴다", () => {
    expect(formatAxisWon(0)).toBe("0만");
    expect(formatAxisWon(50_000_000)).toBe("5000만");
    expect(formatAxisWon(100_000_000)).toBe("1억");
    expect(formatAxisWon(150_000_000)).toBe("1.5억");
    expect(formatAxisWon(225_000_000)).toBe("2.25억");
    expect(formatAxisWon(300_000_000)).toBe("3억");
  });

  it("월 환산 캠페인 수는 소수 첫째 자리(5.5건)를 반올림하지 않고 그대로 표시한다", () => {
    render(
      <DashboardHome
        initialData={data({
          scale: {
            weightedCampaignCount: 5.5,
            operatingDays: 20,
            prevWeightedCampaignCount: 3.3,
            prevOperatingDays: 14,
            prevPrevWeightedCampaignCount: 2.0,
          },
        })}
      />,
    );
    expect(screen.getByRole("heading", { name: "월 환산 캠페인 수" })).toBeInTheDocument();
    expect(screen.getByText("5.5건")).toBeInTheDocument();
  });

  it("점검 카드의 기본 탭은 이슈가 있든 없든 데이터 점검 — 영업 전환·과세기준은 탭이 아니라 항상 보인다", () => {
    const { unmount } = render(
      <DashboardHome
        initialData={data({
          outreach90d: { total: 0, responded: 0, confirmed: 0, converted: 0 },
          dataIntegrityIssues: [
            {
              campaignId: "c-1",
              campaignName: "테스트 캠페인",
              type: "MISSING_SALES",
              label: "실제 매출 누락",
            },
          ],
        })}
      />,
    );
    expect(screen.getByRole("tab", { name: /데이터 점검/ })).toHaveAttribute("aria-selected", "true");
    unmount();

    const { container } = render(
      <DashboardHome
        initialData={data({
          outreach90d: { total: 40, responded: 18, confirmed: 6, converted: 6 },
          dataIntegrityIssues: [],
        })}
      />,
    );
    expect(screen.getByRole("tab", { name: /데이터 점검/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: /영업 전환/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /과세기준/ })).not.toBeInTheDocument();
    // 누르지 않아도 두 카드의 내용이 보인다.
    expect(screen.getByRole("heading", { name: "최근 90일 영업 전환" })).toBeInTheDocument();
    expect(container.querySelector('[data-testid="taxable-revenue-card"]')).not.toBeNull();
  });

  it("목표 판 달성률 색 — 달성 모래색 · 정상 무채색 · 심각 분홍, 숫자와 진행 막대가 같은 밴드를 탄다", () => {
    const cases: Array<[number | null, string, string]> = [
      [115_000_000, "text-accent-achieve-soft", "bg-accent-achieve"],
      [64_000_000, "text-goal-miss", "bg-goal-miss"],
      [88_000_000, "text-white/70", "bg-white/50"],
    ];
    for (const [monthActual, textClass, fillClass] of cases) {
      const { container, unmount } = render(
        <DashboardHome
          initialData={data({ goals: { ...data().goals, monthTarget: 100_000_000, monthActual: monthActual! } })}
        />,
      );
      const month = container.querySelector('[data-goal="month"]')!;
      expect(month.querySelector('[data-slot="goal-rate"]')).toHaveClass(textClass);
      expect(month.querySelector('[data-slot="goal-fill"]')).toHaveClass(fillClass);
      unmount();
    }

    const { container } = render(<DashboardHome initialData={data()} />);
    const unsetRate = container.querySelector('[data-goal="month"] [data-slot="goal-rate"]')!;
    expect(unsetRate).toHaveTextContent("미설정");
    expect(unsetRate).toHaveClass("text-white/60");
  });

  it("목표 판 아래 줄은 같은 해의 지난 두 달을 보이고, 보일 달이 없으면(1월) 줄 자체가 없다", () => {
    const { container, unmount } = render(<DashboardHome initialData={data({ selectedMonth: "2026-06" })} />);
    const history = container.querySelector('[data-slot="goal-history"]')!;
    expect(history).not.toBeNull();
    expect(history.textContent).toContain("5월");
    expect(history.textContent).toContain("4월");
    unmount();

    const february = render(<DashboardHome initialData={data({ selectedMonth: "2026-02" })} />);
    const febHistory = february.container.querySelector('[data-slot="goal-history"]')!;
    expect(febHistory).not.toBeNull();
    expect(febHistory.textContent).toContain("1월");
    expect(febHistory.textContent).not.toContain("12월");
    february.unmount();

    const january = render(<DashboardHome initialData={data({ selectedMonth: "2026-01" })} />);
    expect(january.container.querySelector('[data-slot="goal-history"]')).toBeNull();
  });

  it("「월별 추이 및 보조 점검」 구분 글자는 없다", () => {
    const { container } = render(<DashboardHome initialData={data()} />);
    expect(container.textContent).not.toContain("월별 추이 및 보조 점검");
  });
});
