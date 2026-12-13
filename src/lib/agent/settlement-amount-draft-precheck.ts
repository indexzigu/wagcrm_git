import type { Prisma } from "@prisma/client";
import { SETTLEMENT_AMOUNT_FIELD_LABELS, type SettlementAmountField } from "@/lib/settlement-amount-fields";
import { expectedMismatchRejection, lineItemGrossSalesRejection } from "./settlement-amount-guards";

/**
 * 봇 정산 금액 수정 기안 시점 사전 점검 — 승인해도 적용될 수 없는 요청은 기안을 만들지 않고 이유를 돌려준다.
 *
 * 승인 시점 실행기(`write-actions/update-settlement-amount.ts`)가 쓰는 것과 **같은** 판정 함수
 * (`settlement-amount-guards.ts` 의 `lineItemGrossSalesRejection` → `expectedMismatchRejection`)를 같은 순서로 부른다.
 * ⛔ 판정·문구를 여기서 다시 쓰지 말 것 — 두 곳이 갈리면 「기안은 됐는데 승인하면 실패」가 재발한다.
 * 승인 시점 검사는 이 점검과 승인 사이에 값이 바뀌는 경우의 안전망으로 그대로 남는다.
 *
 * 여기서 판정하지 **않는** 것(승인 시점 실행기만 본다):
 *  - 정산 확정 거부 — 시스템 실행자만 막히고 사람이 승인하면 적용되므로 기안 시점 거절 사유가 아니다.
 *  - 파생 재계산 사후 조건 — 품목의 요율·원가 칸을 읽어야 하는데 봇 DB 역할에는 닫혀 있다.
 *
 * ⛔ 읽기 전용이다 — 승인 실행기·파생 계산·쓰기 모듈을 들이지 말 것(봇 작업 실행기가 import 한다.
 *    `settlement-amount-draft-precheck.contract.test.ts` 가 import 그래프를 잠근다).
 * 조회는 전부 명시 select 다 — 봇 역할은 품목 표의 id·campaignId·dealId 칸만 읽을 수 있다
 * (마이그레이션 20261027120000). `count` 는 그 두 칸만 쓴다.
 */
export type SettlementAmountDraftPrecheckClient = Pick<Prisma.TransactionClient, "salesCampaign" | "campaignDeal">;

export type SettlementAmountDraftPrecheck = { ok: true } | { ok: false; detail: string };

/** 기안이 고칠 수 있는 금액 칸 전부 — 칸 목록의 정본(`SETTLEMENT_AMOUNT_FIELD_LABELS`)에서 만든다. */
const AMOUNT_COLUMNS = Object.fromEntries(
  Object.keys(SETTLEMENT_AMOUNT_FIELD_LABELS).map((field) => [field, true]),
) as Record<SettlementAmountField, true>;

export async function precheckSettlementAmountDraft(
  client: SettlementAmountDraftPrecheckClient,
  args: { campaignId: string; field: SettlementAmountField; expectedCurrentKrw: number | null },
): Promise<SettlementAmountDraftPrecheck> {
  const campaign = await client.salesCampaign.findUnique({
    where: { id: args.campaignId },
    select: { id: true, ...AMOUNT_COLUMNS },
  });
  if (!campaign) return { ok: false, detail: "정산 금액을 고칠 캠페인을 찾을 수 없습니다." };

  if (args.field === "actualSales") {
    const dealCount = await client.campaignDeal.count({ where: { campaignId: campaign.id } });
    const rejection = lineItemGrossSalesRejection(args.field, dealCount);
    if (rejection) return { ok: false, detail: rejection };
  }

  const mismatch = expectedMismatchRejection(args.field, campaign[args.field], args.expectedCurrentKrw);
  if (mismatch) return { ok: false, detail: mismatch };
  return { ok: true };
}
