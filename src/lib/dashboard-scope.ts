// 클라이언트 컴포넌트가 import 하는 모듈 — prisma 등 서버 전용 import 를 두지 말 것.

/**
 * 히어로 단별 짧은 캡션 — **모바일 홈 히어로만** 쓴다(`src/components/mobile/mobile-home-view.tsx`).
 * 데스크톱 대시보드는 범위 안내 줄을 두지 않는다(오너 지시: 맨 위 보조설명 한 줄 제거). 모바일 표면은
 * 손대지 않으므로(P5) 이 두 상수를 지우거나 값을 바꾸면 모바일 화면이 바뀐다 — 모바일을 고칠 때 함께 정리할 것.
 * 범위 정의 자체(드랍 제외 · 이달 걸침 · 올해 시작)는 두 문자열과 `isCountedForDashboard` 가 같은 것을 말해야 한다.
 */
export const DASHBOARD_SCOPE_CAPTION = "드랍 제외 · 이달에 걸친 캠페인 전액";

/** 연간 누적 캡션(모바일 전용) — 시작일이 올해인 캠페인(드랍 제외) 전액(`ytdCampaigns`, desktop-dashboard.ts). */
export const DASHBOARD_YTD_SCOPE_CAPTION = "드랍 제외 · 올해 시작한 캠페인 전액";

/**
 * 대시보드 거래액·매출총이익 집계에 넣을 상태인가. 드랍(DROPPED)은 진행되지 않은 캠페인이라 뺀다.
 * 금액 지표뿐 아니라 개수 지표(운영일·유효 캠페인 수·활성 셀러·추이의 캠페인 수)도 이 술어 하나를 쓴다
 * (오너 2026-10-17). 현재·전월·전전월 모두 같다.
 */
export function isCountedForDashboard(status: string): boolean {
  return status !== "DROPPED";
}
