import { describe, expect, it } from "vitest";

import {
  buildPnlReportModel,
  calculateEstimatedIncomeTax,
  pickPnlYear,
  resolvePnlYears,
} from "@/lib/pnl-report";

describe("calculateEstimatedIncomeTax", () => {
  it("separates national income tax and local income tax at bracket boundaries", () => {
    const estimate = calculateEstimatedIncomeTax(50_000_000);

    expect(estimate.bracketLabel).toBe("14,000,000원 초과 50,000,000원 이하");
    expect(estimate.nationalIncomeTax).toBe(6_240_000);
    expect(estimate.localIncomeTax).toBe(624_000);
    expect(estimate.totalTax).toBe(6_864_000);
  });

  it("does not estimate tax for a loss", () => {
    expect(calculateEstimatedIncomeTax(-1_000_000)).toMatchObject({
      taxableIncome: 0,
      nationalIncomeTax: 0,
      localIncomeTax: 0,
      totalTax: 0,
    });
  });
});

describe("buildPnlReportModel", () => {
  it("calculates campaign operating profit from commission revenue and campaign costs", () => {
    const report = buildPnlReportModel(
      [
        {
          id: "campaign-1",
          startDate: new Date("2026-03-01T00:00:00.000Z"),
          endDate: new Date("2026-03-07T00:00:00.000Z"),
          salesChannel: "BRAND_MALL",
          actualSales: 10_000_000,
          totalMarginRate: 30,
          sellerMarginRate: 10,
          settlementSales: 3_000_000,
          sellerExpense: 1_000_000,
          taxExpense: 200_000,
          operatingExpense: 300_000,
          miscExpense: 100_000,
          campaignName: "테스트 캠페인",
          deal: {
            dealName: "테스트 딜",
            brandName: "테스트 브랜드",
            partner: { name: "테스트 거래처" },
          },
          seller: { name: "테스트 셀러" },
        },
      ],
      2026,
    );

    expect(report.totals.grossSales).toBe(10_000_000);
    expect(report.totals.commissionRevenue).toBe(3_000_000);
    expect(report.totals.totalCampaignCosts).toBe(1_600_000);
    expect(report.totals.preTaxOperatingProfit).toBe(1_400_000);
    // 전년도 신고 기준은 DB 에서 주입받는다 — 안 넘기면 미등록(null)이고 리포트는 그대로 선다.
    expect(report.priorYearReference).toBeNull();
    expect(report.campaigns[0]).toMatchObject({
      campaignName: "테스트 캠페인",
      preTaxOperatingProfit: 1_400_000,
      missingCostFields: [],
    });
  });

  it("aggregates monthly rows and flags missing campaign cost fields", () => {
    const report = buildPnlReportModel(
      [
        {
          id: "campaign-1",
          startDate: new Date("2026-02-01T00:00:00.000Z"),
          endDate: new Date("2026-02-05T00:00:00.000Z"),
          salesChannel: "BRAND_MALL",
          actualSales: 5_000_000,
          totalMarginRate: 20,
          sellerMarginRate: 0,
          settlementSales: 1_000_000,
          sellerExpense: 100_000,
          taxExpense: 50_000,
          operatingExpense: 25_000,
          miscExpense: 25_000,
          deal: { dealName: "딜 A" },
          seller: { name: "셀러 A", alias: "별칭 A" },
        },
        {
          id: "campaign-2",
          startDate: new Date("2026-02-10T00:00:00.000Z"),
          endDate: new Date("2026-02-15T00:00:00.000Z"),
          salesChannel: "OWN_MALL_NAVER",
          actualSales: 3_000_000,
          totalMarginRate: 30,
          sellerMarginRate: 0,
          settlementSales: 900_000,
          deal: { dealName: "딜 B" },
          seller: { name: "셀러 B" },
        },
      ],
      2026,
    );

    expect(report.monthly).toHaveLength(1);
    expect(report.monthly[0]).toMatchObject({
      month: "2026-02",
      grossSales: 8_000_000,
      commissionRevenue: 1_900_000,
      preTaxOperatingProfit: 1_700_000,
      campaignCount: 2,
    });
    // 행별 `missingCostFields` 는 상세 시트("계산 근거")가 그대로 쓴다. 종전의 집계
    // 카운터(`totals.missingCostCampaignCount`)는 상단 경고 배지 전용이었고, 그 배지를
    // 걷어내면서 소비처가 0 이 되어 함께 지웠다.
    expect(report.campaigns.find((row) => row.id === "campaign-2")).toMatchObject({
      campaignName: "딜 B 셀러 B",
      missingCostFields: ["셀러지급액", "공제세액", "운영비", "기타비용"],
    });
  });

  it("passes the injected prior-year reference through untouched", () => {
    // 픽스처는 일부러 가짜임이 드러나는 둥근 수다 — 실제 신고 수치를 테스트에 적지 않는다(P0).
    const reference = {
      incomeYear: 2000,
      filingYear: 2001,
      businessContext: "테스트 기준",
      totalIncome: 1_000,
      deductions: 100,
      taxableIncome: 900,
      calculatedTax: 90,
      finalDeterminedTax: 90,
      effectiveTaxRate: 10,
      vatHalfYears: [
        { periodLabel: "상반기", taxableSales: 600, payableVat: 60 },
        { periodLabel: "하반기", taxableSales: 400, payableVat: 40 },
      ],
      vatAnnualTaxableSales: 1_000,
      firstHalfSalesRatio: 60,
      secondHalfSalesRatio: 40,
      firstHalfMonthlyAverage: 100,
      secondHalfMonthlyAverage: 50,
    };

    const report = buildPnlReportModel([], 2026, undefined, reference);

    expect(report.priorYearReference).toBe(reference);
    expect(report.totals.campaignCount).toBe(0);
  });
});

describe("손익 리포트 연도", () => {
  const inYear = (year: number) => new Date(year, 5, 1);

  it("해가 바뀌어 올해 기록이 없으면 기록이 있는 가장 최근 해를 연다", () => {
    expect(resolvePnlYears([inYear(2025), inYear(2026), inYear(2026)], inYear(2027))).toEqual({
      years: [2027, 2026, 2025],
      defaultYear: 2026,
    });
  });

  it("올해 기록이 생기면 올해를 열고 지난해도 고를 수 있다", () => {
    expect(resolvePnlYears([inYear(2026), inYear(2027)], inYear(2027))).toEqual({
      years: [2027, 2026],
      defaultYear: 2027,
    });
  });

  it("기록이 하나도 없으면 올해만 있다", () => {
    expect(resolvePnlYears([], inYear(2027))).toEqual({ years: [2027], defaultYear: 2027 });
  });

  it("고를 수 없는 연도 주소는 기본 연도로 연다", () => {
    const years = { years: [2027, 2026], defaultYear: 2026 };
    expect(pickPnlYear("2027", years)).toBe(2027);
    for (const bad of [undefined, "1999", "abc", ["2027", "2026"]]) {
      expect(pickPnlYear(bad, years)).toBe(2026);
    }
  });
});
