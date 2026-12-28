import { toKstYmd } from "@/lib/date-utils";
import { numberFromDecimal } from "@/lib/campaign-row";
import {
  addDays,
  buildCashFlowPlan,
  buildMoneyTargets,
  campaignTitle,
  firstShownDay,
  matchMoves,
  orderByBalance,
  paidByKey,
  sumNaverIncome,
  type CashFlowAccount,
  type CashFlowCampaign,
  type CashFlowPlan,
  type CashFlowRow,
  type NaverIncome,
} from "@/lib/cash-flow-plan";
import { suggestCategory, type CategoryHint, type LedgerCategory } from "@/lib/ledger-book";
import { FIRST_LEDGER_MONTH } from "@/lib/ledger-year";
import { SETTLEMENT_CAMPAIGN_SELECT, toMobileSettlementCampaign } from "@/lib/mobile-settlement-data";
import { getPrisma } from "@/lib/prisma";
import { foldByGroup, PRE_SETTLEMENT_SALE_STATUSES, SETTLEMENT_STAGE_STATUSES } from "@/lib/settlement-stage";
import { cashBalanceRepository } from "@/repositories/cashBalanceRepository";
import { hasBalance, ledgerRepository, type LedgerMove } from "@/repositories/ledgerRepository";

/** 거래에 이을 수 있는 캠페인 대금. `value` 는 「캠페인|칸」. */
export type CampaignOption = {
  value: string;
  campaignId: string;
  slot: string | null;
  direction: "in" | "out";
  title: string;
  /** 표 한 칸에 드는 이름(「딜 N차」) */
  shortTitle: string;
  kindLabel: string;
  amount: number | null;
  /** 이미 이어 둔 거래로 오간 돈 */
  paid: number;
  done: boolean;
  /** 완료 표시가 사는 칸. 정산 칸이 없는 판매 입금은 null */
  flagField: CashFlowRow["flagField"];
};

export type LedgerItem = Pick<LedgerMove, "id" | "date" | "amount" | "counterparty" | "category" | "evidence" | "confirmed" | "method" | "spentBy"> & {
  /** 오퍼레이터에게는 null. 시트에서 옮긴 옛 거래도 null */
  balance: number | null;
  /** 이어 둔 캠페인. 이름은 캠페인이 바뀌면 함께 바뀐다 */
  linked: string | null;
  linkedTitle: string | null;
  linkedShortTitle: string | null;
  /** 이름·금액이 같아 짐작한 캠페인 — 오너가 눌러야 이어진다 */
  guess: string | null;
  hint: CategoryHint | null;
};

export type LedgerMonth = {
  /** `2026-12` */
  month: string;
  items: LedgerItem[];
  options: CampaignOption[];
};

export type CashFlowPageData = {
  today: string;
  /** 오퍼레이터가 보는 자료다 — 잔액 자리는 비어 있고 고칠 수 없다(`toOperatorView`) */
  isOperator: boolean;
  /** 잔액을 마지막으로 확인한 때와 출처 */
  balanceFrom: { asOf: string; source: "typed" | "bank" } | null;
  plan: CashFlowPlan;
  ledger: LedgerMonth;
};

/** 주소의 달을 읽는다. 없거나 범위를 벗어나면 이번 달이다. */
export function parseLedgerMonth(value: string | null | undefined, today: string): string {
  const thisMonth = today.slice(0, 7);
  return value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value >= FIRST_LEDGER_MONTH && value <= thisMonth ? value : thisMonth;
}

const kstDay = (ymd: string) => new Date(`${ymd}T00:00:00+09:00`);

async function loadNaverIncome(today: string): Promise<NaverIncome[]> {
  const prisma = getPrisma();
  const kind = { productOrderId: true, productOrderType: true, settleType: true } as const;
  const pending = await prisma.naverSettlementCase.findMany({
    where: { settled: false, settleExpectDate: { gte: kstDay(today) } },
    select: { ...kind, settleExpectDate: true, settleExpectAmount: true },
  });
  if (pending.length === 0) return [];
  const settled = await prisma.naverSettlementCase.findMany({
    where: { settled: true, productOrderId: { in: [...new Set(pending.map((row) => row.productOrderId))] } },
    select: kind,
  });
  return sumNaverIncome(pending, settled);
}

const COMPLETED_AT = { depositReceivedAt: true, payoutCompletedAt: true, supplierPayoutCompletedAt: true } as const;
const OPEN_STATUSES: readonly string[] = [...PRE_SETTLEMENT_SALE_STATUSES, ...SETTLEMENT_STAGE_STATUSES];
/** 대금은 판매가 끝나고 몇 달 뒤에 오간다 — 거래를 이을 후보를 이만큼 거슬러 찾는다. */
const LINK_LOOKBACK_DAYS = 180;

function account(holder: string, text: string | null): CashFlowAccount | null {
  return text?.trim() ? { holder, text: text.trim() } : null;
}

