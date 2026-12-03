// 명세서 원천세 = 원천징수 신고 리포트 원천세 — 셀러 지급 부가 항목이 있는 개인 셀러 (회귀 계약).
//
// 지키는 불변식: 개인 셀러의 같은 캠페인 묶음에 대해 명세서(`computeSettlementPayoutTotals`)가
// 찍는 원천세·세전 지급액·차인지급액과 신고 리포트(`buildWithholdingReport`) 행의 값이 1원도
// 어긋나지 않는다. 종전에는 신고 쪽이 부가 항목분(광고비 등)을 통째로 빼먹어 명세서보다
// 작게 나왔다. 아래 금액은 전부 합성 값이다.
import { describe, expect, it } from "vitest";
import type { CampaignRow } from "../crm-types";
import { computeSettlementPayoutTotals } from "../settlement-statement";
import { calcIndividualIncomeTax } from "../seller-tax-utils";
import { buildWithholdingReport } from "../withholding-report";

const MONTH = "2026-06";

type ItemInput = { amount: number; counterparty?: "SELLER" | "BRAND" | "INTERNAL"; invoiceMode?: string };

function item({ amount, counterparty = "SELLER", invoiceMode = "NO_INVOICE" }: ItemInput, index: number) {
  return {
    id: `item-${index}`,
    invoiceMode: invoiceMode as "NO_INVOICE",
    counterparty,
    amount,
    note: null,
    sortOrder: index,
  };
}

/** 수수료분 = round(공급가 × 수수료율): actualSales 11,000,000 → 공급가 10,000,000 × 10% = 1,000,000 */
function campaign(id: string, items: ItemInput[], overrides: Partial<CampaignRow> = {}): CampaignRow {
  return {
    id,
    dealId: `deal-${id}`,
    sellerId: "seller-1",
    campaignName: `합성딜-${id}`,
    dealName: "합성딜",
    partnerName: "거래처",
    sellerName: "가상셀러",
    sellerRealName: "가상실명",
    sellerTaxType: "INDIVIDUAL",
    snsType: "INSTAGRAM",
    snsHandle: "handle",
    startDate: "2026-06-01",
    endDate: "2026-06-07",
    salesChannel: "NAVER",
    actualSales: 11_000_000,
    quantity: 10,
    totalMarginRate: 30,
    sellerMarginRate: 10,
    sellerExpense: 1_000_000,
    netMarginRate: 20,
    status: "SETTLED",
    isManualMargin: false,
    isPayoutCompleted: true,
    payoutCompletedAt: "2026-06-25",
    updatedAt: "2026-06-25",
    settlementItems: items.map(item),
    ...overrides,
  } as CampaignRow;
}

/** 명세서(한 묶음)와 신고 행(셀러 × 지급월)이 같은 숫자를 말하는지 본다. */
function expectParity(campaigns: CampaignRow[]) {
  const stmt = computeSettlementPayoutTotals(campaigns);
  const report = buildWithholdingReport(campaigns, MONTH);
  expect(report.rows).toHaveLength(1);
  const [row] = report.rows;
  expect(row.withholdingTotal).toBe(stmt.totalWithholdingTaxOnly);
  expect(row.preTaxTotal).toBe(stmt.totalPreTaxPayout + stmt.totalSettlementItemPayout);
  expect(row.postTaxTotal).toBe(stmt.totalPostTaxPayout);
  // 소득세·지방소득세 분리는 합계를 보존한다.
  expect(row.incomeTax + row.localIncomeTax).toBe(row.withholdingTotal);
  return { stmt, row, report };
}

