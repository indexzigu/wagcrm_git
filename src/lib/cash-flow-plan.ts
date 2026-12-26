/**
 * 자금 일정 판정 SSOT — 「언제까지 얼마가 나가고, 지금 잔액으로 버티는가」. 순수 로직(Prisma 무의존).
 *
 * 칸 구성·예정일·완료·금액은 전부 기존 SSOT(`foldGroupMoney`·`sumMoneySlotAmounts`)가 정한다.
 * 이 파일이 새로 정하는 것은 셋뿐이다: ①확정/예상 ②날짜순 잔액 ③무엇을 채워야 하는가.
 *
 * ⛔ 모르는 금액·날짜를 추정해 잔액에 넣지 말 것 — 빠진 것은 `unknownPayouts` 로 세어 화면이 밝힌다.
 */
import { foldGroupMoney, sumMoneySlotAmounts } from "@/lib/calendar-entities";
import type { MobileSettlementCampaign } from "@/lib/mobile-settlement-data";
import { toKstYmd } from "@/lib/date-utils";
import { foldByGroup, foldedUnitLabel } from "@/lib/settlement-stage";
import type { CampaignMoneySlot } from "@/lib/tax-filing-board";

export type CashFlowCampaign = MobileSettlementCampaign & {
  isManualSellerExpense: boolean;
  isManualSettlementSales: boolean;
};

/** 예정된 네이버 정산 입금 — 하루 합계. */
export type NaverIncome = { date: string; amount: number };

export type CashFlowAmountField = "sellerExpense" | "settlementGoodsCost" | "settlementSales";

export type CashFlowRow = {
  key: string;
  /** 저장·상세 열기의 대상. 묶음이면 대표 멤버(날짜는 그룹 전체에 저장된다). 네이버 정산은 null. */
  campaignId: string | null;
  title: string;
  /** 「셀러 지급」·「공급사 입금」 */
  kindLabel: string;
  direction: "in" | "out";
  date: string | null;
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
  overdue: boolean;
};

export type CashFlowDay = { date: string; rows: CashFlowRow[]; balance: number | null };

export type CashFlowPlan = {
  /** 날짜나 금액이 비어 있어 채워야 하는 줄 */
  toFill: CashFlowRow[];
  /** 날짜·금액을 모두 아는 줄, 날짜순. 지난 지급은 오늘로 당겨 놓는다. */
  days: CashFlowDay[];
  /** 받을 날이 지났는데 아직 입금 확인이 안 된 줄 — 잔액에 넣지 않는다 */
  lateDeposits: CashFlowRow[];
  /** 앞으로 `HORIZON_DAYS` 일 안에 나갈 돈(금액을 아는 것만) */
  outgoing: number;
  /** 날짜나 금액을 몰라 계산에서 빠진 지급 건수 */
  unknownPayouts: number;
  lowest: { date: string; balance: number } | null;
  /** 아직 판매 기간이라 날짜·금액을 묻지 않은 칸 수 */
  stillSelling: number;
  /** 판매 채널이 없어 무엇을 주고받는지 모르는 캠페인 수 */
  noChannel: number;
};

export const HORIZON_DAYS = 30;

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

function byDate(a: CashFlowRow, b: CashFlowRow): number {
  if (a.date === b.date) return a.direction === b.direction ? 0 : a.direction === "out" ? -1 : 1;
  if (a.date == null) return 1;
  if (b.date == null) return -1;
  return a.date < b.date ? -1 : 1;
}

