// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

import { PnlWaterfallCard } from "../pnl-waterfall";
import { buildPnlReportModel, type PnlReportData } from "@/lib/pnl-report";
import { PROFIT_TONE_FILL, PROFIT_TONE_TEXT, PROFIT_TONE_TEXT_DENSE } from "@/lib/profit-tone";

type Campaign = Parameters<typeof buildPnlReportModel>[0][number];

/** 실제 집계를 태운다 — 손으로 만든 totals 는 화면과 산식이 어긋나도 초록이다. */
function reportOf(overrides: Partial<Campaign> = {}): PnlReportData {
  return buildPnlReportModel(
    [
      {
        id: "campaign-1",
        startDate: new Date("2026-03-01T00:00:00.000Z"),
        endDate: new Date("2026-03-07T00:00:00.000Z"),
        salesChannel: "BRAND_MALL",
        actualSales: 300_000_000,
        totalMarginRate: 30,
        sellerMarginRate: 10,
        settlementSales: 90_000_000,
        sellerExpense: 30_000_000,
        taxExpense: 8_000_000,
        operatingExpense: 1_500_000,
        miscExpense: 700_000,
        campaignName: "테스트 캠페인",
        deal: { dealName: "테스트 딜", brandName: "테스트 브랜드", partner: { name: "테스트 거래처" } },
        seller: { name: "테스트 셀러" },
        ...overrides,
      } as Campaign,
    ],
    2026,
  );
}

function show(report: PnlReportData) {
  return render(
    <PnlWaterfallCard totals={report.totals} effectiveTaxRate={report.taxEstimate.effectiveTaxRate} />,
  );
}

const won = (value: number) => Math.abs(value).toLocaleString("ko-KR");
const rowText = (container: HTMLElement, key: string) => {
  const row = container.querySelector(`[data-row="${key}"]`);
  if (!row) throw new Error(`${key} 줄이 없다`);
  return row as HTMLElement;
};
const amountOf = (container: HTMLElement, key: string) =>
  within(rowText(container, key)).getAllByRole("cell")[0].textContent;
const barOf = (container: HTMLElement, key: string) =>
  rowText(container, key).querySelector<HTMLElement>("[data-bar]");
const net = () => screen.getByRole("group", { name: "남는 돈" });

describe("손익 폭포 카드 — 흑자", () => {
  it("줄마다 적힌 금액이 report.totals 와 같다", () => {
    const report = reportOf();
    const t = report.totals;
    const { container } = show(report);
    expect(amountOf(container, "commissionRevenue")).toBe(won(t.commissionRevenue));
    expect(amountOf(container, "sellerPayout")).toBe(`−${won(t.sellerPayout)}`);
    expect(amountOf(container, "deductedTax")).toBe(`−${won(t.deductedTax)}`);
    expect(amountOf(container, "campaignExpense")).toBe(`−${won(t.operatingExpense + t.miscExpense)}`);
    expect(amountOf(container, "preTax")).toBe(won(t.preTaxOperatingProfit));
    expect(amountOf(container, "incomeTax")).toBe(`−${won(t.estimatedTotalTax)}`);
    expect(amountOf(container, "afterTax")).toBe(won(t.afterTaxOperatingProfit));
    expect(container.querySelector('[data-row="gap"]')).toBeNull();
    // 견준 값이 서로 달라야 위 비교가 자리 바뀜을 잡는다.
    const shown = [...container.querySelectorAll("[data-row]")].map((r) => within(r as HTMLElement).getAllByRole("cell")[0].textContent);
    expect(new Set(shown).size).toBe(7);
  });

  it("남는 돈 칸이 금액·100원 중 몇 원·가장 큰 항목을 말로 적는다", () => {
    const report = reportOf();
    const t = report.totals;
    show(report);
    const block = net();
    expect(block.textContent).toContain(`${won(t.afterTaxOperatingProfit)}원`);
    const kept = Math.round((t.afterTaxOperatingProfit / t.commissionRevenue) * 100);
    expect(within(block).getByText(`수수료매출 100원 중 ${kept}원`)).toBeTruthy();
    expect(within(block).getByText("셀러지급액 33%")).toBeTruthy();
    expect(block.querySelector("strong")!.className).toContain(PROFIT_TONE_TEXT.profit);
  });

  it("총거래액은 한 줄로 남고 수수료매출 비중을 함께 적는다", () => {
    show(reportOf());
    const line = screen.getByRole("button", { name: "총거래액" }).closest("p")!;
    expect(line.textContent).toBe("총거래액 300,000,000원 · 그중 30%가 수수료매출");
  });

  it("0 자리 선은 음수가 없으면 그리지 않는다", () => {
    const { container } = show(reportOf());
    expect(container.querySelector("[data-zero-line]")).toBeNull();
  });
});