describe("명세서 ↔ 신고 리포트 원천세 일치 — 셀러 지급 부가 항목", () => {
  it("항목이 없으면 종전과 같다(통제군)", () => {
    const { row } = expectParity([campaign("a", [])]);
    expect(row.withholdingTotal).toBe(33_000);
    expect(row.itemPayoutTotal).toBe(0);
    expect(row.itemWithholdingTotal).toBe(0);
  });

  it("양수 항목 — 수수료분 33,000 + 항목분 round(550,000×3.3%)=18,150 = 51,150", () => {
    const { row } = expectParity([campaign("a", [{ amount: 550_000 }])]);
    expect(row.withholdingTotal).toBe(51_150);
    expect(row.preTaxTotal).toBe(1_550_000);
    expect(row.itemWithholdingTotal).toBe(18_150);
    expect(row.lines[0].itemPayout).toBe(550_000);
  });

  it("음수 항목(셀러에게 청구) — 지급액·원천세가 줄어도 명세서와 같다", () => {
    // 대상=셀러 × 매출 발행(SALES_ISSUE) = 우리가 셀러에게 청구하는 건 → 지급액 −200,000
    const { row } = expectParity([
      campaign("a", [{ amount: 200_000, invoiceMode: "SALES_ISSUE" }]),
    ]);
    expect(row.itemPayoutTotal).toBe(-200_000);
    expect(row.itemWithholdingTotal).toBe(calcIndividualIncomeTax(-200_000));
    expect(row.preTaxTotal).toBe(800_000);
  });

  it("브랜드사·자사 대상 항목만 있으면 신고에 영향이 없다", () => {
    const { row } = expectParity([
      campaign("a", [
        { amount: 60_000, counterparty: "BRAND", invoiceMode: "PURCHASE_RECEIVE" },
        { amount: 60_000, counterparty: "INTERNAL" },
      ]),
    ]);
    expect(row.itemPayoutTotal).toBe(0);
    expect(row.withholdingTotal).toBe(33_000);
  });

  it("같은 달 캠페인 여러 건을 한 명세서로 묶으면 일치한다 — 항목 합계에 한 번 반올림", () => {
    // 15원 + 15원: 합계 30원 → round(0.99) = 1. 캠페인별로 반올림하면 0 + 0 = 0 이다.
    const campaigns = [campaign("a", [{ amount: 15 }]), campaign("b", [{ amount: 15 }])];
    const { row } = expectParity(campaigns);
    expect(row.itemWithholdingTotal).toBe(1);
    expect(row.withholdingTotal).toBe(66_001);
    // 알려진 단수 — 캠페인 단위로 따로 발송한 명세서의 합과는 1원 어긋날 수 있다(합산 단위가 계약).
    const perCampaignSum = campaigns
      .map((c) => computeSettlementPayoutTotals([c]).totalWithholdingTaxOnly)
      .reduce((a, b) => a + b, 0);
    expect(perCampaignSum).toBe(66_000);
    expect(row.withholdingTotal - perCampaignSum).toBe(1);
  });

  it("수수료가 0 이고 셀러 지급 항목만 있는 캠페인도 신고에 들어온다", () => {
    const { row } = expectParity([
      campaign("a", [{ amount: 100_000 }], { sellerExpense: 0, actualSales: 0 }),
    ]);
    expect(row.preTaxTotal).toBe(100_000);
    expect(row.withholdingTotal).toBe(3_300);
  });

  it("수수료 0 캠페인의 음수 항목도 같은 묶음 명세서와 같은 값으로 들어온다", () => {
    // 캠페인 a 수수료 1,000,000 + 캠페인 b 수수료 0·셀러 청구 항목 50,000 → 33,000 + round(−1,650) = 31,350
    const campaigns = [
      campaign("a", []),
      campaign("b", [{ amount: 50_000, invoiceMode: "SALES_ISSUE" }], { sellerExpense: 0, actualSales: 0 }),
    ];
    const { row } = expectParity(campaigns);
    expect(row.withholdingTotal).toBe(31_350);
  });

  it("행 합계가 0 이하가 되면 오너가 보게 경고한다", () => {
    // 수수료 100,000 − 청구 항목 300,000 → 세전 −200,000(명세서와 같은 값)
    const c = campaign("a", [{ amount: 300_000, invoiceMode: "SALES_ISSUE" }], {
      sellerExpense: 100_000,
      actualSales: 1_100_000,
    });
    const { report, row } = expectParity([c]);
    expect(row.preTaxTotal).toBe(-200_000);
    expect(report.warnings.some((w) => w.includes("0 이하"))).toBe(true);
  });

  it("사업자 셀러는 항목이 있어도 신고 대상이 아니다", () => {
    const business = campaign("a", [{ amount: 550_000 }], {
      sellerTaxType: "BUSINESS",
      sellerCompanyBusinessNumber: "1234567890",
    });
    expect(buildWithholdingReport([business], MONTH).rows).toHaveLength(0);
  });

  it("지급월이 다른 캠페인의 항목은 그 달 행에 들어오지 않는다", () => {
    const june = campaign("a", [{ amount: 550_000 }]);
    const july = campaign("b", [{ amount: 550_000 }], { payoutCompletedAt: "2026-07-02" });
    const { row } = expectParity([june]);
    const mixed = buildWithholdingReport([june, july], MONTH);
    expect(mixed.rows[0].withholdingTotal).toBe(row.withholdingTotal);
  });
});
