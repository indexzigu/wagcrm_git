/** 매출 목표 입력 칸의 합계·나누기 계산(순수 함수). 비어 있는 달(null)은 「미정」이고 0 과 다르다. */

const SPLIT_UNIT = 10_000;

export function sumMonthlyTargets(monthly: ReadonlyArray<number | null>): number {
  return monthly.reduce<number>((sum, value) => sum + (value ?? 0), 0);
}

/** 연간 목표에서 월 합계를 뺀 금액. 연간 목표가 없으면 null. */
export function remainingMonthlyTarget(annual: number | null, monthly: ReadonlyArray<number | null>): number | null {
  return annual === null ? null : annual - sumMonthlyTargets(monthly);
}

/**
 * 남은 금액을 **비어 있는 달에만** 만원 단위로 고르게 나눈다. 이미 적은 달은 건드리지 않는다.
 * 나누어떨어지지 않는 몫은 마지막 빈 달에 더해 합계가 연간 목표와 정확히 맞는다.
 * 달마다 만원이 안 되면 마지막 빈 달에만 넣고 나머지는 비워 둔다.
 * 나눌 것이 없으면(빈 달 없음 · 남은 금액 0 이하) null.
 */
export function splitRemainingEvenly(
  annual: number | null,
  monthly: ReadonlyArray<number | null>,
): Array<number | null> | null {
  const remaining = remainingMonthlyTarget(annual, monthly);
  const emptyMonths = monthly.flatMap((value, index) => (value === null ? [index] : []));
  if (remaining === null || remaining <= 0 || emptyMonths.length === 0) return null;
  const share = Math.floor(remaining / emptyMonths.length / SPLIT_UNIT) * SPLIT_UNIT;
  const last = emptyMonths[emptyMonths.length - 1];
  return monthly.map((value, index) =>
    value !== null ? value : index === last ? remaining - share * (emptyMonths.length - 1) : share || null,
  );
}

/** 「250,000,000」처럼 친 값에서 숫자만 남긴다. 비우면 null(목표 없음)이고 0 과 다르다. */
export function parseAmount(value: string): number | null {
  // 붙여 넣은 「12,000.50」의 소수점을 지우면 100배가 된다 — 소수점 뒤는 버린다.
  const digits = value.split(".")[0].replace(/\D/g, "").slice(0, 13);
  return digits === "" ? null : Number(digits);
}
