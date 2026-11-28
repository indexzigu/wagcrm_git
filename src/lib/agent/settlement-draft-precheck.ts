import type { Prisma } from "@prisma/client";
import { isValidSettlementAction, type SettlementTarget } from "@/lib/settlement-status";
import { resolveSettlementFlagSnapshot } from "@/lib/settlement-flag-snapshot";

/**
 * 봇 정산 확정 기안 시점 사전 점검 — 승인해도 적용될 수 없는 요청은 기안을 만들지 않고 이유를 돌려준다.
 *
 * 승인 시점 실행기(`write-actions/confirm-settlement.ts`)가 쓰는 것과 **같은** 상태기계(`isValidSettlementAction`)와
 * **같은** 플래그 정본 선택(`resolveSettlementFlagSnapshot` — 묶음이면 묶음 스칼라, 채널은 대표 멤버 값)으로 판정한다.
 * ⛔ 판정을 여기서 다시 쓰지 말 것 — 두 곳이 갈리면 「기안은 됐는데 승인하면 실패」가 재발한다.
 * 승인 시점 검사는 이 점검과 승인 사이에 상태가 바뀌는 경우의 안전망으로 그대로 남는다.
 *
 * ⛔ 읽기 전용이다 — 플래그 쓰기·승인 실행 모듈을 들이지 말 것(봇 작업 실행기가 import 한다.
 *    `settlement-draft-precheck.contract.test.ts` 가 import 그래프를 잠근다).
 * 금액 게이트는 여기서 판정하지 않는다(승인 시점 계획이 소유 — 이 점검은 상태기계 순서·중복만 막는다).
 */
export type SettlementDraftPrecheckClient = Pick<Prisma.TransactionClient, "salesCampaign">;

export type SettlementDraftPrecheck = { ok: true } | { ok: false; detail: string };

const FLAG_COLUMNS = { isDepositReceived: true, isPayoutCompleted: true, isSupplierPayoutCompleted: true } as const;

/**
 * 거절 문구의 안내 꼬리 — 선행 칸 미완료·이미 완료 어느 쪽이든 맞는 중립 문구다(구체 사유는 상태기계 reason 원문이 말한다).
 * ⛔ 「선행 칸을 먼저 체크하세요」를 여기 박지 말 것 — 「이미 지급 완료」 거절에도 붙어 틀린 안내가 된다.
 */
const REFUSAL_HINT = "CRM 화면에서 지금 정산 상태를 확인하세요.";

export async function precheckSettlementDraft(
  client: SettlementDraftPrecheckClient,
  args: { campaignId: string; target: SettlementTarget },
): Promise<SettlementDraftPrecheck> {
  const campaign = await client.salesCampaign.findUnique({
    where: { id: args.campaignId },
    select: { salesChannel: true, groupId: true, ...FLAG_COLUMNS, group: { select: FLAG_COLUMNS } },
  });
  if (!campaign) return { ok: false, detail: "정산을 확정할 캠페인을 찾을 수 없습니다." };

  const group = campaign.groupId ? campaign.group : null;
  const flags = resolveSettlementFlagSnapshot(campaign, group);
  const validity = isValidSettlementAction({ salesChannel: campaign.salesChannel, ...flags }, args.target);
  if (validity.ok) return { ok: true };
  return { ok: false, detail: `정산 확정 불가: ${validity.reason} ${REFUSAL_HINT}` };
}