describe("항목 설명", () => {
  it("키보드로 옮겨 가면 열리고, 이름에 설명으로 이어진다", () => {
    show(reportOf());
    const label = screen.getByRole("button", { name: "공제세액" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.focus(label);
    const tip = screen.getByRole("tooltip");
    expect(tip.textContent).toContain("개인 셀러 원천세는 셀러 몫이라 손익에 넣지 않습니다");
    expect(label.getAttribute("aria-describedby")).toBe(tip.id);
    // 터치에서 포커스 뒤에 따라오는 click 이 설명을 닫지 않는다.
    fireEvent.click(label);
    expect(screen.queryByRole("tooltip")).not.toBeNull();
  });

  it("예상 유효세율과 차감 세금도 집계 값 그대로다", () => {
    const report = reportOf();
    show(report);
    const tax = screen.getByRole("button", { name: "예상 세금" });
    fireEvent.focus(tax);
    expect(screen.getByRole("tooltip").textContent).toContain(
      `예상 유효세율 ${Math.round(report.taxEstimate.effectiveTaxRate * 10) / 10}%`,
    );
    fireEvent.blur(tax);
    fireEvent.focus(screen.getByRole("button", { name: "당기순이익(추정)" }));
    expect(screen.getByRole("tooltip").textContent).toContain(
      `예상 세금 ${won(report.totals.estimatedTotalTax)}원 차감`,
    );
  });

  it("모든 줄 이름에 설명이 있다", () => {
    const { container } = show(reportOf());
    for (const row of container.querySelectorAll<HTMLElement>("[data-row]")) {
      expect(within(row).getAllByRole("button")).toHaveLength(1);
    }
  });
});

describe("항목 합계와의 차이 줄", () => {
  it("저장된 영업이익이 항목 합계와 다르면 그 차이를 적고, 영업이익은 저장값 그대로 둔다", () => {
    const report = reportOf({ operatingProfit: 40_000_000 } as Partial<Campaign>);
    const { container } = show(report);
    expect(report.totals.preTaxOperatingProfit).toBe(40_000_000);
    expect(amountOf(container, "preTax")).toBe("40,000,000");
    expect(amountOf(container, "gap")).toBe("−9,800,000");
    // 경고색이 아니라 점선 테두리다.
    expect(barOf(container, "gap")!.className).toContain("border-dashed");
    expect(barOf(container, "gap")!.style.background).toBe("");
    fireEvent.focus(screen.getByRole("button", { name: "항목 합계와의 차이" }));
    expect(screen.getByRole("tooltip").textContent).toContain("금액은 저장된 그대로 보여 줍니다");
  });

  it("저장값이 더 크면 + 로 적는다", () => {
    const { container } = show(reportOf({ operatingProfit: 55_000_000 } as Partial<Campaign>));
    expect(amountOf(container, "gap")).toBe("+5,200,000");
  });
});

describe("적자", () => {
  it("색·글자·0 자리 선이 함께 적자를 말하고 「100원 중」은 쓰지 않는다", () => {
    const report = reportOf({ sellerExpense: 95_000_000 });
    expect(report.totals.afterTaxOperatingProfit).toBeLessThan(0);
    const { container } = show(report);
    for (const key of ["preTax", "afterTax"]) {
      const row = rowText(container, key);
      expect(within(row).getByText("적자")).toBeTruthy();
      expect(within(row).getAllByRole("cell")[0].className).toContain(PROFIT_TONE_TEXT_DENSE.loss);
      expect(barOf(container, key)!.style.background).toBe(PROFIT_TONE_FILL.loss);
    }
    expect(container.querySelectorAll("[data-zero-line]")).toHaveLength(7);
    const block = net();
    expect(within(block).getByText("남는 돈 없이 적자입니다")).toBeTruthy();
    expect(block.textContent).not.toContain("100원 중");
    expect(block.querySelector("strong")!.className).toContain(PROFIT_TONE_TEXT.loss);
  });
});

describe("영업이익과 당기순이익은 각자 부호를 본다", () => {
  it("세금 부담이 커 세전 흑자·세후 적자로 갈리면 당기순이익만 적자로 적는다", () => {
    const report = reportOf();
    const totals = { ...report.totals, estimatedTotalTax: 60_000_000, afterTaxOperatingProfit: -10_200_000 };
    const { container } = render(<PnlWaterfallCard totals={totals} effectiveTaxRate={120} />);
    const cellClass = (key: string) => within(rowText(container, key)).getAllByRole("cell")[0].className;
    expect(within(rowText(container, "preTax")).queryByText("적자")).toBeNull();
    expect(cellClass("preTax")).not.toContain(PROFIT_TONE_TEXT_DENSE.loss);
    expect(within(rowText(container, "afterTax")).getByText("적자")).toBeTruthy();
    expect(cellClass("afterTax")).toContain(PROFIT_TONE_TEXT_DENSE.loss);
  });
});

describe("매출이 없을 때", () => {
  it("캠페인이 없으면 빈 상태 문구만 남긴다", () => {
    const { container } = show(buildPnlReportModel([], 2026));
    expect(screen.getByText("수수료매출이 아직 없습니다")).toBeTruthy();
    expect(container.querySelector("table")).toBeNull();
    expect(screen.queryByRole("group", { name: "남는 돈" })).toBeNull();
  });

  it("비용만 있으면 적자로 그리고 비율 칸은 —", () => {
    const { container } = show(
      reportOf({ actualSales: 0, settlementSales: 0, sellerExpense: 0, taxExpense: 0 }),
    );
    expect(amountOf(container, "campaignExpense")).toBe("−2,200,000");
    expect(within(rowText(container, "campaignExpense")).getByText("—")).toBeTruthy();
    expect(net().textContent).toContain("적자입니다");
    expect(container.textContent).not.toMatch(/NaN|Infinity/);
  });
});
