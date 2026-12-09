import { describe, expect, it } from "vitest";
import {
  OPERATOR_FIXED_SHARE_PCT,
  planCampaignItemUpdate,
  sameItemValues,
} from "@/lib/campaign-items-update-plan";

describe("planCampaignItemUpdate — 정산서 수량·단위당 수수료 → 품목 줄 값(오너 규칙 2026-12-06)", () => {
  // 브랜드몰 정산서의 「공급가」 칸 = 우리가 한 개당 받는 수수료(브랜드가 받는 값이 아니다).
  it("단위당 수수료를 받으면 수수료율 = 수수료/판매가, 셀러 = 수수료율 − 20%p, 원가 = 판매가 − 수수료, 실매출 = 수량 × 판매가", () => {
    const plan = planCampaignItemUpdate(92_000, { quantity: 4, commissionPerUnit: 41_400 });
    expect(plan).toEqual({
      ok: true,
      next: { quantity: 4, actualSales: 368_000, feeRate: 45, sellerMarginRate: 25, costPrice: 50_600 },
    });
    expect(OPERATOR_FIXED_SHARE_PCT).toBe(20);
  });

  it("Σ 수량 × 단위당 수수료 = 정산서 합계 = 수량 × 판매가 × 수수료율(우리 영업 수익)", () => {
    const rows = [
      { price: 98_000, quantity: 3, commissionPerUnit: 39_200 },
      { price: 92_000, quantity: 2, commissionPerUnit: 41_400 },
    ];
    const sheetTotal = rows.reduce((sum, row) => sum + row.quantity * row.commissionPerUnit, 0);
    const fromPlan = rows.reduce((sum, row) => {
      const plan = planCampaignItemUpdate(row.price, { quantity: row.quantity, commissionPerUnit: row.commissionPerUnit });
      if (!plan.ok) throw new Error(plan.reason);
      return sum + (plan.next.actualSales * (plan.next.feeRate ?? 0)) / 100;
    }, 0);
    expect(fromPlan).toBeCloseTo(sheetTotal, 6);
    // 원가 관례: 98,000원 · 40% → 58,800원.
    const first = planCampaignItemUpdate(98_000, { quantity: 1, commissionPerUnit: 39_200 });
    expect(first.ok && first.next).toMatchObject({ feeRate: 40, sellerMarginRate: 20, costPrice: 58_800 });
  });

  it("나누어떨어지지 않는 요율은 소수 넷째 자리로 반올림하되 원가는 판매가 − 수수료 그대로 둔다", () => {
    const plan = planCampaignItemUpdate(29_900, { quantity: 1, commissionPerUnit: 10_900 });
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

  it("판매가 없음·0, 수수료 > 판매가, 셀러 수수료율 음수는 거절한다(짐작으로 저장하지 않는다)", () => {
    expect(planCampaignItemUpdate(null, { quantity: 1, commissionPerUnit: 1 }).ok).toBe(false);
    expect(planCampaignItemUpdate(0, { quantity: 1, commissionPerUnit: 0 }).ok).toBe(false);
    expect(planCampaignItemUpdate(10_000, { quantity: 1, commissionPerUnit: 10_001 }).ok).toBe(false);
    const negative = planCampaignItemUpdate(10_000, { quantity: 1, commissionPerUnit: 1_500 });
    expect(negative).toMatchObject({ ok: false });
    expect(!negative.ok && negative.reason).toContain("음수");
    expect(planCampaignItemUpdate(10_000, { quantity: 1 }).ok).toBe(false);
  });

  it("받는 수수료가 판매가와 같으면 거절한다(수수료율 100%·원가 0 은 읽기 오류)", () => {
    expect(planCampaignItemUpdate(10_000, { quantity: 1, commissionPerUnit: 10_000 }).ok).toBe(false);
  });

  it("수량 0 도 값이다 — 실매출 0", () => {
    const plan = planCampaignItemUpdate(10_000, { quantity: 0, commissionPerUnit: 3_000 });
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

describe("planCampaignItemUpdate — 우리가 내는 단가(supplyPrice)를 받은 줄", () => {
  // 정산서 머리글 「공급가」는 보통 우리가 브랜드에 내는 값이다 — 같은 머리글에 받는 수수료를 적는 브랜드도 있어 방향으로 칸을 고른다.
  it("수수료율 = 1 − 공급가/판매가, 원가 = 공급가 그대로", () => {
    const plan = planCampaignItemUpdate(10_000, { quantity: 4, supplyPrice: 6_500 });
    expect(plan).toEqual({
      ok: true,
      next: { quantity: 4, actualSales: 40_000, feeRate: 35, sellerMarginRate: 15, costPrice: 6_500 },
    });
  });

  it("같은 줄을 반대 방향으로 읽으면 요율이 뒤집힌다 — 내는 6,500 ↔ 받는 3,500", () => {
    const paid = planCampaignItemUpdate(10_000, { quantity: 1, supplyPrice: 6_500 });
    const received = planCampaignItemUpdate(10_000, { quantity: 1, commissionPerUnit: 3_500 });
    expect(paid.ok && received.ok && paid.next).toEqual(received.ok && received.next);
  });

  it("공급가 > 판매가, 공급가 0(수수료율 100%)은 거절한다", () => {
    expect(planCampaignItemUpdate(10_000, { quantity: 1, supplyPrice: 10_001 }).ok).toBe(false);
    expect(planCampaignItemUpdate(10_000, { quantity: 1, supplyPrice: 0 }).ok).toBe(false);
  });
});

describe("planCampaignItemUpdate — 셀러 수수료율 직접 지정(2026-12-09)", () => {
  it("받은 셀러 수수료율을 그대로 쓰고 나머지 계산은 같다", () => {
    const plan = planCampaignItemUpdate(10_000, { quantity: 2, commissionPerUnit: 2_350, sellerMarginRate: 15 });
    expect(plan).toEqual({
      ok: true,
      next: { quantity: 2, actualSales: 20_000, feeRate: 23.5, sellerMarginRate: 15, costPrice: 7_650 },
    });
  });

  it("고정 몫 규칙이면 음수가 되는 수수료율도 셀러 수수료율을 직접 주면 받는다", () => {
    expect(planCampaignItemUpdate(10_000, { quantity: 1, commissionPerUnit: 1_500 }).ok).toBe(false);
    expect(planCampaignItemUpdate(10_000, { quantity: 1, commissionPerUnit: 1_500, sellerMarginRate: 10 }).ok).toBe(true);
  });

  it("셀러 수수료율이 총수수료율보다 크면 거절한다(같으면 받는다)", () => {
    expect(planCampaignItemUpdate(10_000, { quantity: 1, commissionPerUnit: 2_000, sellerMarginRate: 20.01 }).ok).toBe(false);
    expect(planCampaignItemUpdate(10_000, { quantity: 1, commissionPerUnit: 2_000, sellerMarginRate: 20 }).ok).toBe(true);
  });
});
