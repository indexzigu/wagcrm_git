// @vitest-environment jsdom
/**
 * 셀러 표의 거래 이력 칸. 휴면 배지 = 「휴면」 보기와 같은 판정(`isDormantForReview`, 2026-10-18 결정):
 * 마지막 진행이 오래돼 티어가 휴면이어도 시작예정 캠페인이 잡혀 있으면 배지도, 보기도 없다.
 * 막대 칸(「최근 12개월 판매」)과 발굴 후보용 종전 칸(「거래 리듬」)이 모두 이 계약을 지킨다.
 */
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SellerSummary } from "@/lib/crm-types";
import { filterSellersBySegment } from "@/lib/seller-segment";
import { buildSellerColumns } from "../sellers-management";

const NOW = new Date("2026-10-18T03:00:00.000Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const span = (from: number, to: number, run = true) => ({ startDate: daysAgo(from), endDate: daysAgo(to), groupId: null, run });

function seller(id: string, over: Partial<SellerSummary> = {}): SellerSummary {
  return {
    id,
    name: id,
    snsType: "INSTAGRAM",
    snsHandle: id,
    currentFollowers: 0,
    campaignCount: 1,
    runCount: 1,
    lastRunStartAt: daysAgo(150),
    hasActiveCampaign: false,
    hasUpcomingCampaign: false,
    lastCampaignEndAt: daysAgo(140),
    salesSpans: [span(150, 140)],
    ...over,
  } as SellerSummary;
}

const ctx = { onAnalyze: () => {}, analyzingId: null };
function renderTrack(row: SellerSummary) {
  const col = buildSellerColumns(ctx).find((c) => c.key === "campaignCount")!;
  return render(<>{col.render!(row)}</>);
}
function renderRhythm(row: SellerSummary) {
  const col = buildSellerColumns({ ...ctx, history: "columns" }).find((c) => c.key === "lastRunStartAt")!;
  return render(<>{col.render!(row)}</>);
}
const trackLabel = () => screen.getByRole("img").getAttribute("aria-label")!;
const kinds = (c: HTMLElement) => [...c.querySelectorAll("[data-kind]")].map((el) => el.getAttribute("data-kind"));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("셀러 표 — 휴면 배지와 휴면 보기는 한 판정", () => {
  const booked = () => seller("booked", { hasUpcomingCampaign: true, salesSpans: [span(150, 140), span(-5, -9, false)] });

  it("시작예정 캠페인이 잡힌 셀러 — 배지 없음 + 휴면 보기에 없음", () => {
    renderTrack(booked());
    expect(screen.queryByText(/^휴면/)).not.toBeInTheDocument();
    expect(screen.getByText("10.23 시작예정")).toBeInTheDocument();
    expect(trackLabel()).toContain("다음 캠페인이 잡혀 있음");
    expect(filterSellersBySegment([booked()], "dormant", NOW)).toHaveLength(0);
  });

  it("다음 캠페인이 없는 휴면 셀러 — 배지 「휴면 150일」 + 휴면 보기에 있음", () => {
    const row = seller("idle");
    renderTrack(row);
    expect(screen.getByText("휴면 150일")).toBeInTheDocument();
    expect(trackLabel()).toContain("휴면 90일 · 제외 180일 기준");
    expect(trackLabel()).toContain("지금 휴면 150일 · 4개월 전 종료");
    expect(filterSellersBySegment([row], "dormant", NOW)).toHaveLength(1);
  });

  it("종전 「거래 리듬」 칸(발굴 후보 보기)도 같은 판정이다", () => {
    const { unmount } = renderRhythm(booked());
    expect(screen.queryByText(/^휴면/)).not.toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByText(/다음 캠페인이 잡혀 있음/)).toHaveClass("sr-only");
    unmount();
    renderRhythm(seller("idle"));
    expect(screen.getByText("휴면 150일")).toBeInTheDocument();
    expect(screen.getByText(/진행 1회/)).toHaveClass("sr-only");
  });
});

