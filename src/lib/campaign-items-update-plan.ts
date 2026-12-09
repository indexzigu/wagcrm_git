/**
 * 판매캠페인 품목 수정 기안(`update_campaign_items`, 2026-12-06)의 **값 계산** SSOT — 순수·client-safe.
 *
 * 브랜드 정산서(상품별 수량과 단가)로 이미 있는 품목 줄(매출 상세내역)의 수량·요율을 채운다. 기안 초안(앱 내부 창구
 * `agent-internal/campaign-items-update-draft.ts`)과 승인 실행기(`write-actions/update-campaign-items.ts`)가 **같은 함수**로
 * 계산한다 — 승인 때 다시 계산해 기안에 저장된 값과 같을 때만 반영한다(승인자가 본 값 = 실행되는 값).
 *
 * 계산 규칙(오너 확정 2026-12-06):
 *  - 단가는 돈의 방향으로 이름 붙인 칸 셋 중 하나로 받는다. 정산서 머리글 「공급가」는 보통 우리가 브랜드에 내는 값이지만
 *    우리가 받는 수수료를 그 머리글로 적어 보내는 브랜드도 있어(2026-12-06 실사례), 머리글이 아니라 방향으로 칸을 고른다.
 *  - `supplyPrice`(우리가 한 개당 브랜드에 내는 값): 수수료율 = (1 − 그 값 ÷ 판매가) × 100, 원가 = 그 값 그대로.
 *  - `commissionPerUnit`(우리가 한 개당 받는 수수료): 수수료율 = 그 값 ÷ 판매가 × 100, 원가 = 판매가 − 그 값.
 *    이때 정산서 합계 Σ 수량 × 그 값 = 우리 영업 수익.
 *  - `feeRate`: 그 값 그대로.
 *  - 셀러 수수료율 = 수수료율 − `OPERATOR_FIXED_SHARE_PCT`(우리 고정 몫 20%p). 단 `sellerMarginRate` 를 받은 줄은 그 값
 *    그대로다(2026-12-09 — 정산서에 셀러 몫이 없고, 브랜드마다 셀러 요율 정하는 법이 달라서. 예: 지난 회차와 같은 일괄 요율).
 *    총수수료율보다 크면 거절한다.
 *  - 원가(`costPrice`, 화면 「공급가」)는 받은 돈 값에서 바로 만든다(반올림한 수수료율에서 거꾸로 만들지 않는다).
 *    수수료율을 받은 줄은 화면 품목 표와 같은 `computeSupplyPrice`(판매가 × (1 − 수수료율)).
 *  - 실매출 = 수량 × 판매가.
 *  - 판매가는 부르는 쪽이 정한다 — 기안에 정산서 판매가(`salePrice`)가 있으면 그 값, 없으면 품목 줄의 판매가(비었으면 판매
 *    조건 판매가 — `resolveCampaignDealPrices` 와 같은 채움). 이 함수는 받은 판매가로 계산만 한다.
 */
import { computeSupplyPrice } from "@/utils/deal-panel-helpers";

/** 우리 고정 몫(%p) — 셀러 수수료율 = 품목 수수료율 − 이 값(오너 확정 2026-12-06). */
export const OPERATOR_FIXED_SHARE_PCT = 20;

/** 수수료율·셀러 수수료율 저장 자릿수(소수점 아래). 칸은 Decimal(자릿수 제한 없음)이라 부동소수 찌꺼기만 걷어 낸다. */
const RATE_DECIMALS = 4;

export function roundRate(value: number): number {
  const factor = 10 ** RATE_DECIMALS;
  return Math.round(value * factor) / factor;
}

/** 품목 줄의 바뀔 값(또는 지금 값) — 품목 표 저장(`campaignDeals`)이 쓰는 칸들. */
export type CampaignItemValues = {
  quantity: number;
  actualSales: number;
  feeRate: number | null;
  sellerMarginRate: number | null;
  costPrice: number | null;
};

/** 봇이 품목 줄 하나에 넣는 값 — 우리가 내는 단가·우리가 받는 단위당 수수료·수수료율 중 정확히 하나. */
export type CampaignItemUpdateInput = {
  quantity: number;
  supplyPrice?: number;
  commissionPerUnit?: number;
  feeRate?: number;
  /** 셀러 수수료율 직접 지정 — 없으면 수수료율 − 우리 고정 몫. */
  sellerMarginRate?: number;
};

export type CampaignItemPlan = { ok: true; next: CampaignItemValues } | { ok: false; reason: string };

