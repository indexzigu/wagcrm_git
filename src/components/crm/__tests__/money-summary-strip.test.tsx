// @vitest-environment jsdom
/**
 * 공용 요약띠 — 정산 관리·판매 관리가 같은 띠를 쓴다(애플 UI 리뉴얼 묶음 2).
 * 그룹 사이 세로 헤어라인 · 빈 값 「—」 · 숫자 자리 고정 · 처리할 돈만 빨강 · 불투명 면을 고정한다.
 */
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MoneySummaryStrip, moneyFlowGroup } from "../money-summary-strip";

const groups = [
  [
    { key: "gross", label: "총거래액", value: 1_234_567 },
    { key: "commission", label: "수수료매출", value: null },
  ],
  [
    { key: "deposit", label: "입금대기", value: 1000 },
    { key: "payout", label: "지급대기", value: 2000, actionable: true },
  ],
] as const;

function renderStrip() {
  render(<MoneySummaryStrip groups={groups} />);
  return screen.getByRole("group", { name: "금액 요약" });
}

describe("MoneySummaryStrip", () => {
  it("그룹 2개면 그룹 사이에만 세로 헤어라인 1개", () => {
    const root = renderStrip();
    const ruled = root.querySelectorAll(".border-l");
    expect(ruled).toHaveLength(1);
    expect(ruled[0].className).toContain("border-border");
    expect(within(ruled[0] as HTMLElement).getByText("입금대기")).toBeTruthy();
  });

  it("값은 천 단위 + 원, null 은 「—」", () => {
    renderStrip();
    expect(screen.getByText("1,234,567원")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("값 span 은 숫자 자리 고정·굵게·본문색", () => {
    renderStrip();
    const value = screen.getByText("1,234,567원");
    expect(value.className).toContain("tabular-nums");
    expect(value.className).toContain("font-bold");
    expect(value.className).toContain("text-foreground");
  });

  it("아이콘 없이 이름 아래 값만 두고, 처리할 돈이 남은 칸만 빨갛다", () => {
    const root = renderStrip();
    expect(root.querySelectorAll("svg")).toHaveLength(0);
    const labels = Array.from(root.querySelectorAll("[data-slot='figure-label']")).map((el) => el.textContent);
    expect(labels).toEqual(["총거래액", "수수료매출", "입금대기", "지급대기"]);
    expect(screen.getByText("2,000원").className).toContain("text-status-urgent-text");
    expect(screen.getByText("1,000원").className).toContain("text-foreground");
  });

  it("처리할 돈이 0원이면 빨갛지 않다", () => {
    render(<MoneySummaryStrip groups={[[{ key: "payout", label: "지급대기", value: 0, actionable: true }]]} />);
    expect(screen.getByText("0원").className).toContain("text-foreground");
  });

  it("불투명 면 — 반투명 유리를 쓰지 않는다", () => {
    const root = renderStrip();
    expect(root.className).not.toContain("backdrop-blur");
    expect(root.className).not.toContain("bg-white/");
    expect(root.className).toContain("bg-card");
    // 테두리 대신 접촉 그림자로 바탕에서 떨어진다(누르는 맛 · 판 높이 1)
    expect(root.className).toContain("border-panel-edge");
    expect(root.className).toMatch(/(^| )shadow-/);
  });

  it("돈 흐름 네 칸은 총거래액 → 수수료매출 → 셀러지급액 → 매출총이익 순서", () => {
    const items = moneyFlowGroup({ grossMerchandise: 1, commissionRevenue: 2, sellerPayout: 3, grossProfit: 4 });
    expect(items.map((item) => [item.label, item.value])).toEqual([
      ["총거래액", 1],
      ["수수료매출", 2],
      ["셀러지급액", 3],
      ["매출총이익", 4],
    ]);
  });
});
