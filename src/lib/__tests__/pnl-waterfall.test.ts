import { describe, expect, it } from "vitest";

import { buildPnlReportModel } from "@/lib/pnl-report";
import {
  buildPnlWaterfall,
  formatShare,
  formatWon,
  MIN_BAR_PCT,
  type PnlTotals,
  type PnlWaterfall,
  type PnlWaterfallKey,
} from "@/lib/pnl-waterfall";

/** 항목끼리 전부 다른 값 — 자리가 뒤바뀌면 반드시 실패한다. */
function totalsOf(overrides: Partial<PnlTotals> = {}): PnlTotals {
  return {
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
    ...overrides,
  };
}

const CASES: Record<string, PnlTotals> = {
  "차이 없음": totalsOf(),
  // 저장된 영업이익이 항목 합계보다 작다 = 더 빠졌다.
  "저장값이 더 작음": totalsOf({ preTaxOperatingProfit: 166_000, afterTaxOperatingProfit: 109_460 }),
  "저장값이 더 큼": totalsOf({ preTaxOperatingProfit: 206_000, afterTaxOperatingProfit: 149_460 }),
  "반올림 3원": totalsOf({ preTaxOperatingProfit: 185_997, afterTaxOperatingProfit: 129_457 }),
  적자: totalsOf({
    sellerPayout: 300_000,
    preTaxOperatingProfit: -65_400,
    estimatedTotalTax: 0,
    afterTaxOperatingProfit: -65_400,
  }),
  "세전 흑자 세후 적자": totalsOf({ estimatedTotalTax: 200_000, afterTaxOperatingProfit: -14_000 }),
  "매출 0 비용 있음": totalsOf({
    grossSales: 0,
    commissionRevenue: 0,
    deductedTax: 0,
    preTaxOperatingProfit: -59_500,
    estimatedTotalTax: 0,
    afterTaxOperatingProfit: -59_500,
  }),
  "아주 작은 항목": totalsOf({
    sellerPayout: 1,
    deductedTax: 2,
    operatingExpense: 3,
    miscExpense: 0,
    preTaxOperatingProfit: 269_994,
    estimatedTotalTax: 4,
    afterTaxOperatingProfit: 269_990,
  }),
  "되돌려 받은 비용": totalsOf({
    operatingExpense: -20_000,
    miscExpense: 0,
    preTaxOperatingProfit: 216_900,
    afterTaxOperatingProfit: 160_360,
  }),
};

const build = (totals: PnlTotals): PnlWaterfall => {
  const result = buildPnlWaterfall(totals);
  if (!result) throw new Error("빈 상태가 나왔다");
  return result;
};
const rowOf = (w: PnlWaterfall, key: PnlWaterfallKey) => {
  const row = w.rows.find((r) => r.key === key);
  if (!row) throw new Error(`${key} 줄이 없다`);
  return row;
};
const keys = (w: PnlWaterfall) => w.rows.map((r) => r.key);

describe("막대 자리 — 모든 경우에 지켜지는 것", () => {
  for (const [name, totals] of Object.entries(CASES)) {
    it(`${name}: 트랙을 벗어나지 않고, 앞 줄이 끝난 자리에서 이어지며, 결론 막대는 0 에서 시작한다`, () => {
      const w = build(totals);
      for (const row of w.rows) {
        expect(row.leftPct).toBeGreaterThanOrEqual(0);
        expect(row.leftPct + row.widthPct).toBeLessThanOrEqual(100 + 1e-9);
        if (row.amount === 0) expect(row.widthPct).toBe(0);
        else expect(row.widthPct).toBeGreaterThanOrEqual(MIN_BAR_PCT);
      }
      w.rows.forEach((row, i) => {
        if (row.kind === "total") expect(row.from).toBe(0);
        else expect(row.from).toBe(w.rows[i - 1].to);
      });
      // 영업이익 바로 앞 줄은 정확히 영업이익 자리에서 끝난다.
      const preTaxIndex = w.rows.findIndex((r) => r.key === "preTax");
      expect(w.rows[preTaxIndex - 1].to).toBe(totals.preTaxOperatingProfit);
      expect(rowOf(w, "incomeTax").to).toBe(totals.afterTaxOperatingProfit);
    });

    it(`${name}: 적는 금액은 totals 그대로다`, () => {
      const w = build(totals);
      expect(rowOf(w, "commissionRevenue").amount).toBe(totals.commissionRevenue);
      expect(rowOf(w, "sellerPayout").amount + totals.sellerPayout).toBe(0);
      expect(rowOf(w, "deductedTax").amount + totals.deductedTax).toBe(0);
      expect(rowOf(w, "campaignExpense").amount + totals.operatingExpense + totals.miscExpense).toBe(0);
      expect(rowOf(w, "preTax").amount).toBe(totals.preTaxOperatingProfit);
      expect(rowOf(w, "incomeTax").amount + totals.estimatedTotalTax).toBe(0);
      expect(rowOf(w, "afterTax").amount).toBe(totals.afterTaxOperatingProfit);
      for (const row of w.rows) expect(Object.is(row.amount, -0)).toBe(false);
    });
  }
});

