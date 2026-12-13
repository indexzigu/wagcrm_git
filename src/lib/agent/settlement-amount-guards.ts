import { Prisma } from "@prisma/client";
import type { DecimalLike } from "@/lib/campaign-row";
import {
  SETTLEMENT_AMOUNT_FIELD_LABELS,
  formatSettlementAmountKrw,
  type SettlementAmountField,
} from "@/lib/settlement-amount-fields";

/**
 * 정산 금액 수정(`update_settlement_amount`)의 **실행자와 무관한** 거절 판정 — 승인 시점 실행기
 * (`write-actions/update-settlement-amount.ts`)와 봇 기안 시점 사전 점검(`settlement-amount-draft-precheck.ts`)이
 * **같은 함수**로 판정한다(`settlement-amount-draft-precheck.contract.test.ts` 가 두 호출을 잠근다). ⛔ 판정·문구를 두 곳에 따로 적지 말 것 — 갈리면 「기안은 됐는데 승인하면 실패」가 재발한다.
 * Prisma Decimal 을 쓰므로 서버 전용이다 — 클라이언트 번들이 읽는 `settlement-amount-fields.ts` 에 넣지 말 것.
 */

/**
 * 저장값과 기안자가 본 값이 같은가 — **Decimal 로** 비교한다.
 *
 * ⛔ `Number(current) === expected` 로 바꾸지 말 것: 그러면 `null` 이 0 으로 접혀(`Number(null)`
 * 은 0) 「비어 있음」을 0원으로 본 기안이 통과한다. 물품대금의 0 은 「다른 캠페인 계산서에
 * 합산됨」 표시라 null 과 뜻이 반대다(`goods-cost.ts` 3-상태).
 * 「이미 반영됨」 판정(`already-applied.ts`)도 이것을 쓴다.
 */
export function matchesExpected(current: DecimalLike, expected: number | null): boolean {
  if (current == null) return expected === null;
  if (expected === null) return false;
  return new Prisma.Decimal(current.toString()).equals(expected);
}

export function toAmount(value: DecimalLike): number | null {
  return value == null ? null : Number(value.toString());
}

/**
 * 총 거래액은 품목이 있으면 **품목 합계가 정본**이다 — 정본 PATCH 는 품목을 저장할 때 이 칸을
 * 품목 합으로 덮어쓰고(재무 카드도 이 칸을 읽기 전용으로 보여 준다), 파생 계산의 품목 보정
 * 루프는 이 칸이 아니라 품목 행을 읽는다. 품목을 그대로 둔 채 이 칸만 바꾸면 총 거래액과
 * 품목 합이 갈리고 손익은 움직이지 않는 조용한 어긋남이 생기므로 거부한다.
 * 거절이면 문구를, 아니면 null.
 */
export function lineItemGrossSalesRejection(field: SettlementAmountField, dealCount: number): string | null {
  if (field !== "actualSales" || dealCount <= 0) return null;
  return (
    `정산 금액 수정 불가: 품목이 ${dealCount}개 있는 캠페인의 총거래액은 품목 합계에서 정해집니다. ` +
    "재무 카드에서 품목 금액을 고치세요."
  );
}

/** 저장값이 기안자가 본 값과 다르면 거절 문구를, 같으면 null. */
export function expectedMismatchRejection(
  field: SettlementAmountField,
  current: DecimalLike,
  expected: number | null,
): string | null {
  if (matchesExpected(current, expected)) return null;
  return (
    `정산 금액 수정 불가: ${SETTLEMENT_AMOUNT_FIELD_LABELS[field]}의 현재 값이 기안 때와 다릅니다 ` +
    `(기안: ${formatSettlementAmountKrw(expected)} · 현재: ${formatSettlementAmountKrw(toAmount(current))}). ` +
    "최신 값을 확인한 뒤 다시 기안하세요."
  );
}