/**
 * 품목 줄 하나의 바뀔 값. 판매가가 없거나 0 이면 요율을 정할 수 없어 거절한다. 내는 단가가 판매가보다 크거나, 받는 수수료가 판매가 이상이거나, 수수료율이
 * 고정 몫보다 작아 셀러 수수료율이 음수가 되면 거절한다(정산서 읽기 오류일 가능성이 커서 짐작으로 저장하지 않는다).
 */
export function planCampaignItemUpdate(
  sellingPrice: number | null,
  input: CampaignItemUpdateInput,
): CampaignItemPlan {
  if (sellingPrice == null || !Number.isFinite(sellingPrice) || sellingPrice <= 0) {
    return { ok: false, reason: "판매가가 비어 있거나 0 이라 수수료율을 정할 수 없습니다." };
  }
  let feeRate: number;
  let costPrice: number;
  if (input.supplyPrice !== undefined) {
    if (input.supplyPrice <= 0) {
      // 빈 칸을 0 으로 읽으면 수수료율 100% 가 된다 — 수수료율 입력 경로도 100% 는 거절한다.
      return { ok: false, reason: "공급가가 0원입니다. 정산서 칸을 다시 확인해 주세요." };
    }
    if (input.supplyPrice > sellingPrice) {
      return {
        ok: false,
        reason: `공급가(${input.supplyPrice.toLocaleString("ko-KR")}원)가 판매가(${sellingPrice.toLocaleString("ko-KR")}원)보다 큽니다.`,
      };
    }
    feeRate = roundRate((1 - input.supplyPrice / sellingPrice) * 100);
    costPrice = input.supplyPrice;
  } else if (input.commissionPerUnit !== undefined) {
    if (input.commissionPerUnit >= sellingPrice) {
      return {
        ok: false,
        reason: `단위당 수수료(${input.commissionPerUnit.toLocaleString("ko-KR")}원)가 판매가(${sellingPrice.toLocaleString("ko-KR")}원) 이상입니다.`,
      };
    }
    feeRate = roundRate((input.commissionPerUnit / sellingPrice) * 100);
    costPrice = sellingPrice - input.commissionPerUnit;
  } else if (input.feeRate !== undefined) {
    feeRate = roundRate(input.feeRate);
    const supply = computeSupplyPrice(sellingPrice, feeRate);
    if (supply == null) return { ok: false, reason: `수수료율(${input.feeRate}%)이 0 이상 100 미만이 아닙니다.` };
    costPrice = supply;
  } else {
    return { ok: false, reason: "공급가(supplyPrice)·단위당 수수료(commissionPerUnit)·수수료율(feeRate) 중 하나가 필요합니다." };
  }
  if (input.sellerMarginRate !== undefined) {
    const given = roundRate(input.sellerMarginRate);
    if (given < 0 || given > feeRate) {
      return {
        ok: false,
        reason: `셀러 수수료율(${given}%)이 0 이상 총수수료율(${feeRate}%) 이하가 아닙니다.`,
      };
    }
    return {
      ok: true,
      next: { quantity: input.quantity, actualSales: input.quantity * sellingPrice, feeRate, sellerMarginRate: given, costPrice },
    };
  }
  const sellerMarginRate = roundRate(feeRate - OPERATOR_FIXED_SHARE_PCT);
  if (sellerMarginRate < 0) {
    return {
      ok: false,
      reason: `수수료율(${feeRate}%)이 우리 고정 몫(${OPERATOR_FIXED_SHARE_PCT}%p)보다 작아 셀러 수수료율이 음수가 됩니다. 셀러 수수료율을 직접 정하려면 sellerMarginRate 를 넣으세요.`,
    };
  }
  return {
    ok: true,
    next: {
      quantity: input.quantity,
      actualSales: input.quantity * sellingPrice,
      feeRate,
      sellerMarginRate,
      costPrice,
    },
  };
}

/** 두 값 묶음이 같은가 — Decimal 을 숫자로 옮긴 값의 부동소수 찌꺼기는 허용한다. */
export function sameItemValues(a: CampaignItemValues, b: CampaignItemValues): boolean {
  const close = (x: number | null, y: number | null) =>
    x === null || y === null ? x === y : Math.abs(x - y) < 0.00005;
  return (
    a.quantity === b.quantity &&
    close(a.actualSales, b.actualSales) &&
    close(a.feeRate, b.feeRate) &&
    close(a.sellerMarginRate, b.sellerMarginRate) &&
    close(a.costPrice, b.costPrice)
  );
}
