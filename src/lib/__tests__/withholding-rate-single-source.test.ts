import { describe, expect, it } from "vitest";
import { calcIndividualIncomeTax, WITHHOLDING_RATE } from "../seller-tax-utils";
import { splitWithholdingTax } from "../withholding-report";
import { SELLER_STATEMENT_LABELS } from "../settlement-statement";
import { MONEY_TERMS } from "../ui-glossary";

// 원천징수율을 한 정의로 모으기 전의 식을 그대로 옮긴 기준(origin/main 시점).
const oldCalcIndividualIncomeTax = (preTaxPayout: number) => Math.round(preTaxPayout * 0.033);
const oldSplitWithholdingTax = (preTaxAmount: number, withholdingAmount: number) => {
  const incomeTax = Math.min(Math.floor(preTaxAmount * 0.03), withholdingAmount);
  return { incomeTax, localIncomeTax: withholdingAmount - incomeTax };
};

const FIXED_PAYOUTS = [
  0, 1, 29, 30, 31, 33, 99, 100, 101, 999, 1000, 12345, 1000001, 123456789, 9007199254, 2 ** 40,
];
// 반올림 경계: round(x * 0.033) 이 바뀌는 지점은 x = (k + 0.5) / 0.033 — 큰 값까지 k 를 퍼뜨려 앞뒤 ±1 을 본다.
const ROUNDING_BOUNDARY = Array.from({ length: 100 }, (_, i) => 1 + i * i * 100).flatMap((k) => {
  const x = Math.floor((k + 0.5) / 0.033);
  return [x - 1, x, x + 1];
});
const SWEEP = Array.from({ length: 3001 }, (_, i) => i);
const ALL_PAYOUTS = [...new Set([...FIXED_PAYOUTS, ...ROUNDING_BOUNDARY, ...SWEEP])];

describe("WITHHOLDING_RATE 정의", () => {
  it("소득세 + 지방소득세 가 합계와 같고 라벨이 3.3% 이다", () => {
    expect(WITHHOLDING_RATE.incomeTax + WITHHOLDING_RATE.localIncomeTax).toBeCloseTo(WITHHOLDING_RATE.total, 12);
    expect(WITHHOLDING_RATE.total).toBe(0.033);
    expect(WITHHOLDING_RATE.incomeTax).toBe(0.03);
    expect(WITHHOLDING_RATE.localIncomeTax).toBe(0.003);
    expect(WITHHOLDING_RATE.label).toBe("3.3%");
  });
});

describe("calcIndividualIncomeTax — 옛 식과 동일", () => {
  it("모든 지급액 표본", () => {
    for (const payout of ALL_PAYOUTS) {
      expect(calcIndividualIncomeTax(payout), String(payout)).toBe(oldCalcIndividualIncomeTax(payout));
    }
  });
});

describe("splitWithholdingTax — 옛 식과 동일", () => {
  it("지급액 × 원천세(정상값·0원·과소·과대) 조합 전부", () => {
    for (const pre of ALL_PAYOUTS) {
      const normal = oldCalcIndividualIncomeTax(pre);
      for (const withheld of [normal, 0, Math.max(0, normal - 1), normal + 7]) {
        expect(splitWithholdingTax(pre, withheld), `${pre}/${withheld}`).toEqual(oldSplitWithholdingTax(pre, withheld));
      }
    }
  });
});

describe("화면·명세서 문구는 바이트 동일", () => {
  it("셀러 명세서 라벨", () => {
    expect(SELLER_STATEMENT_LABELS.individual.withholding).toBe("세금 공제 (3.3%)");
  });
  it("용어집 원천세 정의·산식", () => {
    expect(MONEY_TERMS.withholdingTax.definition).toBe("개인 셀러 지급액의 3.3%. 셀러 몫에서 떼어 대신 납부한다");
    expect(MONEY_TERMS.withholdingTax.column).toBe("셀러지급액 × 3.3% (개인 셀러만)");
  });
});