describe("항목 합계와의 차이", () => {
  it("항목과 영업이익이 맞으면 줄이 없다", () => {
    expect(keys(build(CASES["차이 없음"]))).toEqual([
      "commissionRevenue",
      "sellerPayout",
      "deductedTax",
      "campaignExpense",
      "preTax",
      "incomeTax",
      "afterTax",
    ]);
  });

  it("저장된 영업이익이 더 작으면 영업이익 바로 앞에 빠지는(−) 줄이 생긴다", () => {
    const w = build(CASES["저장값이 더 작음"]);
    expect(keys(w).slice(3, 6)).toEqual(["campaignExpense", "gap", "preTax"]);
    expect(rowOf(w, "gap")).toMatchObject({ label: "항목 합계와의 차이", kind: "gap", amount: -20_000, from: 186_000, to: 166_000 });
  });

  it("저장된 영업이익이 더 크면 남는(+) 줄이 생긴다", () => {
    const gap = rowOf(build(CASES["저장값이 더 큼"]), "gap");
    expect(gap).toMatchObject({ amount: 20_000, from: 186_000, to: 206_000 });
  });

  it("캠페인당 3원까지는 줄 없이 마지막 막대 끝자리에만 흡수한다", () => {
    const w = build(CASES["반올림 3원"]);
    expect(keys(w)).not.toContain("gap");
    expect(rowOf(w, "campaignExpense")).toMatchObject({ amount: -10_900, to: 185_997 });
    const four = { preTaxOperatingProfit: 185_996, afterTaxOperatingProfit: 129_456 };
    expect(keys(build(totalsOf(four)))).toContain("gap");
    expect(keys(build(totalsOf({ ...four, campaignCount: 2 })))).not.toContain("gap");
  });

  it("가장 크게 빠지는 항목을 고를 때는 이 줄을 빼고 네 항목만 견준다", () => {
    const w = build(totalsOf({ preTaxOperatingProfit: 60_000, estimatedTotalTax: 10_000, afterTaxOperatingProfit: 50_000 }));
    expect(rowOf(w, "gap").amount).toBe(-126_000);
    expect(w.biggestDeduction).toMatchObject({ label: "셀러지급액", amount: 48_600 });
  });
});

describe("적자와 매출 0", () => {
  it("적자면 0 자리가 안쪽으로 들어오고 결론 막대가 그 왼쪽에 놓인다", () => {
    const w = build(CASES["적자"]);
    expect(w.zeroPct).toBeGreaterThan(0);
    const net = rowOf(w, "afterTax");
    expect(net.leftPct + net.widthPct).toBeCloseTo(w.zeroPct);
    // 셀러지급액 막대는 0 자리를 가로지른다.
    const payout = rowOf(w, "sellerPayout");
    expect(payout.leftPct).toBeLessThan(w.zeroPct);
    expect(payout.leftPct + payout.widthPct).toBeGreaterThan(w.zeroPct);
  });

  it("흑자만 있으면 0 자리는 왼쪽 끝이다", () => {
    expect(build(CASES["차이 없음"]).zeroPct).toBe(0);
  });

  it("전부 0 이면 빈 상태다", () => {
    expect(buildPnlWaterfall(buildPnlReportModel([], 2026).totals)).toBeNull();
  });

  it("매출이 0 이어도 비용이 있으면 손실을 감추지 않고, 비율은 비운다", () => {
    const w = build(CASES["매출 0 비용 있음"]);
    expect(w.rows.every((r) => r.share === null)).toBe(true);
    expect(w.biggestDeduction).toEqual({ label: "셀러지급액", amount: 48_600, share: null });
  });

  it("빠지는 항목이 하나도 없으면 가장 큰 항목도 없다", () => {
    const w = build(
      totalsOf({
        sellerPayout: 0,
        deductedTax: 0,
        operatingExpense: 0,
        miscExpense: 0,
        preTaxOperatingProfit: 270_000,
        estimatedTotalTax: 0,
        afterTaxOperatingProfit: 270_000,
      }),
    );
    expect(w.biggestDeduction).toBeNull();
  });
});

describe("표기", () => {
  it("금액은 1원 단위로, -0 없이 쓴다", () => {
    expect(formatWon(-48_600_000)).toBe("−48,600,000");
    expect(formatWon(1_234_567_890_123)).toBe("1,234,567,890,123");
    expect(formatWon(-0)).toBe("0");
    expect(formatWon(-0.4)).toBe("0");
    expect(formatWon(20_000, { signed: true })).toBe("+20,000");
  });

  it("비율은 정수이고, 0 으로 뭉개지는 값은 1% 미만이라고 쓴다", () => {
    expect(formatShare(0.179)).toBe("18%");
    expect(formatShare(-0.24)).toBe("−24%");
    expect(formatShare(0.001)).toBe("1% 미만");
    expect(formatShare(0)).toBe("0%");
    expect(formatShare(null)).toBe("—");
  });
});
