import type { Prisma, PrismaClient } from "@prisma/client";
import { getPrisma } from "@/lib/prisma";
import { resolveSellerFeeBasisEligibility } from "@/lib/campaign-financials";
import { planCampaignItemUpdate, sameItemValues, type CampaignItemValues } from "@/lib/campaign-items-update-plan";
import { campaignItemNameKey, type CampaignItemUpdateStoredRow } from "@/lib/agent-worker/contracts";
import type { SettlementCounterparty, SettlementInvoiceMode } from "@/lib/settlement-items";
import {
  agentInternalFailure,
  campaignItemsUpdateDraftDataSchema,
  type AgentInternalFailure,
  type CampaignItemsUpdateDraftData,
  type CampaignItemsUpdateDraftRequest,
} from "./api-contract";

/**
 * 판매캠페인 품목 수정 기안(`update_campaign_items`)의 **초안** — 봇 내부 창구용(2026-12-06). **읽기만 한다.**
 *
 * 봇 작업 실행기는 품목 표의 수량·요율·원가 칸을 읽을 권한이 없어(`20261027120000_grant_agent_worker_campaign_item_reads`)
 * 앱이 대신 읽어 저장 args 를 만든다: 줄마다 품목 이름·판매가·지금 값(`expected`)·바뀔 값(`next`), 캠페인의 지금 값과
 * 반영 뒤 합계. 값 계산은 `campaign-items-update-plan.ts` 가 정본이다.
 *
 * 승인 실행기(`write-actions/update-campaign-items.ts`)가 **같은 함수**를 승인 트랜잭션 안에서 다시 불러 결과가 저장 args 와
 * 같은지 본다 — 그래서 DB 클라이언트를 인자로 받는다(초안 = 전역 클라이언트, 승인 = tx).
 *
 * 거절(초안을 만들지 않음):
 *  - 기안의 품목(dealId)이 이 캠페인 품목 줄에 없음, 또는 품목 이름(dealName)이 품목 줄 하나와 맞지 않음(0개·2개 이상 —
 *    짐작하지 않고 후보 이름을 돌려준다) — 줄 추가는 `add_campaign_items` 다.
 *  - 서로 다른 두 줄이 같은 품목 줄을 가리킴.
 *  - 판매대행비 수동값이 켜졌는데 유지·해제 결정이 없음, 또는 꺼졌는데 결정이 있음.
 *  - 값 계산 불가(판매가 없음·공급가 > 판매가·단위당 수수료 ≥ 판매가·셀러 수수료율 음수).
 *  - 수동 정산 기준액이 있는데 반영 뒤 셀러 수수료율이 품목마다 갈림(화면 저장도 거절하는 상태).
 *  - 바뀌는 값이 하나도 없음(차감 줄도 없음).
 *  - 차감 줄(`brandDeductions`)이 있는데 브랜드몰 캠페인이 아님, 또는 같은 비고·금액의 차감 부가 항목이 이미 있음(다시 올린
 *    같은 정산서를 두 번 빼지 않는다).
 */

type Db = PrismaClient | Prisma.TransactionClient;

const toNumber = (value: Prisma.Decimal | number | null | undefined): number | null =>
  value == null ? null : Number(value);

/** 품목 줄 하나의 저장값(raw 칸) — 화면 표시의 채움(딜 기본값)은 하지 않는다. 품목 저장이 이 값을 그대로 다시 쓴다. */
export function campaignDealValues(row: {
  quantity: number;
  actualSales: Prisma.Decimal | number;
  feeRate: Prisma.Decimal | number | null;
  sellerMarginRate: Prisma.Decimal | number | null;
  costPrice: Prisma.Decimal | number | null;
}): CampaignItemValues {
  return {
    quantity: row.quantity,
    actualSales: Number(row.actualSales),
    feeRate: toNumber(row.feeRate),
    sellerMarginRate: toNumber(row.sellerMarginRate),
    costPrice: toNumber(row.costPrice),
  };
}

