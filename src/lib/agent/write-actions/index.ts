/**
 * WRITE 액션 화이트리스트 레지스트리 + 디스패처.
 *
 * 핸들러 본체는 액션별 파일(`./add-entity-memo` 등)에 있다 — 여기서는 등록·실행만 한다.
 * payload 화이트리스트 디스패치 — ActionProposal.payload = {action, args}에서
 * action 문자열로 이 맵만 조회한다. 임의 {service,method} eval은 절대 금지(R1) —
 * 여기서는 사전에 등록된 핸들러만 호출 가능하다.
 */
import type { Prisma } from "@prisma/client";
import { addCampaignItemsAction } from "./add-campaign-items";
import { addEntityMemoAction } from "./add-entity-memo";
import { applyStatementPaymentAction } from "./apply-statement-payment";
import { changeDealStatusAction } from "./change-deal-status";
import { confirmSettlementAction } from "./confirm-settlement";
import { createCampaignRoundAction } from "./create-campaign-round";
import { createOrderCampaignAction } from "./create-order-campaign";
import { createSalesCampaignRoundAction } from "./create-sales-campaign-round";
import { createSalesCampaignGroupRoundAction } from "./create-sales-campaign-group-round";
import { createPartnerAction } from "./create-partner";
import { createDealAction } from "./create-deal";
import { updateSettlementAmountAction } from "./update-settlement-amount";
import { updateRecordAction } from "./update-record";
import { upsertProductMappingsAction } from "./upsert-product-mappings";
import { updateCampaignItemsAction } from "./update-campaign-items";
import type { WriteActionDefinition, WriteActionEffectSpec, WriteActionResult } from "./types";

/**
 * WRITE 액션 화이트리스트. Phase 5 HITL은 add_entity_memo, change_deal_status,
 * confirm_settlement 3종으로 시작했고(청사진 확정 설계), 에이전트가 거래처·딜을
 * 등록할 수 있도록 create_partner, create_deal 2종을 더했고, 금액 칸 정정용(확정된 정산은 사람 승인만)
 * update_settlement_amount 를 더했고, 화면에서 고칠 수 있는 칸을 화면 저장과 같은 본체로 고치는
 * update_record 를 더했고, 주문캠페인 상품 매핑을 새로 넣거나 고치는 upsert_product_mappings 를 더했고, 구글 캘린더에서 들어온
 * 새 회차를 만드는 create_campaign_round([캘린더수집] — 캘린더 수집만 기안, 봇 도구 아님)를 더했고, 판매캠페인 품목에
 * 하위품목을 덧붙이는 add_campaign_items(T-271)를 더하고, 네이버 상품에 연결된 주문캠페인을 새로 만드는 create_order_campaign 을
 * 더하고, 이전 회차와 스토어 상품으로 판매캠페인 다음 회차를 만드는 create_sales_campaign_round 를 더하고, 지난 캠페인 그룹을 이어
 * 다음 회차 캠페인들과 새 그룹을 만드는 create_sales_campaign_group_round 를 더하고, 브랜드 정산서로 이미 있는 판매캠페인 품목 줄의
 * 수량·요율을 채우는 update_campaign_items 를 더하고, 정산서 메일의 공급사 대금·지급일을 넣는 apply_statement_payment(메일
 * 수집만 기안, 봇 도구 아님)를 더한 15종이다(승인은 언제나 수동, 사람만 — `approval-policy.ts`).
 */
export const WRITE_ACTIONS: Record<string, WriteActionDefinition> = {
  add_entity_memo: addEntityMemoAction,
  change_deal_status: changeDealStatusAction,
  create_partner: createPartnerAction,
  create_deal: createDealAction,
  confirm_settlement: confirmSettlementAction,
  update_settlement_amount: updateSettlementAmountAction,
  update_record: updateRecordAction,
  upsert_product_mappings: upsertProductMappingsAction,
  create_campaign_round: createCampaignRoundAction,
  add_campaign_items: addCampaignItemsAction,
  create_order_campaign: createOrderCampaignAction,
  create_sales_campaign_round: createSalesCampaignRoundAction,
  create_sales_campaign_group_round: createSalesCampaignGroupRoundAction,
  update_campaign_items: updateCampaignItemsAction,
  apply_statement_payment: applyStatementPaymentAction,
};

export type WriteActionName = keyof typeof WRITE_ACTIONS;

/**
 * WRITE 액션을 화이트리스트 경유로 실행한다. 등록되지 않은 action은 즉시 거부한다 —
 * 임의 서비스/메서드를 동적으로 호출하는 경로는 존재하지 않는다(R1).
 */
export async function executeWriteAction(
  action: string,
  args: unknown,
  actor: string,
  tx: Prisma.TransactionClient
): Promise<WriteActionResult> {
  const definition = WRITE_ACTIONS[action];
  if (!definition) {
    throw new Error(`등록되지 않은 WRITE 액션입니다 (화이트리스트에 없음): ${action}`);
  }

  const parsed = definition.argsSchema.safeParse(args);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`WRITE 액션 args 검증 실패 (${action}): ${issues}`);
  }

  return definition.handler(parsed.data, actor, tx);
}

/**
 * 실행이 커밋된 뒤 수행할 후속 처리 명세를 액션 이름으로 조회한다.
 *
 * `executeWriteAction` 의 반환 타입(`WriteActionResult`)은 `ActionProposal.executionResult`
 * 로 그대로 직렬화되므로 여기에 후속 처리 정보를 얹지 않고 **별도 조회**로 분리한다.
 */
/** 승인 실행 트랜잭션의 시간 상한(ms) — 액션이 정하지 않았거나 모르는 액션이면 undefined(Prisma 기본값). */
export function resolveWriteActionTxTimeoutMs(action: string): number | undefined {
  return Object.hasOwn(WRITE_ACTIONS, action) ? WRITE_ACTIONS[action].txTimeoutMs : undefined;
}

export function resolveWriteActionEffects(
  action: string,
  result: WriteActionResult
): WriteActionEffectSpec {
  const definition = WRITE_ACTIONS[action];
  if (!definition) {
    throw new Error(`등록되지 않은 WRITE 액션입니다 (화이트리스트에 없음): ${action}`);
  }
  return definition.effects(result);
}
