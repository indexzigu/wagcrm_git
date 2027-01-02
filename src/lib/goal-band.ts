/**
 * 매출 목표 달성률 밴드 — 홈 목표 판(흰 표면)의 색 규칙 SSOT.
 *
 * 오너 확정 2026-07-15(모바일 색 배치 시안). 데스크톱·모바일 히어로가 **같은 규칙**을
 * 쓰게 하려고 여기 한 곳에 둔다 — 각 화면이 따로 삼항을 쓰면 또 갈라진다(그게 이 버그의
 * 원인이었다).
 *
 * 고치는 문제(둘은 서로 다른 고장이다):
 * - 모바일(`mobile-home-view.tsx`): 달성률이 값과 무관하게 **항상 구 골드**였다(삼항 없음).
 *   61%도 119%도 같은 색 — 색이 값의 함수가 아니었다.
 * - 데스크톱(`dashboard-home.tsx`): `isUp ? 구 골드 : 흐림`이라 **방향이 거꾸로**였다
 *   (초과=하이라이트, 미달=더 흐림). 아직 미적용 — 이 모듈을 소비하면 해소된다.
 *
 * 3밴드 설계:
 * - 달성(≥100%) = 브랜드 청록.
 * - 정상(80~99%) = 본문색.
 *   늘 있는 상태라 칠하면 심각 미달이 안 튄다(리스크 카드의 MISSING_SALES=slate-400과 같은 논리).
 * - 심각(<80%) = 본문색 + 화면의 안내 문구(「파이프라인 점검」 등).
 */

export type GoalBand = "achieved" | "normal" | "missed";

/** 심각 미달 임계(%) — 이 아래면 조치 신호(오너 확정 2026-07-15) */
export const GOAL_MISS_THRESHOLD = 80;

/** 달성 임계(%) — 달성색 승격선 */
export const GOAL_ACHIEVED_THRESHOLD = 100;

/**
 * 달성률(%) → 밴드. 목표 미설정 등으로 산출 불가면 `null`(호출부가 "미설정"을 렌더).
 *
 * 경계는 `>= 100` 달성 / `< 80` 심각 — 즉 정확히 80%는 "정상"이고 정확히 100%는 "달성"이다.
 */
export function resolveGoalBand(rate: number | null | undefined): GoalBand | null {
  if (rate == null || !Number.isFinite(rate)) return null;
  if (rate >= GOAL_ACHIEVED_THRESHOLD) return "achieved";
  if (rate < GOAL_MISS_THRESHOLD) return "missed";
  return "normal";
}

/**
 * 밴드별 달성률 **숫자 색** — 흰 판 전용(오너 승인 2027-01-02 에 진한 청록 판이 흰 판으로 바뀌었다).
 *
 * 미달을 빨갛게 칠하지 않는다: 이 화면에서 빨강은 「지금 처리할 건수」에만 쓴다. 월초에는 늘 미달이라
 * 빨간 막대가 평상시가 된다. 얼마나 모자란지는 막대 길이와 오늘 표시, 옆 문구가 말한다. `--goal-miss`·`--accent-achieve` 는 어두운 표면 전용이라 여기 옮기지 말 것.
 */
export const GOAL_BAND_TEXT_ON_WHITE: Record<GoalBand, string> = {
  achieved: "text-primary",
  normal: "text-foreground",
  missed: "text-foreground",
};

/** 목표 미설정 — 값이 없는 상태라 가장 흐리다. */
export const GOAL_BAND_TEXT_UNSET_ON_WHITE = "text-muted-foreground";

/**
 * 진행바 너비(%) — 트랙을 넘을 수 없으므로 100에서 자른다.
 * 초과분(예: 118.9%)은 **숫자가 말한다**. 바가 달성색으로 가득 찬 것 자체가 달성 신호다.
 */
export function goalBarWidth(rate: number | null | undefined): number {
  if (rate == null || !Number.isFinite(rate) || rate <= 0) return 0;
  return Math.min(rate, 100);
}