/** 초안·승인이 함께 읽는 캠페인과 품목 줄 — 품목 저장이 덮어쓰는 칸 전부. */
export function readCampaignItemsState(db: Db, campaignId: string) {
  return db.salesCampaign.findUnique({
    where: { id: campaignId },
    select: {
      id: true,
      quantity: true,
      actualSales: true,
      sellerMarginRate: true,
      isManualSellerExpense: true,
      isManualSettlementSales: true,
      sellerFeeBasisOverride: true,
      salesChannel: true,
      settlementItems: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        select: { invoiceMode: true, counterparty: true, amount: true, note: true },
      },
      campaignDeals: {
        select: {
          dealId: true,
          quantity: true,
          actualSales: true,
          feeRate: true,
          sellerMarginRate: true,
          costPrice: true,
          sellingPrice: true,
          deal: { select: { dealName: true, sellingPrice: true } },
        },
      },
    },
  });
}

export type CampaignItemsState = NonNullable<Awaited<ReturnType<typeof readCampaignItemsState>>>;

/** 이미 읽은 상태로 초안을 만든다(DB 를 다시 읽지 않는다) — 승인 실행기가 잠금 뒤 읽은 상태로 부른다. */
export function draftFromState(
  campaign: CampaignItemsState,
  request: CampaignItemsUpdateDraftRequest,
): { ok: true; data: CampaignItemsUpdateDraftData } | AgentInternalFailure {
  const isManualSellerExpense = campaign.isManualSellerExpense;
  if (isManualSellerExpense && request.manualSellerExpense === undefined) {
    return agentInternalFailure(
      "SELLER_EXPENSE_DECISION_REQUIRED",
      "이 캠페인은 판매대행비를 수동으로 넣어 두어 품목 셀러 수수료율이 반영되지 않습니다. 수동값을 유지(KEEP)할지 해제하고 품목 요율로 다시 계산(RELEASE)할지 오너에게 물어 manualSellerExpense 로 보내세요.",
    );
  }
  if (!isManualSellerExpense && request.manualSellerExpense !== undefined) {
    return agentInternalFailure(
      "SELLER_EXPENSE_DECISION_REQUIRED",
      "이 캠페인은 판매대행비 수동값이 꺼져 있습니다. manualSellerExpense 를 빼고 다시 보내세요.",
    );
  }

  const resolved = resolveItemRows(campaign.campaignDeals, request.items);
  if (!resolved.ok) return resolved;

  const deductions = request.brandDeductions;
  if (deductions !== undefined) {
    const refused = refuseBrandDeductions(campaign, deductions);
    if (refused) return refused;
  }

  const nextByDeal = new Map<string, CampaignItemValues>();
  const items: CampaignItemUpdateStoredRow[] = [];
  let changed = false;
  for (const [index, requestItem] of request.items.entries()) {
    const row = resolved.rows[index];
    // 저장 줄은 항상 dealId 로 — 봇이 보낸 이름은 버리고 품목 줄의 이름(dealName)을 싣는다.
    const item = {
      dealId: row.dealId,
      quantity: requestItem.quantity,
      ...(requestItem.supplyPrice !== undefined ? { supplyPrice: requestItem.supplyPrice } : {}),
      ...(requestItem.commissionPerUnit !== undefined ? { commissionPerUnit: requestItem.commissionPerUnit } : {}),
      ...(requestItem.feeRate !== undefined ? { feeRate: requestItem.feeRate } : {}),
      ...(requestItem.salePrice !== undefined ? { salePrice: requestItem.salePrice } : {}),
      ...(requestItem.sellerMarginRate !== undefined ? { sellerMarginRate: requestItem.sellerMarginRate } : {}),
    };
    const previousSellingPrice = toNumber(row.sellingPrice) ?? toNumber(row.deal.sellingPrice);
    const sellingPrice = requestItem.salePrice ?? previousSellingPrice;
    const plan = planCampaignItemUpdate(sellingPrice, item);
    if (!plan.ok) {
      return agentInternalFailure("OUT_OF_RANGE", `「${row.deal.dealName}」: ${plan.reason}`);
    }
    const expected = campaignDealValues(row);
    // 정산서 판매가로 판매가만 바뀌는 줄도 바뀐 줄이다(실매출·요율이 같게 나와도 저장 판매가는 달라진다).
    const priceChanges = requestItem.salePrice !== undefined && toNumber(row.sellingPrice) !== sellingPrice;
    if (!sameItemValues(expected, plan.next) || priceChanges) changed = true;
    nextByDeal.set(item.dealId, plan.next);
    items.push({
      ...item,
      dealName: row.deal.dealName,
      sellingPrice: sellingPrice!,
      previousSellingPrice,
      expected,
      next: plan.next,
    });
  }
  if (!changed && deductions === undefined) {
    return agentInternalFailure("NO_CHANGE", "품목 줄의 지금 값이 기안 값과 모두 같습니다. 바꿀 것이 없습니다.");
  }

  const allNext = campaign.campaignDeals.map((row) => nextByDeal.get(row.dealId) ?? campaignDealValues(row));
  if (campaign.sellerFeeBasisOverride != null) {
    const eligibility = resolveSellerFeeBasisEligibility({
      deals: allNext,
      campaignSellerMarginRate: campaign.sellerMarginRate,
    });
    if (!eligibility.eligible) {
      return agentInternalFailure(
        "OUT_OF_RANGE",
        "이 캠페인은 정산 기준액을 직접 넣어 두었는데, 반영하면 품목마다 셀러 수수료율이 달라져 화면 저장도 거절됩니다. 캠페인 화면에서 기준액을 먼저 정리해야 합니다.",
      );
    }
  }

  const data = campaignItemsUpdateDraftDataSchema.safeParse({
    campaignId: campaign.id,
    items,
    expectedCampaign: {
      itemCount: campaign.campaignDeals.length,
      quantity: campaign.quantity,
      actualSales: toNumber(campaign.actualSales),
      isManualSellerExpense,
      isManualSettlementSales: campaign.isManualSettlementSales,
      hasSellerFeeBasisOverride: campaign.sellerFeeBasisOverride != null,
      ...(deductions !== undefined
        ? {
            settlementItemCount: campaign.settlementItems.length,
            settlementItemsTotal: settlementItemsTotal(campaign.settlementItems),
          }
        : {}),
    },
    nextCampaign: {
      quantity: allNext.reduce((sum, row) => sum + row.quantity, 0),
      actualSales: allNext.reduce((sum, row) => sum + row.actualSales, 0),
    },
    ...(request.manualSellerExpense !== undefined ? { manualSellerExpense: request.manualSellerExpense } : {}),
    ...(deductions !== undefined ? { brandDeductions: deductions } : {}),
  });
  if (!data.success) {
    return agentInternalFailure("OUT_OF_RANGE", "초안 값이 저장 모양을 벗어났습니다(판매가·품목 이름 길이 확인).");
  }
  return { ok: true, data: data.data };
}

