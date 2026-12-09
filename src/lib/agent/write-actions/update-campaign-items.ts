import type { Prisma } from "@prisma/client";
import { updateCampaignItemsArgsSchema, type UpdateCampaignItemsArgs } from "@/lib/agent-worker/contracts";
import {
  BRAND_DEDUCTION_COUNTERPARTY,
  BRAND_DEDUCTION_INVOICE_MODE,
  campaignDealValues,
  draftFromState,
  readCampaignItemsState,
  settlementItemsTotal,
} from "@/lib/agent-internal/campaign-items-update-draft";
import type { SettlementItemWriteInput } from "@/services/campaignService";
import {
  isSettlementCounterparty,
  isSettlementInvoiceMode,
  type SettlementCounterparty,
  type SettlementInvoiceMode,
} from "@/lib/settlement-items";
import { sameItemValues } from "@/lib/campaign-items-update-plan";
import { recordActivityMemo } from "@/lib/activity-log";
import { CAMPAIGN_INVALIDATION_TAGS } from "@/lib/cache-tags";
// 봇(작업 실행기)이 기안을 만들 때 쓰는 실행자 이름 — 기안자가 스스로 승인·실행하는 길을 막는다.
import { AGENT_WORKER_ACTOR } from "@/lib/agent/agent-worker-proposal";
import { applyRecordChanges, lockRecordRows, readRecordSnapshot } from "../record-update-entities";
import { isAutomatedActor } from "./update-settlement-amount";
import type { WriteActionDefinition, WriteActionResult } from "./types";

export type { UpdateCampaignItemsArgs } from "@/lib/agent-worker/contracts";

/** 금액 대조 허용 오차(원) — Decimal 을 number 로 옮겨 더할 때의 부동소수 찌꺼기만 흡수한다. */
const SUM_TOLERANCE = 0.005;

// The settlement-item columns are plain strings; the full-replace write below
// re-saves every existing row, so an unknown legacy value stops the write
// instead of being re-saved unchecked.
function knownInvoiceMode(value: string): SettlementInvoiceMode {
  if (!isSettlementInvoiceMode(value)) throw new Error(`정산 부가 항목의 계산서 구분 값(${value})을 알 수 없어 반영하지 않았습니다.`);
  return value;
}

function knownCounterparty(value: string): SettlementCounterparty {
  if (!isSettlementCounterparty(value)) throw new Error(`정산 부가 항목의 거래 상대 값(${value})을 알 수 없어 반영하지 않았습니다.`);
  return value;
}

const CHANGED_SINCE_PROPOSAL = "기안 뒤 캠페인 품목이 바뀌었습니다. 다시 조회해 올려 주세요.";

const won = (value: number) => `${value.toLocaleString("ko-KR")}원`;

/**
 * 판매캠페인의 이미 있는 품목 줄에 수량·요율을 채운다 — 사람이 승인했을 때만, 승인 라우트가 연 tx(기안 EXECUTED 전이와 같은
 * 트랜잭션) 안에서.
 *
 * 가드 순서:
 *  ① 사람 승인만 — 시스템 실행자(`SYSTEM_*`)와 봇 실행자(`AGENT_WORKER`)는 DB 를 읽기 전에 거부한다.
 *  ② 잠금 — 캠페인(묶음이면 그룹 락 → 묶음 행 → 멤버 행)을 `update_record` 와 같은 순서로 잠근다.
 *  ③ 지금 값 대조 — 캠페인의 품목 수·합계 수량·실매출·수동 플래그 3종, 그리고 고칠 줄마다 수량·실매출·요율·원가가 기안 때
 *     읽은 값(`expected`)과 같아야 한다. 고치지 않는 줄이 그사이 바뀌면 합계가 달라져 여기서 걸린다.
 *  ④ 다시 계산 — 기안 초안과 **같은 함수**(`draftFromState`)로 지금 상태에서 바뀔 값을 다시 만들어 저장된 `next` 와 같을
 *     때만 진행한다(승인자가 본 값 = 실행되는 값. 판매가가 그사이 바뀌었으면 여기서 걸린다).
 *  ⑤ 반영 — 품목 **전체** 목록(고칠 줄은 바뀔 값, 나머지는 읽은 값 그대로)을 화면 「저장」과 같은 본체
 *     (`applyCampaignPatch`, `applyRecordChanges` 경유)로 같은 tx 에 쓴다. 품목 저장은 전체 교체라 목록에서 빠진 줄은 지워진다 —
 *     그래서 읽은 줄을 하나도 빼지 않는다. 캠페인 실매출·수량은 그 본체가 품목 합으로 다시 쓴다.
 *     판매대행비 수동값이 켜진 캠페인에서 `RELEASE` 면 같은 저장에서 수동을 끈다(품목 셀러 수수료율로 다시 계산). `KEEP` 이면
 *     건드리지 않는다.
 *     차감 줄(`brandDeductions`)이 있으면 정산 부가 항목도 같은 저장에 싣는다 — 부가 항목 저장도 전체 교체라 읽은 항목을 그대로
 *     앞에 두고 차감 줄을 뒤에 붙인다. 그사이 부가 항목이 바뀌었으면(수·합이 기안 때와 다르면) ③에서 멈춘다.
 *
 * 📝 기안 메모가 있으면 캠페인 이력에 메모로 남긴다(`update_record` 와 같은 방식).
 */
