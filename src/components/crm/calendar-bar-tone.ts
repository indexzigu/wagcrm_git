import { statusBarClassName } from "@/components/crm/status-badge";
import type { CampaignStatus } from "@/lib/crm-types";

/**
 * 데스크톱 캘린더의 바·범례 색(2026-12-28 오너 승인 시안 5번 「끝난 판매는 옅은 색으로 물러난다」).
 *
 * 판매가 끝난 네 상태(판매마감·정산대기·정산중·정산완료)만 여기서 덮어쓴다 — 옅은 채움에 짙은
 * 글자를 얹어 「판매중」의 진한 채움이 먼저 보이게 한다. 나머지(제안중·세팅대기·판매중·드랍)는
 * 공용 `statusBarClassName` 그대로다. 드랍은 판매 뒤 단계가 아니라서 대상이 아니다.
 *
 * 대비는 흰 칸·주말·앞뒤 달·매출 공백 틴트 다섯 바탕 중 최저값으로 계산했다.
 *   글자(4.5 이상): 판매마감 9.85 · 정산대기 6.84 · 정산중 5.98 · 정산완료 5.21
 *   테두리와 칸(3 이상): 판매마감 4.27 · 정산대기 3.19 · 정산중 3.56 · 정산완료 3.39
 * ⛔ 테두리 불투명도를 /70 이하로 낮추지 말 것(정산완료 2.83 · 정산대기 2.69).
 * ⛔ 정산중 글자를 `text-status-info` 로 되돌리지 말 것(공백 틴트 칸 위에서 4.46).
 */
export const calendarBarClassName: Record<CampaignStatus, string> = {
  ...statusBarClassName,
  CLOSED: "border border-slate-500 bg-slate-300 text-slate-800",
  SETTLEMENT_WAIT:
    "border border-status-caution/80 bg-status-caution-bg text-status-caution-text",
  SETTLEMENT_IN_PROGRESS: "border border-status-info/80 bg-status-info/10 text-slate-600",
  COMPLETED: "border border-status-success/80 bg-status-success-bg text-status-success",
};

/**
 * 일정이 겹친 바의 테. 아직 바꿀 수 있는 일정만 굵게 두르고, 이미 끝난 판매는 1px 로 낮춘다 —
 * 옅은 바 둘레의 굵은 빨강이 「판매중」보다 먼저 보이지 않게 한다.
 */
export function calendarConflictRing(status: CampaignStatus): string {
  const ended =
    status === "CLOSED" ||
    status === "SETTLEMENT_WAIT" ||
    status === "SETTLEMENT_IN_PROGRESS" ||
    status === "COMPLETED";
  return ended ? "ring-1 ring-status-urgent" : "ring-2 ring-status-urgent ring-offset-1";
}
