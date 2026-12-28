/**
 * 자금 일정 판정 SSOT — 「언제까지 얼마가 나가고, 지금 잔액으로 버티는가」. 순수 로직(Prisma 무의존).
 *
 * 칸 구성·예정일·완료·금액은 전부 기존 SSOT(`foldGroupMoney`·`sumMoneySlotAmounts`)가 정한다.
 * 이 파일이 새로 정하는 것: ①확정/예상 ②날짜별 잔액 ③무엇을 채워야 하는가 ④통장 거래가 어느 대금 칸의 돈인가.
 *
 * ⛔ 모르는 금액·날짜를 추정해 잔액에 넣지 말 것 — 빠진 것은 건수로 세어 화면이 밝힌다.
 * ⛔ 통장 거래와 이름·금액이 같다는 이유로 완료 표시를 바꾸지 말 것 — 완료는 오너가 누른 것뿐이다.
 */
import { foldGroupMoney, sumMoneySlotAmounts } from "@/lib/calendar-entities";
import type { MobileSettlementCampaign } from "@/lib/mobile-settlement-data";
import { toKstYmd } from "@/lib/date-utils";
import { WITHHOLDING_RATE } from "@/lib/seller-tax-utils";
import { foldByGroup, foldedUnitLabel } from "@/lib/settlement-stage";
import type { CampaignMoneySlot } from "@/lib/tax-filing-board";

/** 보낼 계좌. `text` 는 거래처·셀러 정보에 적힌 글 그대로다(은행·번호가 한 칸에 있다). */
export type CashFlowAccount = { holder: string; text: string };

export type CashFlowCampaign = MobileSettlementCampaign & {
  isManualSellerExpense: boolean;
  isManualSettlementSales: boolean;
  /** 실제로 처리한 시각(ISO) */
  depositReceivedAt: string | null;
  payoutCompletedAt: string | null;
  supplierPayoutCompletedAt: string | null;
  /** 정산 단계가 지난 캠페인 — 이미 오간 돈만 보여 주고 남은 칸을 묻지 않는다 */
  closed: boolean;
  partnerName: string;
  /** 통장에 찍힐 수 있는 셀러 이름들(별칭·본명·예금주) */
  sellerNames: string[];
  sellerAccount: CashFlowAccount | null;
  partnerAccount: CashFlowAccount | null;
};

/** 예정된 네이버 정산 입금 — 하루 합계. */
export type NaverIncome = { date: string; amount: number };

/** 오간 돈 한 줄. 시트에서 옮긴 옛 거래는 잔액을 몰라 이것뿐이다. */
export type MoneyMove = {
  id: string;
  at: string;
  amount: number;
  counterparty: string;
  campaignId: string | null;
  moneySlot: string | null;
};

/** 통장 거래 한 줄. 오래된 것부터 온다. */
export type BankMove = MoneyMove & { balance: number };

export type CashFlowAmountField = "sellerExpense" | "settlementGoodsCost" | "settlementSales";

export type CashFlowRow = {
  key: string;
  /** 저장·상세 열기의 대상. 묶음이면 대표 멤버(날짜는 그룹 전체에 저장된다). 캠페인 돈이 아니면 null. */
  campaignId: string | null;
  /** 캠페인 이름 */
  title: string;
  counterparty: string;
  accounts: CashFlowAccount[];
  /** 「셀러 지급」·「입금」 */
  kindLabel: string;
  direction: "in" | "out";
  /** 화면에 적는 날 — 처리한 줄은 실제 날짜, 아니면 예정일 */
  date: string | null;
  /** 잔액이 움직이는 날. 지난 지급은 오늘, 날짜를 모르거나 지난 입금은 null */
  placed: string | null;
  dateField: CampaignMoneySlot["expectedField"] | null;
  /** null = 아직 모름 */
  amount: number | null;
  /** 오너가 적은 금액인가(아니면 자동 계산값) */
  confirmed: boolean;
  /** 화면에서 바로 적을 수 있는 칸. null 이면 정산 관리에서 적는다(묶음 합계는 멤버별로 나눠야 한다). */
  amountField: CashFlowAmountField | null;
  /** 매출이 비어 있어 금액을 저장할 수 없다 — 저장 경로가 매출 없이는 판매대행비·영업수익을 버린다. */
  needsSales: boolean;
  /** 저장 직전 대조용 — 화면이 본 이전 값(`campaign-financial-guard`) */
  baseline: Partial<Record<CashFlowAmountField | "isManualSellerExpense" | "isManualSettlementSales", number | boolean | null>>;
  /** 예정일이 지났는데 아직 처리하지 않았다 */
  overdue: boolean;
  done: boolean;
  /** 완료 표시가 사는 칸. 캠페인 돈이 아니면 null */
  flagField: CampaignMoneySlot["flagField"] | null;
  /** 오늘 누른 처리라 바로 되돌릴 수 있다 */
  undoable: boolean;
  /** 아직 처리하지 않았는데 통장에 같은 이름·금액의 거래가 있는 날 */
  seenInBank: string | null;
  /** 그 통장 거래의 돈을 세는 줄의 `key`. 그 줄이 함께 보이면 이 줄은 합계에 넣지 않는다 */
  bankLine: string | null;
  /** 나눠 오간 돈 — 이어 둔 거래가 전체 금액에 못 미치면 `amount` 는 남은 돈이고, 여기에 전체와 이미 오간 돈을 적는다 */
  partial: { total: number; paid: number; lastDate: string } | null;
  /** 캠페인과 상관없는 출금을 한 주씩 묶은 줄 */
  others: boolean;
};