async function loadCampaigns(endedSince: string, linkedIds: string[]): Promise<CashFlowCampaign[]> {
  const ids = { in: linkedIds };
  const rows = await getPrisma().salesCampaign.findMany({
    where: {
      OR: [
        { status: { in: [...OPEN_STATUSES] } },
        { endDate: { gte: kstDay(endedSince) }, status: "COMPLETED" },
        { id: ids },
        // 묶음은 한 멤버만 읽으면 합계가 모자란다.
        // 접힌 캠페인까지 읽으면 모르는 금액이 섞여 묶음 합계를 잃는다.
        { group: { members: { some: { id: ids } } }, status: { notIn: ["PROPOSAL", "DROPPED"] } },
      ],
    },
    select: {
      ...SETTLEMENT_CAMPAIGN_SELECT,
      ...COMPLETED_AT,
      isManualSellerExpense: true,
      isManualSettlementSales: true,
      deal: { select: { dealName: true, partner: { select: { name: true, bankAccount: true } } } },
      seller: { select: { name: true, alias: true, realName: true, accountNumber: true } },
      group: { select: { ...SETTLEMENT_CAMPAIGN_SELECT.group.select, ...COMPLETED_AT } },
    },
    // 묶음의 대표는 첫 멤버다 — 저장할 때마다 바뀌지 않는 순서여야 한다.
    orderBy: [{ startDate: "asc" }, { id: "asc" }],
  });
  return rows.map((row) => {
    const { partner } = row.deal;
    const { name, alias, realName, accountNumber } = row.seller;
    const settled = row.group ?? row;
    const partnerName = partner?.name ?? row.deal.dealName;
    return {
      ...toMobileSettlementCampaign(row),
      isManualSellerExpense: row.isManualSellerExpense,
      isManualSettlementSales: row.isManualSettlementSales,
      depositReceivedAt: settled.depositReceivedAt?.toISOString() ?? null,
      payoutCompletedAt: settled.payoutCompletedAt?.toISOString() ?? null,
      supplierPayoutCompletedAt: settled.supplierPayoutCompletedAt?.toISOString() ?? null,
      closed: !OPEN_STATUSES.includes(row.status),
      partnerName,
      sellerNames: [name, alias, realName].filter((item): item is string => Boolean(item?.trim())),
      sellerAccount: account(realName?.trim() || name, accountNumber),
      partnerAccount: account(partnerName, partner?.bankAccount ?? null),
    };
  });
}

function shortTitle(members: readonly CashFlowCampaign[]): string {
  const [{ dealName, roundNumber }] = members;
  return members.length > 1 ? campaignTitle(members) : `${dealName}${roundNumber ? ` ${roundNumber}차` : ""}`;
}

const optionValue = (campaignId: string, slot: string | null) => `${campaignId}|${slot ?? ""}`;
const SLOT_CATEGORY: Record<string, LedgerCategory> = { payout: "SELLER_FEE", supplierPayout: "GOODS", deposit: "COMMISSION" };

function buildLedgerMonth(
  month: string,
  moves: LedgerMove[],
  campaigns: CashFlowCampaign[],
  learned: Awaited<ReturnType<typeof ledgerRepository.learnedCategories>>,
  today: string,
  /** 달과 상관없이 대금 칸에 이어 둔 거래 전부 */
  linkedMoves: readonly LedgerMove[],
): LedgerMonth {
  const { targets } = buildMoneyTargets(campaigns, today);
  const { guessed } = matchMoves(moves, targets);
  const units = foldByGroup(campaigns);
  const unitOf = (campaignId: string) => units.find((members) => members.some((member) => member.id === campaignId));
  const paidOf = paidByKey(linkedMoves, targets);
  const options: CampaignOption[] = targets.map(({ row, slotKey }) => ({
    value: optionValue(row.campaignId!, slotKey),
    campaignId: row.campaignId!,
    slot: slotKey,
    direction: row.direction,
    title: row.title,
    shortTitle: shortTitle(unitOf(row.campaignId!)!),
    kindLabel: row.kindLabel,
    amount: row.amount,
    paid: paidOf.get(row.key) ?? 0,
    done: row.done,
    flagField: row.flagField,
  }));
  // 우리 몰 판매 대금은 정산 칸이 없다 — 어느 캠페인의 매출인지만 적어 둔다.
  for (const members of units) {
    if (!members.some((member) => member.salesChannel?.startsWith("OWN_MALL"))) continue;
    options.push({
      value: optionValue(members[0].id, null), campaignId: members[0].id, slot: null, direction: "in",
      title: campaignTitle(members), shortTitle: shortTitle(members), kindLabel: "판매 입금", amount: null, paid: 0, done: true, flagField: null,
    });
  }
  const items = moves
    .map((move): LedgerItem => {
      const unit = move.campaignId ? unitOf(move.campaignId) : undefined;
      const target = guessed.get(move);
      const slot = move.moneySlot ?? target?.slotKey;
      return {
        id: move.id, date: move.date, amount: move.amount, balance: move.balance, counterparty: move.counterparty,
        category: move.category, evidence: move.evidence, confirmed: move.confirmed, method: move.method, spentBy: move.spentBy,
        linked: unit ? optionValue(unit[0].id, move.moneySlot) : null,
        linkedTitle: unit ? campaignTitle(unit) : null,
        linkedShortTitle: unit ? shortTitle(unit) : null,
        guess: target ? optionValue(target.row.campaignId!, target.slotKey) : null,
        hint: move.category
          ? null
          : (suggestCategory(move, learned) ?? (slot ? { category: SLOT_CATEGORY[slot], evidence: null } : null)),
      };
    })
    .reverse();
  return { month, items, options: options.reverse() };
}

