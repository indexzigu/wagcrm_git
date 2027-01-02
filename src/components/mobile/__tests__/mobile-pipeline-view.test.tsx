// @vitest-environment jsdom
import { beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import {
  MobilePipelineView,
  buildMobilePipelineEntities,
} from "../mobile-pipeline-view";
import { buildDailySales, dailyBars } from "../mobile-daily-sales";
import { manwonText } from "../mobile-campaign-parts";
import type { CampaignRow } from "@/lib/crm-types";
import type { PulseDaily } from "@/lib/mobile-pulse-data";

const pulse = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@/hooks/useMobilePulse", () => ({ useMobilePulse: () => pulse.current }));

function makeCampaign(overrides: Partial<CampaignRow> = {}): CampaignRow {
  return {
    id: "camp-1",
    dealId: "deal-1",
    sellerId: "seller-1",
    dealName: "글로우 앰플",
    partnerName: "코링코",
    sellerName: "미나",
    snsType: "INSTAGRAM",
    snsHandle: "@mina_beauty",
    startDate: "2026-07-01",
    endDate: "2026-07-05",
    salesChannel: "OWN_MALL",
    baseNaverLink: "",
    generatedTrackingLink: "",
    actualSales: null,
    totalMarginRate: 30,
    sellerMarginRate: 10,
    netMarginRate: 20,
    status: "ACTIVE",
    isManualMargin: false,
    assignedTo: null,
    updatedAt: "2026-07-01T00:00:00Z",
    followerHistory: [],
    activityHistory: [],
    notes: [],
    ...overrides,
  } as CampaignRow;
}

const viewProps = {
  searchQuery: "",
  setSearchQuery: () => {},
};

describe("buildMobilePipelineEntities — 조합 캠페인 그룹 1카드 병합", () => {
  it("같은 groupId 멤버 2건 이상이면 그룹 엔티티 1개로 병합한다 (라벨=첫판매 조건 이름 외 N-1, 기간 min~max, 대표 상태)", () => {
    const entities = buildMobilePipelineEntities([
      makeCampaign({
        id: "a",
        groupId: "g1",
        dealName: "앰플",
        startDate: "2026-07-01",
        endDate: "2026-07-05",
        status: "CLOSED",
        actualSales: 100,
      }),
      makeCampaign({
        id: "b",
        groupId: "g1",
        dealName: "세럼",
        startDate: "2026-07-03",
        endDate: "2026-07-10",
        status: "ACTIVE",
        actualSales: 50,
      }),
      makeCampaign({ id: "c", dealName: "단독 판매 조건" }),
    ]);

    expect(entities).toHaveLength(2);
    const group = entities[0];
    expect(group.kind).toBe("group");
    // 일정탭과 동일한 `group:${groupId}` 키 규약
    expect(group.key).toBe("group:g1");
    expect(group.memberCount).toBe(2);
    expect(group.displayRow.dealName).toBe("앰플 외 1");
    // 기간 = 멤버 min(startDate) ~ max(endDate)
    expect(group.displayRow.startDate).toBe("2026-07-01");
    expect(group.displayRow.endDate).toBe("2026-07-10");
    // 대표 상태 = 가장 덜 진행된 멤버 (ACTIVE < CLOSED)
    expect(group.status).toBe("ACTIVE");
    expect(group.displayRow.status).toBe("ACTIVE");
    // 실매출은 멤버 합산
    expect(group.displayRow.actualSales).toBe(150);
    // 상세 열기용 대표는 합성 행이 아니라 실제 첫 멤버 행
    expect(group.representative.id).toBe("a");
    expect(group.representative.dealName).toBe("앰플");
  });

  it("그룹 멤버가 1건뿐이면 개별 캠페인 엔티티로 폴백한다", () => {
    const entities = buildMobilePipelineEntities([
      makeCampaign({ id: "a", groupId: "g1" }),
      makeCampaign({ id: "c", dealName: "단독 판매 조건" }),
    ]);
    expect(entities).toHaveLength(2);
    expect(entities[0].kind).toBe("campaign");
    expect(entities[0].key).toBe("a");
    expect(entities[0].memberCount).toBe(1);
  });

  it("판매 중인 멤버가 있으면 나머지가 준비 중이어도 팔리는 묶음이다", () => {
    const [entity] = buildMobilePipelineEntities([
      makeCampaign({ id: "a", groupId: "g1", status: "ACTIVE" }),
      makeCampaign({ id: "b", groupId: "g1", status: "PREPARATION" }),
    ]);
    expect(entity).toMatchObject({ status: "PREPARATION", selling: true });
    // 꼬리표는 이미 팔고 있는 멤버로 판정한다. 합성 행이면 지난 시작일이 「오픈준비 지남」이 된다.
    expect(entity.tagRow.status).toBe("ACTIVE");
  });

  it("멤버 실매출이 전부 null이면 그룹 실매출도 null을 유지한다", () => {
    const entities = buildMobilePipelineEntities([
      makeCampaign({ id: "a", groupId: "g1", actualSales: null }),
      makeCampaign({ id: "b", groupId: "g1", actualSales: null, dealName: "세럼" }),
    ]);
    expect(entities[0].displayRow.actualSales).toBeNull();
  });

  it("최저가 위반은 멤버 중 하나라도 있으면 그룹에 승격되고 위반 판매 조건 수는 합산된다", () => {
    const entities = buildMobilePipelineEntities([
      makeCampaign({ id: "a", groupId: "g1", hasPriceViolation: false, violatedDealCount: 0 }),
      makeCampaign({
        id: "b",
        groupId: "g1",
        dealName: "세럼",
        hasPriceViolation: true,
        violatedDealCount: 2,
      }),
    ]);
    expect(entities[0].displayRow.hasPriceViolation).toBe(true);
    expect(entities[0].displayRow.violatedDealCount).toBe(2);
  });
});

const DAILY: PulseDaily = {
  today: "2026-07-04",
  truncated: false,
  campaigns: [
    { campaignId: "a", days: [["2026-07-01", 100_000], ["2026-07-04", 200_000]] },
    { campaignId: "b", days: [["2026-07-04", 300_000]] },
    { campaignId: "c", days: [["2026-07-03", 900_000], ["2026-07-04", 400_000]] },
  ],
};

const campaigns = [
  makeCampaign({ id: "a", groupId: "g1", dealName: "앰플", roundNumber: 2 }),
  makeCampaign({ id: "b", groupId: "g1", dealName: "세럼", status: "CLOSED" }),
  makeCampaign({ id: "c", dealName: "크림" }),
  makeCampaign({ id: "d", dealName: "연동없음" }),
];

beforeEach(() => {
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  pulse.current = { data: { daily: DAILY }, isError: false, isFetching: false, refetch: vi.fn() };
});

describe("일별 매출 계산", () => {
  it("묶음은 멤버 매출을 더하고, 주문이 연결되지 않은 캠페인은 0원이 아니라 모름이다", () => {
    const rows = buildDailySales(buildMobilePipelineEntities(campaigns), DAILY);
    expect(rows[0].byDate!.get("2026-07-04")).toBe(500_000);
    expect(rows[2].byDate).toBeNull();
    expect(rows.map((row) => row.partial)).toEqual([false, false, false]);
    // 멤버 하나의 매출을 모르면 누적이 조합 전체가 아니다.
    const half = { ...DAILY, campaigns: DAILY.campaigns.filter((entry) => entry.campaignId !== "b") };
    expect(buildDailySales(buildMobilePipelineEntities(campaigns), half)[0].partial).toBe(true);
  });

  it("연결됐지만 아직 안 팔린 캠페인은 0원이다", () => {
    const daily = { ...DAILY, campaigns: [{ campaignId: "c", days: [] }] };
    expect(buildDailySales(buildMobilePipelineEntities([campaigns[2]]), daily)[0].byDate!.size).toBe(0);
  });

  it("막대는 오늘로 끝나고 21개를 넘지 않는다", () => {
    const rows = buildDailySales(buildMobilePipelineEntities(campaigns), DAILY);
    expect(dailyBars(rows, "2026-07-04").map((bar) => bar.date)).toEqual(["2026-07-01", "2026-07-02", "2026-07-03", "2026-07-04"]);
    expect(dailyBars(rows, "2026-08-30")).toHaveLength(21);
  });
});

describe("금액 표기", () => {
  it.each([
    [0, "0원"],
    [9_500, "9,500원"],
    [13_704_000, "1,370만원"],
    [99_996_000, "1억원"],
    [168_410_000, "1억 6,841만원"],
    [-1_200_000, "-120만원"],
  ])("%d → %s", (amount, text) => expect(manwonText(amount)).toBe(text));
});

describe("MobilePipelineView", () => {
  const renderView = (props: Partial<Parameters<typeof MobilePipelineView>[0]> = {}) =>
    render(<MobilePipelineView campaigns={campaigns} onOpenCampaign={() => {}} {...viewProps} {...props} />);
  const names = () => screen.getAllByRole("listitem").map((item) => item.textContent ?? "");

  it("오늘 많이 판 순서로 세우고 묶음은 한 줄이다. 모르는 캠페인은 맨 아래다", () => {
    renderView();
    const rows = names();
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("세럼 외 1");
    expect(rows[0]).toContain("미나");
    expect(rows[0]).toContain("50만원");
    expect(rows[0]).toContain("60만원누적");
    expect(rows[1]).toContain("크림");
    expect(rows[2]).toContain("하루 매출 모름");
    expect(screen.getByRole("button", { name: /^판매중 3$/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("날짜를 옮기면 그날 합계·누적·순위가 바뀐다", () => {
    renderView();
    const slider = screen.getByRole("slider", { name: "날짜" });
    expect(slider).toHaveAttribute("aria-valuetext", "오늘 90만원");
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider).toHaveAttribute("aria-valuetext", "7.3 금 90만원");
    expect(names()[0]).toContain("크림");
    fireEvent.keyDown(slider, { key: "Home" });
    expect(slider).toHaveAttribute("aria-valuetext", "7.1 수 10만원");
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider).toHaveAttribute("aria-valuenow", "0");
  });

  it("조회 상한에 걸리면 누적을 전 기간으로 말하지 않는다", () => {
    pulse.current = { ...pulse.current, data: { daily: { ...DAILY, truncated: true } } };
    renderView();
    expect(screen.getByText(/최근 90일 누적/)).toBeInTheDocument();
  });

  it("줄을 누르면 합성 행이 아니라 실제 첫 멤버를 연다", () => {
    const onOpenCampaign = vi.fn();
    renderView({ onOpenCampaign });
    fireEvent.click(screen.getByText("외 1"));
    expect(onOpenCampaign.mock.calls[0][0]).toBe(campaigns[1]);
  });

  it("매출을 못 읽으면 0원이 아니라 다시 불러오기를 보인다", () => {
    const refetch = vi.fn();
    pulse.current = { data: undefined, isError: true, isFetching: false, refetch };
    renderView();
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "다시 불러오기" }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    // 매출만 모를 뿐 판매중 캠페인은 그대로 있다.
    expect(names()).toHaveLength(3);
    expect(names().join()).not.toContain("만원");
  });

  it("탭은 상태로 나뉘고 판매마감은 정산대기 아래에 따로 묶인다", () => {
    renderView({
      campaigns: [
        makeCampaign({ id: "p", dealName: "준비", status: "PREPARATION", startDate: "2026-08-09" }),
        makeCampaign({ id: "u", dealName: "날짜없음", status: "PREPARATION", periodUnset: true }),
        makeCampaign({ id: "x", dealName: "마감", status: "CLOSED", actualSales: 5_000_000 }),
        makeCampaign({ id: "w", dealName: "대기", status: "SETTLEMENT_WAIT" }),
        makeCampaign({ id: "z", dealName: "끝", status: "COMPLETED", actualSales: null }),
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "세팅대기 2" }));
    expect(names()[0]).toContain("8월9");
    expect(names()[1]).toContain("미정");
    fireEvent.click(screen.getByRole("button", { name: "정산대기 2" }));
    expect(screen.getByText("대기")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "판매마감" })).toHaveTextContent("500만원");
    fireEvent.click(screen.getByRole("button", { name: "정산완료 1" }));
    expect(screen.getByText("총거래액미입력")).toBeInTheDocument();
  });
});