async function handleUpdateCampaignItems(
  args: UpdateCampaignItemsArgs,
  actor: string,
  tx: Prisma.TransactionClient,
): Promise<WriteActionResult> {
  // ①
  if (isAutomatedActor(actor) || actor === AGENT_WORKER_ACTOR) {
    throw new Error(`품목 수정 불가: 이 기안은 사람이 결재함에서 승인해야 반영됩니다(실행자 ${actor}).`);
  }

  // ②
  const snapshot = await readRecordSnapshot(tx, "CAMPAIGN", args.campaignId);
  if (!snapshot) {
    throw new Error(`캠페인(${args.campaignId})을 찾을 수 없습니다. 이미 삭제되었거나 잘못된 대상입니다.`);
  }
  if (!(await lockRecordRows(tx, "CAMPAIGN", args.campaignId, snapshot))) {
    throw new Error("캠페인이 승인 중에 바뀌었습니다. 다시 조회해 올려 주세요.");
  }
  const campaign = await readCampaignItemsState(tx, args.campaignId);
  if (!campaign) {
    throw new Error(`캠페인(${args.campaignId})을 찾을 수 없습니다.`);
  }

  // ③
  const expected = args.expectedCampaign;
  const campaignSales = campaign.actualSales == null ? null : Number(campaign.actualSales);
  const salesMatches =
    campaignSales === null || expected.actualSales === null
      ? campaignSales === expected.actualSales
      : Math.abs(campaignSales - expected.actualSales) <= SUM_TOLERANCE;
  if (
    campaign.campaignDeals.length !== expected.itemCount ||
    campaign.quantity !== expected.quantity ||
    !salesMatches ||
    campaign.isManualSellerExpense !== expected.isManualSellerExpense ||
    campaign.isManualSettlementSales !== expected.isManualSettlementSales ||
    (campaign.sellerFeeBasisOverride != null) !== expected.hasSellerFeeBasisOverride
  ) {
    throw new Error(CHANGED_SINCE_PROPOSAL);
  }
  if (
    args.brandDeductions !== undefined &&
    (campaign.settlementItems.length !== expected.settlementItemCount ||
      Math.abs(settlementItemsTotal(campaign.settlementItems) - (expected.settlementItemsTotal ?? 0)) > SUM_TOLERANCE)
  ) {
    throw new Error(`${CHANGED_SINCE_PROPOSAL}(정산 부가 항목)`);
  }
  const rowsByDeal = new Map(campaign.campaignDeals.map((row) => [row.dealId, row]));
  for (const item of args.items) {
    const row = rowsByDeal.get(item.dealId);
    if (!row || !sameItemValues(campaignDealValues(row), item.expected)) {
      throw new Error(`${CHANGED_SINCE_PROPOSAL}(「${item.dealName}」)`);
    }
  }

  // ④
  const redraft = draftFromState(campaign, {
    campaignId: args.campaignId,
    items: args.items.map(
      ({ dealId, quantity, supplyPrice, commissionPerUnit, feeRate, salePrice, sellerMarginRate }) => ({
        dealId,
        quantity,
        ...(supplyPrice !== undefined ? { supplyPrice } : {}),
        ...(commissionPerUnit !== undefined ? { commissionPerUnit } : {}),
        ...(feeRate !== undefined ? { feeRate } : {}),
        ...(salePrice !== undefined ? { salePrice } : {}),
        ...(sellerMarginRate !== undefined ? { sellerMarginRate } : {}),
      }),
    ),
    ...(args.manualSellerExpense !== undefined ? { manualSellerExpense: args.manualSellerExpense } : {}),
    ...(args.brandDeductions !== undefined ? { brandDeductions: args.brandDeductions } : {}),
  });
  if (!redraft.ok) {
    throw new Error(`품목 수정 불가: ${redraft.message}`);
  }
  const redraftByDeal = new Map(redraft.data.items.map((row) => [row.dealId, row]));
  for (const item of args.items) {
    const again = redraftByDeal.get(item.dealId);
    // With salePrice both sides equal salePrice, so the card's "now" price
    // (previousSellingPrice) must be re-checked separately. Older proposals
    // lack the field and keep the prior check.
    const previousMoved =
      item.previousSellingPrice !== undefined && again?.previousSellingPrice !== item.previousSellingPrice;
    if (!again || previousMoved || again.sellingPrice !== item.sellingPrice || !sameItemValues(again.next, item.next)) {
      throw new Error(`「${item.dealName}」의 판매가가 기안 때와 달라 바뀔 값이 다릅니다. 다시 조회해 올려 주세요.`);
    }
  }

  // ⑤ 전체 목록 — 고칠 줄은 바뀔 값과 계산에 쓴 판매가, 나머지는 읽은 칸 그대로.
  const updates = new Map(args.items.map((item) => [item.dealId, item]));
  const campaignDeals = campaign.campaignDeals.map((row) => {
    const update = updates.get(row.dealId);
    if (update) {
      return { dealId: row.dealId, ...update.next, sellingPrice: update.sellingPrice };
    }
    return {
      dealId: row.dealId,
      ...campaignDealValues(row),
      sellingPrice: row.sellingPrice == null ? null : Number(row.sellingPrice),
    };
  });
  const release = args.manualSellerExpense === "RELEASE";
  // 부가 항목은 전체 교체 — 읽은 항목을 순서 그대로 다시 싣고 차감 줄을 뒤에 붙인다.
  const settlementItems: SettlementItemWriteInput[] | undefined =
    args.brandDeductions === undefined
      ? undefined
      : [
          ...campaign.settlementItems.map((row) => ({
            invoiceMode: knownInvoiceMode(row.invoiceMode),
            counterparty: knownCounterparty(row.counterparty),
            amount: Number(row.amount),
            note: row.note,
          })),
          ...args.brandDeductions.map((deduction) => ({
            invoiceMode: BRAND_DEDUCTION_INVOICE_MODE,
            counterparty: BRAND_DEDUCTION_COUNTERPARTY,
            amount: -deduction.amount,
            note: deduction.note,
          })),
        ];
  await applyRecordChanges(
    tx,
    "CAMPAIGN",
    campaign.id,
    {
      campaignDeals,
      ...(release ? { isManualSellerExpense: false } : {}),
      ...(settlementItems !== undefined ? { settlementItems } : {}),
    },
    actor,
  );

  if (args.memo) {
    await recordActivityMemo("CAMPAIGN", campaign.id, `품목 수정 기안 메모: ${args.memo}`, actor, tx);
  }

  const nextSales = campaignDeals.reduce((sum, row) => sum + row.actualSales, 0);
  const nextQuantity = campaignDeals.reduce((sum, row) => sum + row.quantity, 0);
  const sellerExpenseNote =
    args.manualSellerExpense === "RELEASE"
      ? " · 판매대행비 수동값 해제(품목 셀러 수수료율로 다시 계산)"
      : args.manualSellerExpense === "KEEP"
        ? " · 판매대행비 수동값 유지"
        : "";
  const deductionNote =
    args.brandDeductions === undefined
      ? ""
      : ` · 정산 부가 항목 차감 ${args.brandDeductions.map((row) => `${row.note} ${won(row.amount)}`).join(", ")}`;
  return {
    refType: "CAMPAIGN",
    refId: campaign.id,
    summary:
      `캠페인 품목 수정: ${args.items.length}줄 · 합계 수량 ${expected.quantity ?? 0}→${nextQuantity}개 · ` +
      `총거래액 ${won(expected.actualSales ?? 0)}→${won(nextSales)}${sellerExpenseNote}${deductionNote}`,
  };
}

export const updateCampaignItemsAction: WriteActionDefinition<UpdateCampaignItemsArgs> = {
  argsSchema: updateCampaignItemsArgsSchema,
  handler: handleUpdateCampaignItems,
  // 화면 저장(캠페인 PATCH 라우트)의 `revalidateCampaignCaches()` 와 같은 캠페인 태그. 품목은 일정 칸이 아니라 캘린더는
  // 다시 맞추지 않는다(`add_campaign_items` 와 같은 판정).
  effects: () => ({
    revalidate: [...CAMPAIGN_INVALIDATION_TAGS],
    calendarCampaignId: null,
  }),
};