/**
 * 오퍼레이터에게 보낼 자료. 화면에서 가리는 것만으로는 응답에 값이 남으므로 서버에서 지운다.
 * 지우는 것: 잔액과 그것을 되짚을 수 있는 값, 계좌번호, 고치고 처리하는 데 쓰는 값(오퍼레이터는 보기만 한다).
 */
export function toOperatorView(data: CashFlowPageData): CashFlowPageData {
  const { plan, ledger, today } = data;
  return {
    today,
    isOperator: true,
    balanceFrom: null,
    plan: {
      ...plan,
      balance: null,
      balances: {},
      lowest: null,
      range: { from: today, to: today },
      rows: plan.rows.map((row) => ({
        ...row, campaignId: null, accounts: [], dateField: null, amountField: null, baseline: {}, flagField: null,
        undoable: false,
      })),
    },
    ledger: {
      month: ledger.month,
      items: ledger.items.map((item) => ({ ...item, balance: null, guess: null, hint: null })),
      options: [],
    },
  };
}

/** 보내고도 완료 표시를 잊은 대금을 통장에서 찾아볼 기간. 이보다 오래 밀린 줄은 통장 기록 없이 보인다. */
const UNMARKED_LOOKBACK_DAYS = 120;

export async function getCashFlowPageData(now: Date, monthParam?: string | null): Promise<CashFlowPageData> {
  const today = toKstYmd(now);
  const month = parseLedgerMonth(monthParam, today);
  const firstDay = firstShownDay(today);
  const from = kstDay(firstDay);
  const monthStart = `${month}-01`;
  const monthEnd = `${addDays(monthStart, 31).slice(0, 7)}-01`;
  const [rangeMoves, olderMoves, before, monthRows, learned, naverIncome, typedRow] = await Promise.all([
    ledgerRepository.listRange(from, now),
    ledgerRepository.listRange(kstDay(addDays(firstDay, -UNMARKED_LOOKBACK_DAYS)), from),
    ledgerRepository.balanceBefore(from),
    ledgerRepository.listRange(kstDay(monthStart), kstDay(monthEnd)),
    ledgerRepository.learnedCategories(),
    loadNaverIncome(today),
    cashBalanceRepository.findLatest(),
  ]);
  // 잔액을 모르는 옛 거래는 일정과 잔액 계산에 쓰지 않는다. 달 목록에서는 통장 거래보다 늘 앞선다.
  const moves = orderByBalance(rangeMoves.filter(hasBalance));
  const monthMoves = [...monthRows.filter((move) => !hasBalance(move)), ...orderByBalance(monthRows.filter(hasBalance))];
  const linkedIds = (rows: readonly LedgerMove[]) => [...new Set(rows.flatMap((move) => move.campaignId ?? []))];
  const campaigns = await loadCampaigns(addDays(monthStart, -LINK_LOOKBACK_DAYS), linkedIds([...moves, ...monthMoves]));
  // 일정은 보고 있는 달과 상관없이 같아야 한다 — 옛 달을 볼 때 함께 읽은 캠페인은 거래내역에만 쓴다.
  const thisMonth = `${today.slice(0, 7)}-01`;
  const planCampaigns = monthStart === thisMonth
    ? campaigns
    : await loadCampaigns(
        addDays(thisMonth, -LINK_LOOKBACK_DAYS),
        linkedIds([...moves, ...(await ledgerRepository.listRange(kstDay(thisMonth), now))]),
      );
  const olderLinked = await ledgerRepository.listLinkedBefore(from, [...new Set([...campaigns, ...planCampaigns].map((campaign) => campaign.id))]);

  const amount = typedRow ? numberFromDecimal(typedRow.amount) : null;
  const typed = typedRow && amount != null ? { amount, asOf: typedRow.asOf.toISOString() } : null;
  const last = moves.at(-1);
  const balanceFrom: CashFlowPageData["balanceFrom"] =
    last && (!typed || last.at > typed.asOf)
      ? { asOf: last.at, source: "bank" }
      : typed && { asOf: typed.asOf, source: "typed" };
  return {
    today,
    isOperator: false,
    balanceFrom,
    plan: buildCashFlowPlan({ campaigns: planCampaigns, naverIncome, typed, bank: { moves, before, olderLinked, olderUnlinked: olderMoves.filter((move) => hasBalance(move) && !move.campaignId) }, today }),
    ledger: buildLedgerMonth(month, monthMoves, campaigns, learned, today, [...moves, ...olderLinked]),
  };
}