describe("「최근 12개월 판매」 칸 — 합치기 전 두 칸이 알려 주던 것이 남아 있다", () => {
  it("판매중: 막대 종류·상태·진행 횟수, 누적 횟수와 판매 조건 수는 접근 이름에", () => {
    const { container } = renderTrack(
      seller("a", {
        campaignCount: 4,
        campaignRowCount: 7,
        runCount: 3,
        lastRunStartAt: daysAgo(3),
        hasActiveCampaign: true,
        salesSpans: [span(200, 195), span(3, -3)],
      }),
    );
    expect(kinds(container)).toEqual(["ended", "active"]);
    expect(screen.getByText("판매중")).toBeInTheDocument();
    expect(screen.queryByText("3회")).not.toBeInTheDocument();
    expect(trackLabel()).toContain("최근 12개월 끝난 판매 1회 · 판매중 1회");
    expect(trackLabel()).toContain("누적 4회 · 7개 판매 조건 · 진행 3회");
  });

  it("기간은 됐지만 아직 제안·세팅 단계면 「판매중」이라 하지 않는다 — 막대도 없다", () => {
    const { container } = renderTrack(
      seller("prep", { hasActiveCampaign: true, runCount: 0, lastRunStartAt: null, salesSpans: [span(3, -3, false)] }),
    );
    expect(kinds(container)).toEqual([]);
    expect(screen.getByText("진행중")).toBeInTheDocument();
    expect(container.textContent).not.toContain("판매중");
    expect(trackLabel()).not.toContain("판매중");
  });

  it("제외·판정불가도 툴팁과 접근 이름에 남는다", () => {
    const { unmount } = renderTrack(
      seller("ex", { lastRunStartAt: daysAgo(400), lastCampaignEndAt: daysAgo(395), salesSpans: [] }),
    );
    expect(screen.getByText("1년 전 종료")).toBeInTheDocument();
    expect(trackLabel()).toContain("지금 1년 전 종료 · 제외");
    unmount();
    renderTrack(seller("un", { runCount: 0, lastRunStartAt: null, salesSpans: [] }));
    expect(trackLabel()).toContain("판정불가");
    expect(trackLabel()).toContain("진행 0회");
  });

  it("다음 일정이 잡힌 셀러에게는 판정불가를 붙이지 않는다", () => {
    renderTrack(
      seller("first", { runCount: 0, lastRunStartAt: null, hasUpcomingCampaign: true, lastCampaignEndAt: null, salesSpans: [span(-5, -9, false)] }),
    );
    expect(screen.getByText("10.23 시작예정")).toBeInTheDocument();
    expect(trackLabel()).not.toContain("판정불가");
  });

  it("기간 집계 실패(undefined)는 「—」이고 나머지 글자는 그대로다", () => {
    const { container } = renderTrack(seller("f", { salesSpans: undefined }));
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByTestId("sales-track-today")).not.toBeInTheDocument();
    expect(kinds(container)).toEqual([]);
    expect(screen.getByText("휴면 150일")).toBeInTheDocument();
    expect(trackLabel()).toContain("불러오지 못함");
  });

  it("진행 횟수 집계 실패는 0회로 그리지 않고 누적 횟수를 그 이름으로 보인다", () => {
    renderTrack(seller("r", { runCount: undefined, campaignCount: 5 }));
    expect(trackLabel()).toContain("누적 5회");
    expect(trackLabel()).not.toContain("진행");
    expect(screen.queryByText(/^휴면/)).not.toBeInTheDocument();
  });

  it("거래 전 셀러는 흠처럼 적지 않는다", () => {
    renderTrack(
      seller("p", { campaignCount: 0, runCount: 0, lastRunStartAt: null, lastCampaignEndAt: null, salesSpans: [] }),
    );
    expect(screen.getByText("거래 전")).toBeInTheDocument();
    expect(trackLabel()).toBe("거래 전, 누적 0회");
  });
});

describe("칸에는 값 한 줄만 — 부가설명은 툴팁(오너 지시 2026-12-28)", () => {
  const cell = (key: string, over: Partial<SellerSummary>) => {
    const col = buildSellerColumns({ ...ctx, history: "columns" }).find((c) => c.key === key)!;
    const { container } = render(<>{col.render!(seller("one", over))}</>);
    const hint = container.querySelector(".sr-only")?.textContent ?? "";
    return { shown: container.textContent!.replace(hint, ""), hint };
  };

  it("정보 갱신일은 목록 칸이 아니라 옆 정보 칸에 있다(오너 승인 2027-01-02)", () => {
    for (const history of ["track", "columns"] as const) {
      expect(buildSellerColumns({ ...ctx, history }).map((c) => c.key)).not.toContain("lastSyncedAt");
    }
  });

  it("툴팁은 키보드 초점으로도 열린다", async () => {
    cell("aiComposite", { aiComposite: 71, aiAnalyzedAt: daysAgo(35) });
    await act(async () => screen.getByText("71").parentElement!.focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent("5주 경과");
  });

  it("AI 점수: 오래된 분석은 점선 밑줄로만 알리고 경과는 툴팁", () => {
    const { shown, hint } = cell("aiComposite", { aiComposite: 71, aiAnalyzedAt: daysAgo(35) });
    expect(shown).toBe("71");
    expect(hint).toContain("5주 경과");
    expect(screen.getByText("71")).toHaveClass("decoration-dotted");
  });

  it("누적 캠페인: 횟수만 보이고 최근성·판매 조건 수는 툴팁", () => {
    const { shown, hint } = cell("campaignCount", { campaignCount: 2, campaignRowCount: 5 });
    expect(shown).toBe("2회");
    expect(hint).toBe(", 4개월 전 종료, 5개 판매 조건");
  });
});
