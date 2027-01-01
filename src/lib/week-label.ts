const DAY_MS = 24 * 60 * 60 * 1000;

/** UTC 자정으로 담긴 날짜(YYYY-MM-DD 성분) → 「12.28」. */
export function formatMonthDay(date: Date): string {
  return `${date.getUTCMonth() + 1}.${date.getUTCDate()}`;
}

/**
 * 주를 「12.28 ~ 1.3」(월요일 ~ 일요일)로 부른다. 「N월 N주차」는 세는 규칙이 여럿이라 같은 주가
 * 화면마다 다른 이름이 되고, 줄여 쓰면(「2/1」) 날짜로 잘못 읽힌다 — 홈은 실제 날짜만 쓴다.
 */
export function formatWeekRange(monday: Date): string {
  return `${formatMonthDay(monday)} ~ ${formatMonthDay(new Date(monday.getTime() + 6 * DAY_MS))}`;
}
