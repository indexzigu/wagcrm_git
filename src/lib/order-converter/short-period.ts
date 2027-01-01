const PERIOD = /^(\d{4})\.(\d{2})\.(\d{2}) ~ (\d{4})\.(\d{2})\.(\d{2})$/;

/**
 * 「2026.12.12 ~ 2026.12.28」 → 「12.12 ~ 12.28」. 긴 표기는 좁은 칸에서 끝나는 날이 잘린다.
 * 끝난 캠페인은 몇 해 전 것일 수 있어 연도를 두 자리로 남긴다. 모양이 다른 값은 그대로 둔다.
 */
export function shortPeriod(period: string, { withYear = false } = {}): string {
  const match = PERIOD.exec(period.trim());
  if (!match) return period;
  const [, startYear, startMonth, startDay, endYear, endMonth, endDay] = match;
  const start = `${withYear ? `${startYear.slice(2)}.` : ""}${startMonth}.${startDay}`;
  const end = `${withYear && endYear !== startYear ? `${endYear.slice(2)}.` : ""}${endMonth}.${endDay}`;
  return `${start} ~ ${end}`;
}
