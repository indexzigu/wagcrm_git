import { describe, expect, it } from "vitest";
import {
  OPERATOR_FIXED_SHARE_PCT,
  planCampaignItemUpdate,
  sameItemValues,
} from "@/lib/campaign-items-update-plan";

describe("planCampaignItemUpdate — 정산서 수량·공급가 → 품목 줄 값(오너 규칙 2026-12-06)", () => {
  it("공급가를 받으면 수수료율 = 1 − 공급가/판매가, 셀러 = 수수료율 − 20%p, 원가 = 공급가 그대로, 실매출 = 수량 × 판매가", () => {
    const plan = planCampaignItemUpdate(10_000, { quantity: 4, supplyPrice: 6_500 });
    expect(plan).toEqual({
      ok: true,
      next: { quantity: 4, actualSales: 40_000, feeRate: 35, sellerMarginRate: 15, costPrice: 6_500 },
    });
    expect(OPERATOR_FIXED_SHARE_PCT).toBe(20);
  });

  it("나누어떨어지지 않는 요율은 소수 넷째 자리로 반올림하되 원가는 공급가 그대로 둔다", () => {
    const plan = planCampaignItemUpdate(29_900, { quantity: 1, supplyPrice: 19_000 });
    expect(plan.ok && plan.next).toEqual({
      quantity: 1,
      actualSales: 29_900,
      feeRate: 36.4548,
      sellerMarginRate: 16.4548,
      costPrice: 19_000,
    });
  });

  it("수수료율을 받으면 원가는 화면 품목 표와 같은 계산(판매가 × (1 − 수수료율))", () => {
    const plan = planCampaignItemUpdate(12_000, { quantity: 2, feeRate: 25 });
    expect(plan.ok && plan.next).toEqual({ quantity: 2, actualSales: 24_000, feeRate: 25, sellerMarginRate: 5, costPrice: 9_000 });
  });

  it("판매가 없음·0, 공급가 > 판매가, 셀러 수수료율 음수는 거절한다(짐작으로 저장하지 않는다)", () => {
    expect(planCampaignItemUpdate(null, { quantity: 1, supplyPrice: 1 }).ok).toBe(false);
    expect(planCampaignItemUpdate(0, { quantity: 1, supplyPrice: 0 }).ok).toBe(false);
    expect(planCampaignItemUpdate(10_000, { quantity: 1, supplyPrice: 10_001 }).ok).toBe(false);
    const negative = planCampaignItemUpdate(10_000, { quantity: 1, supplyPrice: 8_500 });
    expect(negative).toMatchObject({ ok: false });
    expect(!negative.ok && negative.reason).toContain("음수");
    expect(planCampaignItemUpdate(10_000, { quantity: 1 }).ok).toBe(false);
  });

  it("수량 0 도 값이다 — 실매출 0", () => {
    const plan = planCampaignItemUpdate(10_000, { quantity: 0, supplyPrice: 7_000 });
    expect(plan.ok && plan.next.actualSales).toBe(0);
  });
});

describe("sameItemValues", () => {
  const base = { quantity: 1, actualSales: 100, feeRate: 30, sellerMarginRate: 10, costPrice: 70 };
  it("부동소수 찌꺼기는 같게, 수량·null 차이는 다르게 본다", () => {
    expect(sameItemValues(base, { ...base, feeRate: 30.000001 })).toBe(true);
    expect(sameItemValues(base, { ...base, quantity: 2 })).toBe(false);
    expect(sameItemValues(base, { ...base, costPrice: null })).toBe(false);
    expect(sameItemValues({ ...base, feeRate: null }, { ...base, feeRate: null })).toBe(true);
  });
});