/** 대금 칸 하나 — 지급일정의 한 줄이자, 통장 거래를 이을 수 있는 대상. */
export type MoneyTarget = {
  row: CashFlowRow;
  slotKey: CampaignMoneySlot["key"];
  memberIds: string[];
  names: string[];
  completedAt: string | null;
};

export type CashFlowPlan = {
  rows: CashFlowRow[];
  /** 캠페인과 상관없는 출금(지난주부터) */
  others: { date: string; amount: number }[];
  /** 지금 잔액 — 마지막으로 아는 잔액에 그 뒤 처리한 돈을 더하고 뺀 값 */
  balance: number | null;
  /** 날짜별 하루 끝 잔액. 모르는 날은 null */
  balances: Record<string, number | null>;
  /** 그래프에 그릴 첫날과 마지막 날 */
  range: { from: string; to: string };
  lowest: { date: string; balance: number } | null;
  /** 오늘부터 7일 안에 보낼 돈과, 그 안에서 금액을 모르는 건수 */
  soon: { amount: number; unknown: number };
  /** 날짜나 금액을 채워야 하는 건수 */
  unknown: number;
  /** 아직 판매 기간이라 날짜·금액을 묻지 않은 칸 수 */
  stillSelling: number;
  /** 판매 채널이 없어 무엇을 주고받는지 모르는 캠페인 수 */
  noChannel: number;
};

const AMOUNT_FIELD: Record<CampaignMoneySlot["amountBasis"], CashFlowAmountField | null> = {
  SELLER_COMMISSION: "sellerExpense",
  SALES_MINUS_SETTLEMENT: "settlementGoodsCost",
  SETTLEMENT_SALES: "settlementSales",
  // 셀러몰 입금은 매출과 수수료 두 값에서 나온다 — 한 칸으로 적을 수 없다.
  SALES_MINUS_COMMISSION: null,
};

/** 금액이 오너가 적은 값인가. 자동 계산값은 「예상」이다. */
function isConfirmed(member: CashFlowCampaign, slot: CampaignMoneySlot): boolean {
  switch (slot.amountBasis) {
    case "SELLER_COMMISSION":
      return member.actualPayoutAmount != null || member.isManualSellerExpense;
    case "SETTLEMENT_SALES":
      return member.isManualSettlementSales;
    case "SALES_MINUS_SETTLEMENT":
      return member.settlementGoodsCost != null;
    case "SALES_MINUS_COMMISSION":
      return false;
  }
}

function baselineOf(member: CashFlowCampaign, field: CashFlowAmountField | null): CashFlowRow["baseline"] {
  if (field === "sellerExpense") {
    return { sellerExpense: member.sellerExpense ?? null, isManualSellerExpense: member.isManualSellerExpense };
  }
  if (field === "settlementSales") {
    return { settlementSales: member.settlementSales ?? null, isManualSettlementSales: member.isManualSettlementSales };
  }
  if (field === "settlementGoodsCost") return { settlementGoodsCost: member.settlementGoodsCost ?? null };
  return {};
}

/** 금액 저장 요청 — 수동 표시를 함께 보내지 않으면 다음 재계산이 적은 값을 덮는다. */
export function buildAmountPatch(field: CashFlowAmountField, amount: number): Record<string, number | boolean> {
  if (field === "sellerExpense") return { sellerExpense: amount, isManualSellerExpense: true };
  if (field === "settlementSales") return { settlementSales: amount, isManualSettlementSales: true };
  return { settlementGoodsCost: amount };
}

/** "1,234,000원" → 1234000. 숫자가 아니면 null. */
export function parseWon(raw: string): number | null {
  const cleaned = raw.replace(/[,\s원₩]/g, "");
  return /^-?\d{1,11}$/.test(cleaned) ? Number(cleaned) : null;
}

export type NaverCase = {
  productOrderId: string;
  productOrderType: string | null;
  settleType: string | null;
  settleExpectDate: Date | null;
  settleExpectAmount: number;
};

/** 예정 정산을 날짜별로 더한다. 같은 주문·같은 종류가 이미 정산됐으면 낡은 줄이라 뺀다(취소 차감은 종류가 달라 남는다). */
export function sumNaverIncome(
  pending: readonly NaverCase[],
  settled: readonly Omit<NaverCase, "settleExpectDate" | "settleExpectAmount">[],
): NaverIncome[] {
  const keyOf = (row: Omit<NaverCase, "settleExpectDate" | "settleExpectAmount">) =>
    `${row.productOrderId}|${row.productOrderType ?? ""}|${row.settleType ?? ""}`;
  const done = new Set(settled.map(keyOf));
  const byDate = new Map<string, number>();
  for (const row of pending) {
    if (!row.settleExpectDate || done.has(keyOf(row))) continue;
    const date = toKstYmd(row.settleExpectDate);
    byDate.set(date, (byDate.get(date) ?? 0) + row.settleExpectAmount);
  }
  return [...byDate].map(([date, amount]) => ({ date, amount }));
}