type CampaignDealRow = CampaignItemsState["campaignDeals"][number];
type SettlementItemRow = CampaignItemsState["settlementItems"][number];

/** 정산 부가 항목 금액 합(부호 그대로) — 승인 때 그사이 부가 항목이 바뀌었는지 보는 기준. */
export function settlementItemsTotal(rows: ReadonlyArray<Pick<SettlementItemRow, "amount">>): number {
  return rows.reduce((sum, row) => sum + Number(row.amount), 0);
}

/** 차감 줄을 저장하는 부가 항목 모양 — 매출계산서 발행 · 브랜드 · 음수 금액(브랜드 정산 합계에서 빠진다). */
export const BRAND_DEDUCTION_INVOICE_MODE: SettlementInvoiceMode = "SALES_ISSUE";
export const BRAND_DEDUCTION_COUNTERPARTY: SettlementCounterparty = "BRAND";

/**
 * 차감 줄을 받을 수 없는 캠페인이면 거절 사유. 브랜드몰만 받는다 — 우리몰·셀러몰은 우리가 브랜드에 물품대금을 내는 쪽이라
 * 정산서의 「차감」이 어느 계산서에서 빠지는지 방향이 다르고, 그 판단을 봇에게 맡기지 않는다. 같은 비고·금액의 차감 항목이 이미
 * 있으면 같은 정산서를 다시 올린 것으로 보고 거절한다.
 */
function refuseBrandDeductions(
  campaign: CampaignItemsState,
  deductions: ReadonlyArray<{ note: string; amount: number }>,
): AgentInternalFailure | null {
  if (campaign.salesChannel !== "BRAND_MALL") {
    return agentInternalFailure(
      "OUT_OF_RANGE",
      "정산서 차감 줄(brandDeductions)은 브랜드몰 캠페인에만 넣을 수 있습니다. 이 캠페인은 재무 카드의 정산 부가 항목에서 직접 넣어야 합니다.",
    );
  }
  for (const deduction of deductions) {
    const duplicate = campaign.settlementItems.some(
      (row) =>
        row.invoiceMode === BRAND_DEDUCTION_INVOICE_MODE &&
        row.counterparty === BRAND_DEDUCTION_COUNTERPARTY &&
        Number(row.amount) === -deduction.amount &&
        (row.note ?? "").trim() === deduction.note,
    );
    if (duplicate) {
      return agentInternalFailure(
        "OUT_OF_RANGE",
        `「${deduction.note}」 차감 ${deduction.amount.toLocaleString("ko-KR")}원이 정산 부가 항목에 이미 있습니다. 같은 차감을 두 번 넣지 않도록 brandDeductions 에서 빼고 다시 올리세요.`,
      );
    }
  }
  return null;
}

