import type { SettlementCompletionFlags } from "./settlement-status";

/**
 * 정산 완료 플래그 3종의 **정본 값 읽기**(CG-1) — 읽기 전용 모듈.
 *
 * 쓰기 모듈(`settlement-flag-write.ts`)에서 분리한 이유: 봇 작업 실행기의 기안 시점 점검
 * (`agent/settlement-draft-precheck.ts`)이 이 함수를 써야 하는데, 그 경로는 플래그를 쓰는 모듈을 들이면 안 된다
 * (`agent-worker-boundary.contract.test.ts` · `settlement-draft-precheck.contract.test.ts`).
 * 쓰기 모듈은 이 함수를 그대로 재노출하므로 승인 시점 경로가 쓰는 함수와 같은 한 벌이다.
 *
 * 지금 이 캠페인의 정산 플래그 **정본 값**을 고른다 — 그룹이 있으면 그룹 스칼라, 없으면 멤버 행.
 *
 * ⛔ 호출부에서 `group?.isDepositReceived ?? campaign.isDepositReceived` 를 세 번 쓰지 말 것:
 * 세 플래그 중 하나만 빠뜨리면 그 레그의 전진 검증·상태 라벨이 낡은 멤버 값을 본다.
 */
export function resolveSettlementFlagSnapshot(
  campaign: SettlementCompletionFlags,
  group: SettlementCompletionFlags | null,
): SettlementCompletionFlags {
  const owner = group ?? campaign;
  return {
    isDepositReceived: owner.isDepositReceived,
    isPayoutCompleted: owner.isPayoutCompleted,
    isSupplierPayoutCompleted: owner.isSupplierPayoutCompleted,
  };
}