export function buildCashFlowPlan(input: {
  campaigns: readonly CashFlowCampaign[];
  naverIncome: readonly NaverIncome[];
  balance: number | null;
  today: string;
}): CashFlowPlan {
  const { campaigns, naverIncome, balance, today } = input;
  const toFill: CashFlowRow[] = [];
  const dated: CashFlowRow[] = [];
  const lateDeposits: CashFlowRow[] = [];
  let stillSelling = 0;
  let noChannel = 0;

  for (const members of foldByGroup(campaigns)) {
    const first = members[0];
    // 채널이 없으면 슬롯 SSOT 가 셀러몰로 접는다 — 여기서는 틀린 상대·금액이 되므로 세기만 한다.
    if (members.some((m) => !m.salesChannel || m.salesChannel === "UNSPECIFIED")) {
      noChannel += 1;
      continue;
    }
    const grouped = members.length > 1;
    const names = members.map(
      (m) => `${m.dealName} · ${m.sellerName}${m.roundNumber ? ` ${m.roundNumber}차` : ""}`,
    );
    const title = grouped ? foldedUnitLabel(names, first.groupName) : names[0];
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
      if (money[slot.flagField]) continue;
      const confirmed = members.every((m) => isConfirmed(m, slot));
      const sum = sumMoneySlotAmounts(amounts, slot);
      // 한 멤버라도 모르면 묶음 합계는 일부만 더한 값이다 — 아는 금액으로 내놓지 않는다.
      const incomplete = members.some((m, i) => {
        const own = sumMoneySlotAmounts([amounts[i]], slot);
        return own == null || (own === 0 && !isConfirmed(m, slot));
      });
      // 적은 값이 0 이면 오갈 돈이 없다(물품대금 0 = 다른 캠페인 계산서에 합산됨).
      if (confirmed && sum === 0) continue;
      const date = money[slot.expectedField]?.slice(0, 10) ?? null;
      // 자동 계산의 0 은 「0원」이 아니라 아직 매출이 안 잡힌 상태다(위 `incomplete` 가 잡는다).
      const amount = incomplete || sum == null ? null : Math.round(sum);
      if (selling && (date == null || amount == null)) {
        stillSelling += 1;
        continue;
      }
      const field = grouped ? null : AMOUNT_FIELD[slot.amountBasis];
      const needsSales =
        (field === "sellerExpense" || field === "settlementSales") && first.actualSales == null;
      // 판매 중에 확정하면 이후 매출이 금액에 반영되지 않는다 — 판매가 끝난 뒤에만 적는다.
      const amountField = needsSales || selling ? null : field;
      const row: CashFlowRow = {
        key: `${first.groupId ?? first.id}:${slot.key}`,
        campaignId: first.id,
        title,
        kindLabel: `${slot.counterpartLabel} ${slot.verb}`,
        direction: slot.kind === "DEPOSIT" ? "in" : "out",
        date,
        dateField: slot.expectedField,
        amount,
        confirmed,
        amountField,
        needsSales,
        baseline: baselineOf(first, amountField),
        overdue: date != null && date < today,
      };
      if (date == null || amount == null) toFill.push(row);
      else if (row.overdue && row.direction === "in") lateDeposits.push(row);
      else dated.push(row);
    }
  }

  for (const income of naverIncome) {
    // 오늘 들어올 정산은 방금 적은 잔액에 이미 들어 있을 수 있어 넣지 않는다.
    if (income.amount === 0 || income.date <= today) continue;
    dated.push({
      key: `naver:${income.date}`,
      campaignId: null,
      title: "네이버 정산 예정 금액",
      kindLabel: "네이버 입금",
      direction: "in",
      date: income.date,
      dateField: null,
      amount: income.amount,
      confirmed: false,
      amountField: null,
      needsSales: false,
      baseline: {},
      overdue: false,
    });
  }

  // 지난 지급은 아직 안 나간 돈이라 오늘 나가는 것으로 센다.
  const placed = (row: CashFlowRow) => (row.overdue ? today : row.date!);
  const byDay = new Map<string, CashFlowRow[]>();
  for (const row of [...dated].sort(byDate)) {
    byDay.set(placed(row), [...(byDay.get(placed(row)) ?? []), row]);
  }
  let running = balance;
  let lowest: CashFlowPlan["lowest"] = balance == null ? null : { date: today, balance };
  const days = [...byDay.keys()].sort().map((date) => {
    const rows = byDay.get(date)!;
    if (running != null) {
      running += rows.reduce((sum, row) => sum + (row.direction === "in" ? row.amount! : -row.amount!), 0);
      if (lowest && running < lowest.balance) lowest = { date, balance: running };
    }
    return { date, rows, balance: running };
  });

  const horizon = addDays(today, HORIZON_DAYS);
  return {
    toFill: toFill.sort(byDate),
    days,
    lateDeposits: lateDeposits.sort(byDate),
    outgoing: dated
      .filter((row) => row.direction === "out" && placed(row) <= horizon)
      .reduce((sum, row) => sum + row.amount!, 0),
    unknownPayouts: toFill.filter((row) => row.direction === "out").length,
    lowest,
    stillSelling,
    noChannel,
  };
}