/** 실패 문구에 싣는 후보 이름 수·이름 길이 상한 — 문구 전체는 `MAX_AGENT_INTERNAL_MESSAGE_CHARS` 로 잘린다. */
const MAX_CANDIDATE_NAMES = 8;
const MAX_CANDIDATE_NAME_CHARS = 24;

/**
 * 기안 줄마다 품목 줄 하나를 고른다. `dealId` 면 그 id, `dealName` 이면 비교 키(`campaignItemNameKey`)로 품목 줄 이름 전체가
 * 같거나, 「판매 조건 이름 - 옵션 이름」으로 저장된 이름의 옵션 부분이 같은 줄. 정확히 하나일 때만 고른다 — 0개·2개 이상이면
 * 짐작하지 않고 이 캠페인 품목 이름(후보)을 돌려준다. 두 기안 줄이 같은 품목 줄을 가리켜도 거절한다.
 */
function resolveItemRows(
  rows: ReadonlyArray<CampaignDealRow>,
  items: CampaignItemsUpdateDraftRequest["items"],
): { ok: true; rows: CampaignDealRow[] } | AgentInternalFailure {
  const picked: CampaignDealRow[] = [];
  const problems: string[] = [];
  for (const item of items) {
    let matches: CampaignDealRow[];
    if (item.dealId !== undefined) {
      matches = rows.filter((row) => row.dealId === item.dealId);
    } else {
      const key = campaignItemNameKey(item.dealName ?? "");
      matches = rows.filter((row) => {
        const rowKey = campaignItemNameKey(row.deal.dealName);
        return rowKey === key || rowKey.endsWith(` - ${key}`);
      });
    }
    if (matches.length === 1) {
      picked.push(matches[0]);
      continue;
    }
    const label = item.dealName ?? item.dealId ?? "";
    problems.push(`「${label}」${matches.length === 0 ? " 없음" : ` ${matches.length}줄에 걸림`}`);
  }
  if (problems.length > 0) {
    const candidates = rows
      .slice(0, MAX_CANDIDATE_NAMES)
      .map((row) => `「${Array.from(row.deal.dealName).slice(0, MAX_CANDIDATE_NAME_CHARS).join("")}」`)
      .join(" ");
    const more = rows.length > MAX_CANDIDATE_NAMES ? ` 외 ${rows.length - MAX_CANDIDATE_NAMES}줄` : "";
    return agentInternalFailure(
      "ITEM_NOT_IN_CAMPAIGN",
      // 안내를 후보보다 앞에 둔다 — 문구는 300자에서 잘리므로 잘리는 쪽이 후보 목록 끝이 되게.
      `품목 줄을 하나로 못 골랐습니다: ${problems.slice(0, 3).join(", ")}. 아래 품목 이름 그대로 다시 올리고, ` +
        `없는 품목은 add_campaign_items 로 먼저 추가하세요. 이 캠페인 품목: ${candidates}${more}`,
    );
  }
  const seen = new Set<string>();
  for (const [index, row] of picked.entries()) {
    if (seen.has(row.dealId)) {
      return agentInternalFailure(
        "INVALID_INPUT",
        `${index + 1}번째 줄이 앞 줄과 같은 품목 「${row.deal.dealName}」을 가리킵니다. 한 품목은 한 줄로 보내세요.`,
      );
    }
    seen.add(row.dealId);
  }
  return { ok: true, rows: picked };
}

export async function buildCampaignItemsUpdateDraft(
  request: CampaignItemsUpdateDraftRequest,
  db: Db = getPrisma(),
): Promise<{ ok: true; data: CampaignItemsUpdateDraftData } | AgentInternalFailure> {
  const campaign = await readCampaignItemsState(db, request.campaignId);
  if (!campaign) {
    return agentInternalFailure("CAMPAIGN_NOT_FOUND", "판매캠페인을 찾을 수 없습니다.");
  }
  return draftFromState(campaign, request);
}