export function addDays(ymd: string, days: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** 그 날이 든 주의 월요일. 이체는 주말에도 하므로 한 주는 월~일 이레다. */
export function weekStart(ymd: string): string {
  return addDays(ymd, -((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7));
}

/** 지급일정에 나오는 가장 이른 날 — 지난주 월요일. */
export function firstShownDay(today: string): string {
  return addDays(weekStart(today), -7);
}

const distinct = <T,>(items: T[]) => [...new Set(items)];

/** 캠페인들을 대금 칸으로 편다. 처리한 칸도 함께 나온다. */
export function buildMoneyTargets(campaigns: readonly CashFlowCampaign[], today: string) {
  const targets: MoneyTarget[] = [];
  let stillSelling = 0;
  let noChannel = 0;

  for (const members of foldByGroup(campaigns)) {
    const first = members[0];
    const closed = members.every((m) => m.closed);
    // 채널이 없으면 슬롯 SSOT 가 셀러몰로 접는다 — 여기서는 틀린 상대·금액이 되므로 세기만 한다.
    if (members.some((m) => !m.salesChannel || m.salesChannel === "UNSPECIFIED")) {
      if (!closed) noChannel += 1;
      continue;
    }
    const grouped = members.length > 1;
    const title = campaignTitle(members);
    const selling = members.some((m) => m.endDate >= today);
    // `undefined` 를 `null`(모름)로 좁힌다 — 폴딩 SSOT 의 입력 계약이다.
    const amounts = members.map((m) => ({
      ...m,
      actualSales: m.actualSales ?? null,
      sellerExpense: m.sellerExpense ?? null,
      settlementSales: m.settlementSales ?? null,
      actualPayoutAmount: m.actualPayoutAmount ?? null,
      settlementGoodsCost: m.settlementGoodsCost ?? null,
    }));
    const money = foldGroupMoney(amounts);

    for (const slot of money.slots) {
      const done = money[slot.flagField];
      if (closed && !done) continue;
      const confirmed = members.every((m) => isConfirmed(m, slot));
      const sum = sumMoneySlotAmounts(amounts, slot);
      // 한 멤버라도 모르면 묶음 합계는 일부만 더한 값이다 — 아는 금액으로 내놓지 않는다.
      const incomplete = members.some((m, i) => {
        const own = sumMoneySlotAmounts([amounts[i]], slot);
        return own == null || (own === 0 && !isConfirmed(m, slot));
      });
      // 적은 값이 0 이면 오갈 돈이 없다(물품대금 0 = 다른 캠페인 계산서에 합산됨).
      if (confirmed && sum === 0) continue;
      const expected = money[slot.expectedField]?.slice(0, 10) ?? null;
      const completedAt = done ? money[slot.completedAtField] : null;
      const date = completedAt ? toKstYmd(new Date(completedAt)) : expected;
      // 자동 계산의 0 은 「0원」이 아니라 아직 매출이 안 잡힌 상태다(위 `incomplete` 가 잡는다).
      const amount = incomplete || sum == null ? null : Math.round(sum);
      if (!done && selling && (date == null || amount == null)) {
        stillSelling += 1;
        continue;
      }
      const field = grouped ? null : AMOUNT_FIELD[slot.amountBasis];
      const needsSales = (field === "sellerExpense" || field === "settlementSales") && first.actualSales == null;
      // 판매 중에 확정하면 이후 매출이 금액에 반영되지 않는다 — 판매가 끝난 뒤에만 적는다.
      const amountField = done || needsSales || selling ? null : field;
      const toSeller = slot.counterpart === "SELLER";
      const parties = distinct(members.map((m) => (toSeller ? m.sellerName : m.partnerName)));
      const accounts = members.flatMap((m) => (toSeller ? m.sellerAccount : m.partnerAccount) ?? []);
      const deposit = slot.kind === "DEPOSIT";
      const overdue = !done && date != null && date < today;
      targets.push({
        slotKey: slot.key,
        memberIds: members.map((m) => m.id),
        names: distinct(members.flatMap((m) => (toSeller ? m.sellerNames : [m.partnerName, m.partnerAccount?.holder ?? ""]))),
        completedAt,
        row: {
          key: `${first.groupId ?? first.id}:${slot.key}`,
          campaignId: first.id,
          title,
          counterparty: parties.length > 1 ? `${parties[0]} 외 ${parties.length - 1}곳` : parties[0],
          accounts: deposit ? [] : accounts.filter((a, i) => accounts.findIndex((b) => b.text === a.text) === i),
          kindLabel: deposit ? slot.verb : `${slot.counterpartLabel} ${slot.verb}`,
          direction: deposit ? "in" : "out",
          date,
          placed: done || !overdue ? date : deposit ? null : today,
          dateField: done ? null : slot.expectedField,
          amount,
          confirmed,
          amountField,
          needsSales,
          baseline: baselineOf(first, amountField),
          overdue,
          done,
          flagField: slot.flagField,
          undoable: done && date === today,
          seenInBank: null,
          bankLine: null,
          partial: null,
          others: false,
        },
      });
    }
  }
  return { targets, stillSelling, noChannel };
}

/** 「딜 · 셀러 N차」. 묶음이면 묶음 이름. */
export function campaignTitle(members: readonly Pick<CashFlowCampaign, "dealName" | "sellerName" | "roundNumber" | "groupName">[]): string {
  const names = members.map((m) => `${m.dealName} · ${m.sellerName}${m.roundNumber ? ` ${m.roundNumber}차` : ""}`);
  return names.length > 1 ? foldedUnitLabel(names, members[0].groupName) : names[0];
}

export const plainName = (name: string) => name.replace(/\(주\)|（주）|㈜|주식회사|[\s()（）+]/g, "").toLowerCase();

function sameName(a: string, b: string): boolean {
  const [x, y] = [plainName(a), plainName(b)];
  return x.length >= 2 && y.length >= 2 && (x.includes(y) || y.includes(x));
}

/** 통장 금액이 이 대금인가 — 원천세를 떼고 보낸 금액도 같은 돈으로 본다. */
export function sameAmount(bank: number, expected: number): boolean {
  return bank === expected || Math.abs(bank - expected * (1 - WITHHOLDING_RATE.total)) <= 10;
}

const MATCH_WINDOW_DAYS = 31;
/** 처리한 대금과 통장 금액이 이만큼 달라도 같은 이름이면 그 대금으로 본다(수수료·끝자리 차이). */
const CLOSE_ENOUGH = 0.1;

/** 같은 초에 찍힌 거래는 순서를 알 수 없다 — 잔액이 앞줄에서 이어지는 순서로 놓는다. */
export function orderByBalance<T extends Pick<BankMove, "at" | "amount" | "balance">>(moves: readonly T[]): T[] {
  const ordered: T[] = [];
  for (let i = 0; i < moves.length; ) {
    let end = i;
    while (end < moves.length && moves[end].at === moves[i].at) end += 1;
    const tied = moves.slice(i, end);
    while (tied.length > 0) {
      const previous = ordered.at(-1);
      const follows = tied.findIndex((move) => previous && previous.balance + move.amount === move.balance);
      // 앞줄을 모르면, 다른 줄의 잔액에서 시작하지 않는 줄이 첫 줄이다.
      const first = tied.findIndex((move) => !tied.some((other) => other !== move && other.balance === move.balance - move.amount));
      ordered.push(...tied.splice(Math.max(0, follows >= 0 ? follows : first), 1));
    }
    i = end;
  }
  return ordered;
}

/** 오너가 이어 둔 대금 칸. */
export function linkedTarget(move: Pick<MoneyMove, "campaignId" | "moneySlot">, targets: readonly MoneyTarget[]): MoneyTarget | null {
  if (!move.campaignId || !move.moneySlot) return null;
  return targets.find((t) => t.slotKey === move.moneySlot && t.memberIds.includes(move.campaignId!)) ?? null;
}

/** 대금 칸(`row.key`)마다 이어 둔 거래로 이미 오간 돈. */
export function paidByKey(moves: readonly MoneyMove[], targets: readonly MoneyTarget[]): Map<string, number> {
  const paid = new Map<string, number>();
  for (const move of moves) {
    const row = linkedTarget(move, targets)?.row;
    if (row) paid.set(row.key, (paid.get(row.key) ?? 0) + paidThrough(row.direction, [move]));
  }
  return paid;
}

/** 이름·금액·날짜가 맞는 대금 칸이 **하나뿐일 때만** 짐작한다. 둘 이상이면 고르지 않는다. */
export function guessTarget(move: Pick<MoneyMove, "at" | "amount" | "counterparty">, targets: readonly MoneyTarget[]): MoneyTarget | null {
  const day = toKstYmd(new Date(move.at));
  const hits = targets.filter(
    ({ row, names }) =>
      (row.direction === "in") === move.amount > 0 &&
      row.amount != null &&
      sameAmount(Math.abs(move.amount), row.amount) &&
      (row.date == null || Math.abs(daysBetween(row.date, day)) <= MATCH_WINDOW_DAYS) &&
      names.some((name) => sameName(name, move.counterparty)),
  );
  return hits.length === 1 ? hits[0] : null;
}

/** 이미 다른 거래에 이어진 칸을 빼고 짐작한다 — 한 칸의 돈을 두 거래에 붙이지 않는다. */
export function matchMoves<T extends MoneyMove>(moves: readonly T[], targets: readonly MoneyTarget[]) {
  const linked = new Map<T, MoneyTarget>();
  for (const move of moves) {
    const target = linkedTarget(move, targets);
    if (target) linked.set(move, target);
  }
  const taken = new Set(linked.values());
  const free = targets.filter((target) => !taken.has(target));
  const guesses = moves.flatMap((move) => {
    const target = move.campaignId ? null : guessTarget(move, free);
    return target ? [{ move, target }] : [];
  });
  const guessed = new Map<T, MoneyTarget>();
  for (const { move, target } of guesses) {
    if (guesses.filter((other) => other.target === target).length === 1) guessed.set(move, target);
  }
  return { linked, guessed };
}

/** 이체 수수료·끝자리 차이로 보는 금액. 이만큼 모자란 것은 남은 돈이 아니다. */
const ROUNDING_GAP = 1000;

/** 전체 금액에서 아직 오가지 않은 돈. 원천세를 떼고 다 보냈거나 끝자리만 다르면 0 이다. */
export function remainderOf(total: number, paid: number): number {
  const net = total * (1 - WITHHOLDING_RATE.total);
  return total - paid <= ROUNDING_GAP || Math.abs(paid - net) <= ROUNDING_GAP ? 0 : total - paid;
}

/** 다 보낸 금액과의 차이. 원천세를 떼고 보냈으면 뗀 금액과 견준다. */
const gapToFull = (total: number, paid: number) =>
  Math.min(Math.abs(total - paid), Math.abs(Math.round(total * (1 - WITHHOLDING_RATE.total)) - paid));

/** 나머지를 나눠 보냈는지 볼 때 살펴보는 거래 수. 많이 볼수록 상관없는 거래의 합이 우연히 맞는다. */
const SPLIT_CANDIDATES = 6;

/**
 * 합해서 남은 돈을 다 채우는 여러 건의 거래(`moves` 는 오래된 것부터). 없으면 빈 배열이다.
 * 원천세는 마지막 이체가 아니라 전체에서 떼므로, 이미 오간 돈까지 더한 합계로 견준다.
 * 여러 건의 합은 우연히 맞기 쉬워 끝자리 차이를 봐주지 않는다.
 */
function splitMovesForRest(row: CashFlowRow, { total, paid }: { total: number; paid: number }, moves: readonly MoneyMove[]): MoneyMove[] {
  const recent = moves.slice(-SPLIT_CANDIDATES);
  let best: MoneyMove[] = [];
  // 적은 건수로 채우는 쪽을, 건수가 같으면 나중 거래를 고른다(비트가 클수록 나중 거래다).
  for (let mask = (1 << recent.length) - 1; mask > 0; mask -= 1) {
    const picked = recent.filter((_, i) => mask & (1 << i));
    if (picked.length > 1 && (best.length === 0 || picked.length < best.length) && sameAmount(paid + paidThrough(row.direction, picked), total)) best = picked;
  }
  return best;
}

/** 이어 둔 거래로 이 칸에 오간 돈. 되돌아온 돈은 뺀다. */
export const paidThrough = (direction: CashFlowRow["direction"], moves: readonly Pick<MoneyMove, "amount">[]): number =>
  moves.reduce((sum, move) => sum + move.amount, 0) * (direction === "in" ? 1 : -1);

/**
 * 오너가 이은 거래가 전체 금액에 못 미치면 남은 돈을 돌려준다. 원천세를 떼고 다 보낸 돈은 남은 것이 아니다.
 * ⛔ 이름·금액으로 짐작한 거래에는 쓰지 말 것 — 남은 돈은 오너가 이은 거래로만 줄인다.
 */
function partialOf(row: CashFlowRow, moves: readonly MoneyMove[]): NonNullable<CashFlowRow["partial"]> | null {
  if (row.amount == null || moves.length === 0) return null;
  const paid = paidThrough(row.direction, moves);
  if (paid <= 0 || remainderOf(row.amount, paid) === 0) return null;
  const last = moves.reduce((a, b) => (b.at > a.at ? b : a));
  return { total: row.amount, paid, lastDate: toKstYmd(new Date(last.at)) };
}

const emptyRow = {
  campaignId: null, title: "", accounts: [], dateField: null, confirmed: true, amountField: null, needsSales: false,
  baseline: {}, overdue: false, flagField: null, undoable: false, seenInBank: null, bankLine: null, partial: null, others: false,
} satisfies Partial<CashFlowRow>;

const othersKey = (date: string) => `others:${weekStart(date)}`;
/** 이 통장 거래의 돈이 들어가는 줄. 출금은 한 주씩 묶은 줄, 입금은 그날 그 거래처 줄이다 */
const bankLineKey = (date: string, move: MoneyMove) =>
  move.amount < 0 ? othersKey(date) : `bank:${date}:${move.counterparty}`;

const GRAPH_DAYS = 22;
const LOOK_AHEAD_DAYS = 60;

export function buildCashFlowPlan(input: {
  campaigns: readonly CashFlowCampaign[];
  naverIncome: readonly NaverIncome[];
  /** 오너가 적은 마지막 잔액 */
  typed: { amount: number; asOf: string } | null;
  /** 지난주 월요일부터의 통장 거래(오래된 것부터), 그 바로 앞 잔액, 그보다 앞서 대금 칸에 이어 둔 거래와 아직 잇지 않은 거래 */
  bank: { moves: readonly BankMove[]; before: number | null; olderLinked: readonly MoneyMove[]; olderUnlinked: readonly MoneyMove[] };
  today: string;
}): CashFlowPlan {
  const { naverIncome, typed, bank, today } = input;
  const from = firstShownDay(today);
  const { targets, stillSelling, noChannel } = buildMoneyTargets(input.campaigns, today);
  const { linked, guessed } = matchMoves<MoneyMove>(bank.moves, targets);

  const paidBy = new Map<MoneyTarget, MoneyMove[]>();
  const seen = new Map<MoneyTarget, MoneyMove>();
  const linkedTo = new Map<MoneyTarget, MoneyMove[]>();
  const addLinked = (target: MoneyTarget, move: MoneyMove) => linkedTo.set(target, [...(linkedTo.get(target) ?? []), move]);
  for (const [move, target] of linked) addLinked(target, move);
  const rest: MoneyMove[] = [];
  for (const move of bank.moves) {
    const target = linked.get(move) ?? guessed.get(move);
    if (target?.row.done) {
      paidBy.set(target, [...(paidBy.get(target) ?? []), move]);
      continue;
    }
    if (target) seen.set(target, move);
    rest.push(move);
  }
  const addOlder = (move: MoneyMove, target: MoneyTarget) => {
    if (target.row.done) paidBy.set(target, [move, ...(paidBy.get(target) ?? [])]);
    else if (!seen.has(target)) seen.set(target, move);
  };
  for (const move of bank.olderLinked) {
    const target = linkedTarget(move, targets);
    if (!target) continue;
    addLinked(target, move);
    addOlder(move, target);
  }
  // 이미 보내고 완료 표시만 잊은 돈을 다시 보내지 않게, 지난 통장 거래에서도 짝을 찾는다.
  const unmatched = targets.filter((target) => !paidBy.has(target) && !seen.has(target));
  const olderGuessed = matchMoves(bank.olderUnlinked, unmatched).guessed;
  for (const [move, target] of olderGuessed) addOlder(move, target);
  // 처리한 대금인데 짝이 하나로 정해지지 않았다면(금액이 조금 다르거나 같은 지급이 둘) 이름이 같은 거래를 하나씩 붙인다.
  // 붙이지 않으면 통장에서 이미 빠진 돈을 처리한 때에 한 번 더 뺀다.
  for (const target of targets) {
    const { row, names } = target;
    if (!row.done || paidBy.has(target) || row.amount == null || row.date == null) continue;
    const gap = (move: MoneyMove) => Math.abs(Math.abs(move.amount) - row.amount!);
    const [closest] = rest
      .filter(
        (move) =>
          !move.campaignId &&
          ![...seen.keys()].some((open) => guessed.get(move) === open) &&
          (row.direction === "in") === move.amount > 0 &&
          gap(move) <= row.amount! * CLOSE_ENOUGH &&
          Math.abs(daysBetween(row.date!, toKstYmd(new Date(move.at)))) <= MATCH_WINDOW_DAYS &&
          names.some((name) => sameName(name, move.counterparty)),
      )
      .sort((a, b) => gap(a) - gap(b));
    if (!closest) continue;
    paidBy.set(target, [closest]);
    rest.splice(rest.indexOf(closest), 1);
  }

  // 나눠 오간 대금의 남은 돈도 통장에서 찾는다 — 찾지 못하면 방금 보낸 돈을 잔액에서 두 번 뺀다.
  const partials = new Map<MoneyTarget, NonNullable<CashFlowRow["partial"]>>();
  for (const [target, moves] of linkedTo) {
    const partial = partialOf(target.row, moves);
    if (partial) partials.set(target, partial);
  }
  const restOfPartial = new Map<MoneyTarget, MoneyMove>();
  const free = new Set([...bank.olderUnlinked, ...rest].filter((move) => !move.campaignId && !guessed.has(move) && !olderGuessed.has(move)));
  const nearMoves = ({ row, names }: MoneyTarget) =>
    [...free].filter(
      (move) =>
        (row.direction === "in") === move.amount > 0 &&
        (row.date == null || Math.abs(daysBetween(row.date, toKstYmd(new Date(move.at)))) <= MATCH_WINDOW_DAYS) &&
        names.some((name) => sameName(name, move.counterparty)),
    );
  const settleRest = (target: MoneyTarget, moves: readonly MoneyMove[]) => {
    for (const move of moves) free.delete(move);
    if (!target.row.done) {
      restOfPartial.set(target, moves.at(-1)!);
      return;
    }
    paidBy.set(target, [...paidBy.get(target)!, ...moves].sort((a, b) => a.at.localeCompare(b.at)));
    partials.delete(target);
    for (const move of moves) if (rest.includes(move)) rest.splice(rest.indexOf(move), 1);
  };
  // 처리한 대금부터 찾는다 — 짝을 놓치면 통장에서 이미 나간 돈을 잔액에서 한 번 더 뺀다.
  const doneFirst = (a: MoneyTarget, b: MoneyTarget) => Number(b.row.done) - Number(a.row.done);
  const pairs = [...partials].flatMap(([target, { total, paid }]) =>
    nearMoves(target).flatMap((move) => {
      const sum = paid + paidThrough(target.row.direction, [move]);
      return sum - total <= ROUNDING_GAP && remainderOf(total, sum) === 0 ? [{ target, move, gap: gapToFull(total, sum) }] : [];
    }),
  );
  // 그다음은 금액이 더 가까운 짝부터 정한다 — 남은 돈이 비슷한 두 대금의 거래가 서로 바뀌지 않는다.
  pairs.sort((a, b) => doneFirst(a.target, b.target) || a.gap - b.gap || b.move.at.localeCompare(a.move.at));
  for (const { target, move } of pairs) {
    if (free.has(move) && partials.has(target) && !restOfPartial.has(target)) settleRest(target, [move]);
  }
  // 여러 건의 합은 그다음에 본다 — 한 건으로 맞는 다른 대금의 거래를 합에 끌어다 쓰지 않는다.
  for (const [target, partial] of [...partials].sort(([a], [b]) => doneFirst(a, b))) {
    if (restOfPartial.has(target)) continue;
    const moves = splitMovesForRest(target.row, partial, nearMoves(target));
    if (moves.length > 0) settleRest(target, moves);
  }

  // 시작 잔액은 더 나중에 확인한 쪽이다 — 통장 거래에 찍힌 잔액이거나 오너가 적은 잔액.
  const last = bank.moves.at(-1);
  const base =
    last && (!typed || Date.parse(last.at) > Date.parse(typed.asOf)) ? { amount: last.balance, asOf: last.at } : typed;

  const rows: CashFlowRow[] = [];
  let balance = base?.amount ?? null;
  for (const target of targets) {
    const moves = paidBy.get(target);
    const { row } = target;
    const partial = partials.get(target) ?? null;
    if (!row.done) {
      // 일부만 오갔으면 남은 돈이 아직 움직이지 않았다. 이미 오간 돈은 통장 거래 줄과 잔액에 들어 있다.
      const move = partial ? restOfPartial.get(target) : seen.get(target);
      const day = move ? toKstYmd(new Date(move.at)) : null;
      const amount = partial ? partial.total - partial.paid : row.amount;
      rows.push({ ...row, amount, partial, seenInBank: day, bankLine: move && day && day >= from ? bankLineKey(day, move) : null });
      continue;
    }
    // 잔액을 확인한 뒤에 처리한 돈은 그 잔액에 아직 없다. 통장 거래로 확인된 것은 이미 들어 있다.
    // 나눠 보낸 돈은 이어 둔 앞의 거래만 들어 있고, 방금 처리한 남은 돈은 아직 없다.
    const late = base != null && target.completedAt != null && Date.parse(target.completedAt) > Date.parse(base.asOf);
    const notInBank = !late || row.amount == null ? 0 : !moves ? row.amount : partial ? partial.total - partial.paid : 0;
    if (balance != null) balance += row.direction === "in" ? notInBank : -notInBank;
    const settledByBank = moves && notInBank === 0;
    const date = settledByBank ? toKstYmd(new Date(moves.at(-1)!.at)) : row.date;
    if (date == null || date < from) continue;
    rows.push({
      ...row,
      date,
      placed: date,
      amount: settledByBank ? Math.abs(moves.reduce((sum, move) => sum + move.amount, 0)) : moves ? notInBank : row.amount,
      partial: moves && !settledByBank ? partial : null,
      undoable: row.undoable && !settledByBank,
    });
  }

  const deposits = new Map<string, CashFlowRow>();
  const others: CashFlowPlan["others"] = [];
  for (const move of rest) {
    const date = toKstYmd(new Date(move.at));
    if (date < from) continue;
    if (move.amount < 0) {
      others.push({ date, amount: -move.amount });
      continue;
    }
    const key = bankLineKey(date, move);
    deposits.set(key, {
      ...emptyRow, key, counterparty: move.counterparty, kindLabel: "입금", direction: "in",
      date, placed: date, amount: (deposits.get(key)?.amount ?? 0) + move.amount, done: true,
    });
  }
  rows.push(...deposits.values());

  const baseDay = base ? toKstYmd(new Date(base.asOf)) : today;
  for (const income of naverIncome) {
    // 잔액을 오늘 확인했다면 오늘 들어올 정산은 그 잔액에 이미 들어 있을 수 있어 넣지 않는다.
    if (income.amount === 0 || income.date < today || income.date <= baseDay) continue;
    rows.push({
      ...emptyRow, key: `naver:${income.date}`, counterparty: "네이버", kindLabel: "입금", direction: "in",
      date: income.date, placed: income.date, amount: income.amount, confirmed: false, done: false,
    });
  }

  const net = new Map<string, number>();
  for (const row of rows) {
    // 통장에서 이미 오간 돈은 시작 잔액에 들어 있다. 완료 표시만 아직이다.
    if (row.done || row.seenInBank || !row.placed || row.amount == null) continue;
    net.set(row.placed, (net.get(row.placed) ?? 0) + (row.direction === "in" ? row.amount : -row.amount));
  }
  const points = [
    ...bank.moves.map((move) => ({ day: toKstYmd(new Date(move.at)), balance: move.balance })),
    ...(base && base === typed ? [{ day: baseDay, balance: typed.amount }] : []),
  ];
  const balances: CashFlowPlan["balances"] = {};
  let known = bank.before;
  for (let day = from; day < today; day = addDays(day, 1)) {
    known = points.findLast((point) => point.day === day)?.balance ?? known;
    balances[day] = known;
  }
  const lastDay = rows.reduce((max, row) => (row.placed && row.placed > max ? row.placed : max), addDays(today, LOOK_AHEAD_DAYS));
  let running = balance;
  let lowest: CashFlowPlan["lowest"] = null;
  for (let day = today; day <= lastDay; day = addDays(day, 1)) {
    if (running != null) {
      running += net.get(day) ?? 0;
      if (day <= addDays(today, LOOK_AHEAD_DAYS) && (!lowest || running < lowest.balance)) lowest = { date: day, balance: running };
    }
    balances[day] = running;
  }

  const open = rows.filter((row) => !row.done);
  const soon = open.filter((row) => row.direction === "out" && !row.seenInBank && row.placed && row.placed <= addDays(today, 6));
  return {
    rows,
    others,
    balance,
    balances,
    range: {
      from: Object.keys(balances).find((day) => balances[day] != null) ?? today,
      to: addDays(today, Math.max(GRAPH_DAYS, lowest ? daysBetween(today, lowest.date) + 3 : 0)),
    },
    lowest,
    soon: { amount: soon.reduce((sum, row) => sum + (row.amount ?? 0), 0), unknown: soon.filter((row) => row.amount == null).length },
    unknown: open.filter(isUnknown).length,
    stillSelling,
    noChannel,
  };
}

/** 날짜나 금액을 채워야 하는 줄인가. */
export function isUnknown(row: CashFlowRow): boolean {
  return !row.done && (row.date == null || row.amount == null);
}

export type CashFlowFilter = "all" | "out" | "in" | "unknown";

export type CashFlowWeek = {
  key: string;
  label: string;
  /** 월요일과 일요일. 「날짜 미정」 묶음은 null */
  range: { from: string; to: string } | null;
  rows: CashFlowRow[];
  /** 금액을 모르는 건수 */
  unknown: number;
  out: number;
  in: number;
  /** 그 주 마지막 날 잔액 */
  balance: number | null;
};

const shortDay = (ymd: string) => `${Number(ymd.slice(5, 7))}.${Number(ymd.slice(8, 10))}`;

/** 한 주씩 묶는다. 합계에는 금액을 모르는 줄과 확인하지 못한 지난 입금이 들어가지 않고, 통장에 찍힌 돈은 한 번만 든다. */
export function buildWeeks(plan: CashFlowPlan, today: string, filter: CashFlowFilter, query: string): CashFlowWeek[] {
  const word = query.trim().toLowerCase();
  const shown = plan.rows.filter(
    (row) =>
      (!word || `${row.counterparty} ${row.title}`.toLowerCase().includes(word)) &&
      (filter === "all" || (filter === "unknown" ? isUnknown(row) : row.direction === filter)),
  );
  const thisWeek = weekStart(today);
  const labels: Record<string, string> = { [addDays(thisWeek, -7)]: "지난주", [thisWeek]: "이번 주", [addDays(thisWeek, 7)]: "다음 주" };
  const buckets = new Map<string, CashFlowRow[]>();
  const add = (key: string, row: CashFlowRow) => buckets.set(key, [...(buckets.get(key) ?? []), row]);
  // 받을 날이 지난 입금은 잔액에 넣지 않지만, 처리해야 하므로 이번 주에 보여 준다.
  for (const row of shown) add(row.date == null ? "none" : weekStart(row.placed ?? today), row);
  if (filter === "all" && !word) {
    for (const monday of distinct(plan.others.map((move) => weekStart(move.date)))) {
      const moves = plan.others.filter((move) => weekStart(move.date) === monday);
      const date = moves.reduce((max, move) => (move.date > max ? move.date : max), monday);
      add(monday, {
        ...emptyRow, key: othersKey(monday), counterparty: `캠페인 외 ${moves.length}건`, kindLabel: "그 외 출금", direction: "out",
        date, placed: date, amount: moves.reduce((sum, move) => sum + move.amount, 0), done: true, others: true,
      });
    }
  }
  // 같은 날이면 끝난 일, 확인 못 한 지난 입금, 보낼 돈, 받을 돈 순서다.
  const rank = (row: CashFlowRow) => (row.done ? 0 : row.placed == null ? 1 : row.direction === "out" ? 2 : 3);
  const order = (a: CashFlowRow, b: CashFlowRow) =>
    (a.placed ?? today).localeCompare(b.placed ?? today) || rank(a) - rank(b) || (a.date ?? "").localeCompare(b.date ?? "");
  // 통장에 이미 찍힌 돈은 통장 거래 줄이 센다. 그 줄이 이 보기에 없으면 대금 줄이 세고, 화면보다 앞선 거래면 아무도 세지 않는다.
  const lines = new Set([...buckets.values()].flat().map((row) => row.key));
  const countedByBank = (row: CashFlowRow) => row.seenInBank != null && (row.bankLine == null || lines.has(row.bankLine));
  const total = (rows: CashFlowRow[], direction: "in" | "out") =>
    rows.reduce(
      (sum, row) => (row.direction === direction && (row.placed || row.date == null) && !countedByBank(row) ? sum + (row.amount ?? 0) : sum),
      0,
    );

  return [...buckets.keys()].sort().map((key) => {
    const rows = buckets.get(key)!.sort(order);
    const sunday = key === "none" ? null : addDays(key, 6);
    return {
      key,
      label: key === "none" ? "날짜 미정" : (labels[key] ?? `${shortDay(key)} 주`),
      range: sunday ? { from: key, to: sunday } : null,
      rows,
      unknown: rows.filter((row) => !row.done && row.amount == null).length,
      out: total(rows, "out"),
      in: total(rows, "in"),
      balance: sunday ? (plan.balances[sunday] ?? null) : null,
    };
  });
}

/** 화면에서 입금·지급 처리를 누를 수 있는 줄인가 — 날이 됐거나 통장에 이미 찍혔거나 일부가 오갔고, 금액을 안다. */
export function isMarkable(row: CashFlowRow, today: string): boolean {
  return !row.done && (row.overdue || row.date === today || row.seenInBank != null || row.partial != null) && row.amount != null && row.flagField != null;
}

/** 오늘까지 보냈어야 하는데 아직 나가지 않은 돈. 통장에서 이미 나간 것은 다시 보내면 안 되므로 넣지 않는다. */
const isDueNow = (row: CashFlowRow, today: string) =>
  !row.done && row.direction === "out" && !row.seenInBank && row.placed != null && row.placed <= today;

/** 처리 표시만 남은 돈 — 통장에 이미 찍혔거나, 받을 날이 지난 입금. */
const needsCheck = (row: CashFlowRow) => !row.done && (row.seenInBank != null || (row.direction === "in" && row.overdue));

export type CashFlowPhoneGroup = Pick<CashFlowWeek, "key" | "label" | "range" | "rows" | "balance">;

/** 휴대폰 지급일정: 지금 할 일이 먼저, 그다음 이번 주부터 한 주씩. 지난주에 끝난 일과 캠페인 외 출금은 거래내역에서 본다. */
export function buildPhoneGroups(plan: CashFlowPlan, today: string, filter: CashFlowFilter, query: string): CashFlowPhoneGroup[] {
  const weeks = buildWeeks(plan, today, filter, query);
  const rows = weeks.flatMap((week) => week.rows);
  const group = (key: string, label: string, picked: CashFlowRow[]): CashFlowPhoneGroup => ({ key, label, range: null, rows: picked, balance: null });
  return [
    group("due", "지금 보낼 돈", rows.filter((row) => isDueNow(row, today))),
    group("check", "확인할 돈", rows.filter(needsCheck)),
    ...weeks
      .filter((week) => week.key >= weekStart(today))
      .map((week) => ({ ...week, rows: week.rows.filter((row) => !row.others && !isDueNow(row, today) && !needsCheck(row)) })),
  ].filter((item) => item.rows.length > 0);
}

const sumAmounts = (rows: readonly CashFlowRow[]) => rows.reduce((sum, row) => sum + (row.amount ?? 0), 0);

/** 오늘부터 받을 돈. 이미 통장에 들어온 것은 뺀다. */
const expectedIncome = (plan: CashFlowPlan, today: string) =>
  plan.rows.filter((row) => !row.done && !row.seenInBank && row.direction === "in" && row.placed != null && row.placed >= today);

/** 오늘부터 7일 안에 받을 돈 — `plan.soon`(보낼 돈)의 짝이다. */
export function incomeSoon(plan: CashFlowPlan, today: string): { amount: number; unknown: number } {
  const rows = expectedIncome(plan, today).filter((row) => row.placed! <= addDays(today, 6));
  return { amount: sumAmounts(rows), unknown: rows.filter((row) => row.amount == null).length };
}

/** 휴대폰 홈 카드에 적는 값. */
export function buildHomeCash(plan: CashFlowPlan, today: string) {
  const due = plan.rows.filter((row) => isDueNow(row, today));
  const income = expectedIncome(plan, today);
  const date = income.reduce<string | null>((min, row) => (min == null || row.placed! < min ? row.placed : min), null);
  const next = income.filter((row) => row.placed === date);
  return {
    balance: plan.balance,
    due: { count: due.length, amount: sumAmounts(due), unknown: due.filter((row) => row.amount == null).length },
    nextIncome: date == null ? null : { date, count: next.length, amount: sumAmounts(next), unknown: next.filter((row) => row.amount == null).length },
  };
}
