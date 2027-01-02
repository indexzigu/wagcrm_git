// 클라이언트 컴포넌트가 import 하는 모듈 — prisma 등 서버 전용 import 를 두지 말 것.

/**
 * 대시보드 거래액·매출총이익 집계에 넣을 상태인가. 드랍(DROPPED)은 진행되지 않은 캠페인이라 뺀다.
 * 금액 지표뿐 아니라 개수 지표(운영일·유효 캠페인 수·활성 셀러·추이의 캠페인 수)도 이 술어 하나를 쓴다
 * (오너 2026-10-17). 현재·전월·전전월 모두 같다.
 */
export function isCountedForDashboard(status: string): boolean {
  return status !== "DROPPED";
}
