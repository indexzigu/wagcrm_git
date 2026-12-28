// @vitest-environment jsdom
/**
 * 「색만으로 전달하지 않는다」(WCAG 1.4.1) 회귀 — interfaces 점검 묶음 F(2026-09-24).
 *
 * 보고서 #11·#12 의 표면들이 상태를 **색 하나로만** 말하고 있었다. 각 표면에 텍스트·모양
 * 캐리어를 얹었고, 여기서는 그 캐리어가 **실제 DOM 에** 나오는지를 본다(소스 그렙이 아니라
 * 렌더 결과). 색 자체는 각 표면의 기존 계약 테스트가 소유한다 — 여기선 색이 사라져도
 * 신호가 남는가만 본다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

import { CampaignCard } from "../campaign-card";
import { SettlementCompletedTable } from "../settlement-completed-table";
import { LinkDetailSheet } from "../inflow-report-client";
import { SystemRadarCard } from "../system-radar-card";
import { CalendarView, type CalendarCampaign } from "../calendar-view";
import { SellerGrowthChart } from "../seller-growth-chart";
import { PnlWaterfallCard } from "../pnl-waterfall";
import { campaignStatusLabels, type CampaignRow } from "@/lib/crm-types";
import type { InflowLinkRow } from "@/lib/inflow-report";
import { KNOWN_JOBS } from "@/lib/cron-jobs";
import type { PnlReportData } from "@/lib/pnl-report";
import { PROFIT_TONE_FILL, PROFIT_TONE_TEXT_DENSE } from "@/lib/profit-tone";

function makeCampaign(overrides: Partial<CampaignRow> = {}): CampaignRow {
  return {
    id: "camp-1",
    dealId: "deal-1",
    sellerId: "seller-1",
    dealName: "딜",
    partnerName: "거래처",
    sellerName: "셀러",
    snsType: "INSTAGRAM",
    snsHandle: "@x",
    startDate: "2026-09-20",
    endDate: "2026-09-26",
    salesChannel: "OWN_MALL",
    baseNaverLink: "",
    generatedTrackingLink: "",
    actualSales: 1,
    totalMarginRate: 30,
    sellerMarginRate: 10,
    netMarginRate: 20,
    status: "ACTIVE",
    isManualMargin: false,
    assignedTo: null,
    updatedAt: "2026-09-25T00:00:00Z",
    followerHistory: [],
    activityHistory: [],
    notes: [],
    checklistSummary: {
      status: "ACTIVE",
      checkedCount: 0,
      totalCount: 0,
      requiredCheckedCount: 0,
      requiredTotalCount: 0,
      nextItemLabel: null,
      isComplete: false,
    },
    ...overrides,
  } as CampaignRow;
}

const noop = () => {};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("CampaignCard — 긴급도·할 일 배지가 색 말고 문구로도 말한다", () => {
  // ACTIVE 의 할 일 기한 = endDate(offset 0) = 09-26. 날짜만 가짜로 돌린다(findBy* 보존).
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));

  function renderAt(iso: string) {
    vi.setSystemTime(new Date(iso));
    return render(
      <CampaignCard campaign={makeCampaign()} onOpen={noop} onDelete={noop} onDuplicate={noop} />,
    );
  }

  it("기한이 지나면 배지에 「지연」, 날짜 줄에 sr-only 「종료일 지남」", () => {
    renderAt("2026-09-27T03:00:00Z");
    expect(screen.getByText(/판매마감\s*09\.26\s*지연/)).toBeTruthy();
    expect(screen.getByText(/종료일 지남/).className).toContain("sr-only");
  });

  it("기한이 오늘이면 날짜 대신 「오늘」, 날짜 줄에 sr-only 「종료 임박」", () => {
    renderAt("2026-09-26T03:00:00Z");
    expect(screen.getByText(/판매마감\s*오늘/)).toBeTruthy();
    expect(screen.queryByText(/지연$/)).toBeNull();
    expect(screen.getByText(/종료 임박/).className).toContain("sr-only");
  });

  it("판매중이고 여유가 있으면 마감 날짜 대신 남은 날을 말하고, 긴급 문구는 없다(오너 승인 2026-12-27)", () => {
    renderAt("2026-09-10T03:00:00Z");
    const left = screen.getByText("16일 남음");
    expect(left.className).not.toContain("text-status-caution");
    expect(screen.queryByText(/판매마감/)).toBeNull();
    expect(screen.getByText(/^판매 \d+일 중 \d+일째$/).className).toContain("sr-only");
    expect(screen.queryByText(/종료일 지남|종료 임박/)).toBeNull();
  });
});

describe("CampaignCard — 남은 날 표시는 판매중 카드만", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));

  it("3일 이하로 남으면 주의색이고, 빠진 것 표시는 그대로 남는다", () => {
    vi.setSystemTime(new Date("2026-09-23T03:00:00Z"));
    render(
      <CampaignCard campaign={makeCampaign({ actualSales: null })} onOpen={noop} onDelete={noop} onDuplicate={noop} />,
    );
    expect(screen.getByText("3일 남음").className).toContain("text-status-caution");
    expect(screen.getByText("총거래액미입력")).toBeTruthy();
  });

  it("다른 상태와 기간 미정은 남은 날을 쓰지 않는다", () => {
    vi.setSystemTime(new Date("2026-09-10T03:00:00Z"));
    const { rerender } = render(
      <CampaignCard campaign={makeCampaign({ status: "SETTLEMENT_WAIT" })} onOpen={noop} onDelete={noop} onDuplicate={noop} />,
    );
    expect(screen.getByText(/정산확인\s*10\.06/)).toBeTruthy();
    expect(screen.queryByText(/일 남음/)).toBeNull();
    rerender(
      <CampaignCard campaign={makeCampaign({ periodUnset: true })} onOpen={noop} onDelete={noop} onDuplicate={noop} />,
    );
    expect(screen.queryByText(/일 남음/)).toBeNull();
  });
});

describe("SettlementCompletedTable — 개인 셀러는 행 틴트가 아니라 「개인」 라벨", () => {
  const props = {
    reportCampaigns: [],
    onSelectCampaign: noop,
    selectedIds: [],
    onToggleRow: noop,
    onToggleAll: noop,
  };

  it("개인 셀러 행에만 라벨이 붙고, 어떤 행에도 amber 틴트가 없다", () => {
    const { container } = render(
      <SettlementCompletedTable
        {...props}
        campaigns={[
          makeCampaign({ id: "ind", sellerName: "개인셀러", sellerTaxType: "INDIVIDUAL", status: "COMPLETED" } as Partial<CampaignRow>),
          makeCampaign({ id: "biz", sellerName: "사업자셀러", sellerTaxType: "BUSINESS", status: "COMPLETED" } as Partial<CampaignRow>),
        ]}
      />,
    );
    const rows = Array.from(container.querySelectorAll("tbody tr"));
    expect(rows).toHaveLength(2);
    const [ind, biz] = rows as HTMLElement[];
    expect(within(ind).getByText("개인")).toBeTruthy();
    expect(within(biz).queryByText("개인")).toBeNull();
    for (const row of rows) expect(row.className).not.toMatch(/amber/);
  });
});

describe("LinkDetailSheet 시간대별 — 0 과 소량을 모양으로 가르고, 값을 텍스트 대안에 싣는다", () => {
  const byHour = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    clicks: hour === 20 ? 12 : hour === 9 ? 1 : 0,
  }));

  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              stats: {
                totalClicks: 13,
                visitDays: 1,
                botClicks: 0,
                byChannel: [],
                byDevice: [],
                bySub: [],
                byHour,
                byDay: [],
              },
            }),
            { status: 200 },
          ),
      ),
    );
  });

  it("aria-label 이 최다 시간대와 클릭 있는 시간대를 말하고, 0 칸은 채운 막대가 없다", async () => {
    render(
      <LinkDetailSheet
        link={{ code: "abc", shortUrl: "https://go.example/abc" } as InflowLinkRow}
        onOpenChange={noop}
      />,
    );
    const chart = await screen.findByRole("img", { name: /시간대별 클릭 분포/ });
    const label = chart.getAttribute("aria-label") ?? "";
    expect(label).toContain("가장 많은 시간대 20시 12회");
    expect(label).toContain("클릭이 있었던 시간대 2곳");
    expect(label).toContain("9시 1회");

    const columns = Array.from(chart.children) as HTMLElement[];
    expect(columns).toHaveLength(24);
    // 0 칸 = 1px 기준선 틱(인라인 높이 없음) · 1회 이상 = 최소 10% 높이 막대.
    const zero = columns[0].firstElementChild as HTMLElement;
    expect(zero.className).toContain("h-px");
    expect(zero.style.height).toBe("");
    const small = columns[9].firstElementChild as HTMLElement;
    expect(small.className).not.toContain("h-px");
    expect(parseFloat(small.style.height)).toBeGreaterThanOrEqual(10);
  });
});

describe("SystemRadarCard 작동 로그 — 실패는 글자로, 성공은 화면낭독기로", () => {
  const job = KNOWN_JOBS[0];

  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const body = url.includes("/api/system/task-log")
          ? {
              success: true,
              data: [
                { id: "l1", status: "SUCCESS", message: "완료 메시지", createdAt: new Date().toISOString() },
                { id: "l2", status: "ERROR", message: "타임아웃", createdAt: new Date().toISOString() },
                { id: "l3", status: "ERROR", message: "", createdAt: new Date().toISOString() },
              ],
            }
          : url.includes("/api/system/radar")
            ? { success: true, data: [], collectHealth: null }
            : {};
        return new Response(JSON.stringify(body), {
          headers: { "content-type": "application/json" },
        });
      }),
    );
  });

  it("실패 행엔 보이는 「실패」, 성공 행엔 sr-only 「성공」", async () => {
    render(<SystemRadarCard />);
    fireEvent.click(await screen.findByText(job.name));
    const list = await screen.findByLabelText("작동 로그 목록");

    const failures = within(list).getAllByText("실패");
    expect(failures).toHaveLength(2);
    for (const f of failures) expect(f.className).not.toContain("sr-only");
    expect(within(list).getByText(/·\s*타임아웃/)).toBeTruthy();
    // 메시지 없는 실패는 「실패」 한 단어 — 종전 대체 문구 「오류 발생」과 겹쳐 말하지 않는다.
    expect(within(list).queryByText(/오류 발생/)).toBeNull();

    expect(within(list).getByText(/성공:/).className).toContain("sr-only");
    expect(within(list).getByText(/완료 메시지/)).toBeTruthy();
  });
});

describe("CalendarView 바 — 채움색 말고 상태명도 싣는다", () => {
  it("sr-only 상태명과 title 에 상태가 들어간다", () => {
    const { container } = render(
      <CalendarView
        month="2026-07"
        campaigns={[
          {
            id: "c1",
            dealName: "딜-c1",
            sellerName: "셀러",
            sellerId: "s1",
            startDate: "2026-07-01T00:00:00.000Z",
            endDate: "2026-07-05T00:00:00.000Z",
            status: "SETTLEMENT_IN_PROGRESS",
          } as CalendarCampaign,
        ]}
      />,
    );
    const label = campaignStatusLabels.SETTLEMENT_IN_PROGRESS;
    const bar = container.querySelector(`[title$=" (${label})"]`);
    expect(bar, "바 title 에 상태명이 없다").not.toBeNull();
    const sr = within(bar as HTMLElement).getByText(new RegExp(`^${label}:`));
    expect(sr.className).toContain("sr-only");
  });
});

describe("SellerGrowthChart 범례 — 실선=팔로워 · 점선=게시물", () => {
  const days = ["2026-09-01", "2026-09-08", "2026-09-15"];

  it("게시물 이력이 있으면 두 항목, 게시물 선 표식은 점선이다", () => {
    render(
      <SellerGrowthChart
        data={days.map((date, i) => ({ date, followers: 100 + i * 10, posts: 10 + i }))}
      />,
    );
    const legend = screen.getByRole("list", { name: "차트 범례" });
    const items = within(legend).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual(["팔로워", "게시물"]);
    expect(items[0].querySelector("line")?.getAttribute("stroke-dasharray")).toBeNull();
    expect(items[1].querySelector("line")?.getAttribute("stroke-dasharray")).toBe("4 3");
  });

  it("게시물 이력이 없으면 없는 선을 가리키지 않는다", () => {
    render(<SellerGrowthChart data={days.map((date, i) => ({ date, followers: 100 + i * 10 }))} />);
    const legend = screen.getByRole("list", { name: "차트 범례" });
    expect(within(legend).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["팔로워"]);
  });
});

// 「수익 구성」 막대와 순이익률 링은 손익 폭포 카드(`pnl-waterfall.tsx`)로 합쳐졌다(오너 승인
// 2026-12-28, 시안 4). 지키는 것은 그대로라 새 카드의 실제 렌더로 옮겨 본다.
describe("손익 폭포 막대 — 범주는 심각도·달성색을 받지 않는다(가드레일 3 · P8 §4)", () => {
  const profitTotals: PnlReportData["totals"] = {
    grossSales: 900_000,
    commissionRevenue: 270_000,
    sellerPayout: 48_600,
    deductedTax: 24_500,
    operatingExpense: 7_900,
    miscExpense: 3_000,
    totalCampaignCosts: 84_000,
    preTaxOperatingProfit: 186_000,
    estimatedIncomeTax: 51_400,
    estimatedLocalIncomeTax: 5_140,
    estimatedTotalTax: 56_540,
    afterTaxOperatingProfit: 129_460,
    campaignCount: 1,
  };
  const renderBars = (totals: PnlReportData["totals"]) => {
    const { container } = render(<PnlWaterfallCard totals={totals} effectiveTaxRate={30} />);
    return (key: string) => {
      const row = container.querySelector<HTMLElement>(`[data-row="${key}"]`);
      if (!row) throw new Error(`${key} 줄이 없다`);
      return { row, color: row.querySelector<HTMLElement>("[data-bar]")?.style.background ?? "" };
    };
  };

  it("빠지는 항목 막대에 --status-* · --accent-achieve 가 없고, 순이익은 PROFIT_TONE_FILL 을 탄다", () => {
    const at = renderBars(profitTotals);
    for (const key of ["sellerPayout", "deductedTax", "campaignExpense", "incomeTax"]) {
      expect(at(key).color).toMatch(/^var\(--/); // 앵커 — 막대가 실제로 칠해져 있다(공허 통과 방지)
      expect(at(key).color).not.toMatch(/--status-|--accent-achieve|--money-/);
    }
    expect(at("afterTax").color).toBe(PROFIT_TONE_FILL.profit);
  });

  it("적자는 막대 색뿐 아니라 「적자」 글자와 적자색 금액이 함께 진다", () => {
    const at = renderBars({
      ...profitTotals,
      sellerPayout: 300_000,
      preTaxOperatingProfit: -65_400,
      estimatedTotalTax: 0,
      afterTaxOperatingProfit: -65_400,
    });
    const { row, color } = at("afterTax");
    expect(color).toBe(PROFIT_TONE_FILL.loss);
    expect(within(row).getByText("적자")).toBeTruthy();
    expect(within(row).getAllByRole("cell")[0].className).toContain(PROFIT_TONE_TEXT_DENSE.loss);
  });
});
