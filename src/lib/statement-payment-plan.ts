/**
 * 브랜드 정산서 메일의 「우리가 보낼 대금」 → 어느 캠페인(묶음)의 물품대금인가. **순수 모듈**.
 *
 * 금액과 날짜는 언제나 **정산서에 적힌 값**이다. 캠페인 매출로 계산한 값(총거래액 − 영업수익)은 「이 정산서가 이
 * 캠페인 것이 맞나」를 확인하는 데만 쓴다 — 맞지 않으면 제안하지 않는다(공식으로 금액을 채우지 않는다, `goods-cost.ts`).
 *
 * 한 캠페인의 정산서가 달마다 나뉘어 오기도 한다. 물품대금 칸은 총액 하나라, 그 캠페인 정산서의 합이 계산값과
 * 맞을 때 합계를 제안하고 달별 내역(이미 지났을 수 있는 지급일)을 함께 보인다.
 */
import { createHash } from "node:crypto";
import {
  INVOICE_AMOUNT_TOLERANCE_WON,
  isAcceptableInvoiceMonth,
  listYearMonths,
  statementFromCounterpart,
  statementMentionsUnit,
} from "@/lib/campaign-invoices";
import type { ParsedSettlementStatement } from "@/lib/tax-invoice-mail/brand-statement";

export type PaymentUnitMember = {
  campaignId: string;
  name: string;
  actualSales: number | null;
  settlementSales: number | null;
  /** 이미 넣은 물품대금 — null = 미입력, 0 = 합산 이관 */
  goodsCost: number | null;
};

export type PaymentUnit = {
  unitKey: string;
  groupId: string | null;
  partnerName: string;
  sellerLabels: string[];
  /** 별칭의 활동명까지 더한 이름들 — 통째 이름으로 안 풀릴 때만 쓴다 */
  sellerLooseLabels?: string[];
  periodStart: Date;
  periodEnd: Date;
  /** 지금 적힌 공급사 지급 예정일("YYYY-MM-DD") */
  payoutDate: string | null;
  payoutCompleted: boolean;
  /** 판매가 끝났는가 — 판매 중에는 매출이 더 늘어 비교가 의미 없다 */
  ended: boolean;
  /** 첫 멤버가 대표 */
  members: PaymentUnitMember[];
};

export type StatementForPlan = Pick<
  ParsedSettlementStatement,
  "promotionLabel" | "subject" | "counterpartyLabel" | "outgoingPayment"
> & { receivedAt: string };

export type StatementPaymentLine = {
  yearMonth: string;
  amountKrw: number;
  dueDate: string | null;
  /** 정산서의 프로모션 이름(없으면 제목) */
  label: string;
};

export type StatementPaymentProposal = {
  unit: PaymentUnit;
  totalKrw: number;
  /** 가장 늦은 지급 요청일 — 정산서에 날짜가 없으면 null(날짜는 바꾸지 않는다) */
  payoutDate: string | null;
  members: Array<{ campaignId: string; name: string; goodsCostKrw: number }>;
  lines: StatementPaymentLine[];
  /** 정산서에 적힌 셀러 이름이 이 캠페인 셀러와 같은가. false = 금액만 일치 */
  sellerMatched: boolean;
};

/** 캠페인 매출로 계산한 공급사 대금. 한 멤버라도 모르면 null. */
export function computedGoodsTotal(members: readonly Pick<PaymentUnitMember, "actualSales" | "settlementSales">[]): number | null {
  let total = 0;
  for (const { actualSales, settlementSales } of members) {
    if (actualSales === null || settlementSales === null) return null;
    total += actualSales - settlementSales;
  }
  return total > 0 ? Math.round(total) : null;
}

type Payment = StatementPaymentLine & { statement: StatementForPlan; key: string };

/** 같은 정산서를 고쳐 다시 보내면 가장 늦게 온 것만 쓴다(제목·프로모션·달이 같으면 같은 정산서). */
function latestPayments(statements: readonly StatementForPlan[]): Payment[] {
  const byKey = new Map<string, Payment>();
  const sorted = [...statements].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
  for (const statement of sorted) {
    const payment = statement.outgoingPayment;
    if (!payment) continue;
    const label = statement.promotionLabel ?? statement.subject;
    const subject = statement.subject.replace(/^(\s*(re|fw|fwd)\s*:)+/i, "").trim();
    const key = [statement.counterpartyLabel, subject, label, payment.yearMonth].join("|");
    byKey.set(key, { yearMonth: payment.yearMonth, amountKrw: payment.amount, dueDate: payment.dueDate, label, statement, key });
  }
  return [...byKey.values()].sort((a, b) => a.yearMonth.localeCompare(b.yearMonth));
}

function inMonthRange(unit: PaymentUnit, yearMonth: string): boolean {
  return isAcceptableInvoiceMonth(listYearMonths(unit.periodStart, unit.periodEnd), yearMonth);
}

type Match = { unit: PaymentUnit; payments: Payment[]; sellerMatched: boolean };

/** 정산서가 「활동명님」으로 이 셀러를 부르는가. 뒤에 다른 이름이 붙은 「활동명 ○○○님」은 다른 사람이라 걸리지 않는다. */
function addressesByShortName(statement: StatementForPlan, unit: PaymentUnit): boolean {
  return statementMentionsUnit(statement, (unit.sellerLooseLabels ?? []).map((label) => `${label}님`));
}

/** 활동명으로만 맞는 정산서 — 같은 거래처의 **다른 셀러**도 그 정산서에 걸리면 누구 것인지 모르므로 믿지 않는다. */
function namedOnlyByShortName(statement: StatementForPlan, unit: PaymentUnit, units: readonly PaymentUnit[]): boolean {
  if (statementMentionsUnit(statement, unit.sellerLabels) || !addressesByShortName(statement, unit)) return false;
  const self = unit.sellerLabels.join("|");
  return !units.some(
    (other) =>
      other.sellerLabels.join("|") !== self &&
      statementFromCounterpart(statement, other.partnerName) &&
      (statementMentionsUnit(statement, other.sellerLabels) || addressesByShortName(statement, other)),
  );
}

function matchUnit(unit: PaymentUnit, payments: readonly Payment[], units: readonly PaymentUnit[]): Match | null {
  const entered = unit.members.every((m) => m.goodsCost !== null)
    ? unit.members.reduce((sum, m) => sum + (m.goodsCost as number), 0)
    : null;
  const target = entered ?? computedGoodsTotal(unit.members);
  // 전부 합산 이관(0)이면 이 캠페인 앞으로 온 정산서가 없다.
  if (target === null || target === 0) return null;
  const pool = payments.filter(
    (p) => statementFromCounterpart(p.statement, unit.partnerName) && inMonthRange(unit, p.yearMonth),
  );
  const near = (amount: number) => Math.abs(amount - target) <= INVOICE_AMOUNT_TOLERANCE_WON;
  const inFull = pool.filter((p) => statementMentionsUnit(p.statement, unit.sellerLabels));
  const byShortName = pool.filter((p) => namedOnlyByShortName(p.statement, unit, units));
  const named = pool.filter((p) => inFull.includes(p) || byShortName.includes(p));
  // 통째 이름이 적힌 정산서만으로 먼저 맞춘다 — 활동명은 그것으로 안 풀릴 때만 더한다.
  for (const candidates of byShortName.length > 0 ? [inFull, named] : [inFull]) {
    if (candidates.length === 0) continue;
    if (near(candidates.reduce((sum, p) => sum + p.amountKrw, 0))) return { unit, payments: candidates, sellerMatched: true };
    const single = candidates.filter((p) => near(p.amountKrw));
    if (single.length === 1) return { unit, payments: single, sellerMatched: true };
    if (single.length > 1) return null;
  }
  // 정산서의 셀러 이름이 CRM 과 다를 때가 있다(이름을 바꾼 셀러). 이름이 안 맞으면 원 단위까지 같은 한 통만 본다.
  const exact = pool.filter((p) => !named.includes(p) && p.amountKrw === target);
  return exact.length === 1 ? { unit, payments: exact, sellerMatched: false } : null;
}

/** 총액을 멤버에 나눈다 — 멤버 계산값대로, 허용오차 안의 차이는 가장 큰 멤버가 받는다. */
function splitTotal(unit: PaymentUnit, total: number): StatementPaymentProposal["members"] {
  const shares = unit.members.map((m) => ({
    campaignId: m.campaignId,
    name: m.name,
    goodsCostKrw: Math.round((m.actualSales as number) - (m.settlementSales as number)),
  }));
  const largest = shares.reduce((a, b) => (b.goodsCostKrw > a.goodsCostKrw ? b : a));
  largest.goodsCostKrw += total - shares.reduce((sum, m) => sum + m.goodsCostKrw, 0);
  return shares;
}

/** 제안할 수 있는 상태인가 — 판매가 끝났고, 지급 전이고, 물품대금이 전부 비어 있다. */
export function isOpenPaymentUnit(unit: PaymentUnit): boolean {
  return (
    unit.ended &&
    !unit.payoutCompleted &&
    unit.members.every((m) => m.goodsCost === null) &&
    computedGoodsTotal(unit.members) !== null
  );
}

/**
 * `units` 에는 이미 금액을 넣었거나 지급이 끝난 캠페인도 넣는다 — 그 캠페인의 정산서를 다른 캠페인에 제안하지 않기 위해서다.
 * 한 정산서가 두 캠페인에 맞으면 어느 쪽인지 모르므로 둘 다 제안하지 않는다(`ambiguous`).
 */
export function planStatementPayments(input: {
  units: readonly PaymentUnit[];
  statements: readonly StatementForPlan[];
}): { proposals: StatementPaymentProposal[]; unmatched: number; ambiguous: number } {
  const payments = latestPayments(input.statements);
  const matches = input.units.map((unit) => matchUnit(unit, payments, input.units)).filter((m): m is Match => m !== null);
  const claims = new Map<string, number>();
  for (const match of matches) for (const p of match.payments) claims.set(p.key, (claims.get(p.key) ?? 0) + 1);

  // 이름이 다른 정산서를 붙이기 전에 — 그 이름의 셀러 캠페인이 아직 자기 정산서를 못 찾았으면 그쪽 것일 수 있다.
  const matched = new Set(matches.map((m) => m.unit));
  const mayBelongToNamed = (match: Match) =>
    !match.sellerMatched &&
    input.units.some(
      (other) =>
        other !== match.unit &&
        !matched.has(other) &&
        other.members.some((m) => m.goodsCost === null) &&
        match.payments.some(
          (p) =>
            statementFromCounterpart(p.statement, other.partnerName) &&
            (statementMentionsUnit(p.statement, other.sellerLabels) || addressesByShortName(p.statement, other)) &&
            inMonthRange(other, p.yearMonth),
        ),
    );

  const proposals: StatementPaymentProposal[] = [];
  let ambiguous = 0;
  let unmatched = 0;
  for (const unit of input.units) {
    if (!isOpenPaymentUnit(unit)) continue;
    const match = matches.find((m) => m.unit === unit);
    if (!match) {
      unmatched += 1;
      continue;
    }
    if (match.payments.some((p) => claims.get(p.key) !== 1) || mayBelongToNamed(match)) {
      ambiguous += 1;
      continue;
    }
    const totalKrw = match.payments.reduce((sum, p) => sum + p.amountKrw, 0);
    const members = splitTotal(unit, totalKrw);
    if (members.some((m) => m.goodsCostKrw < 0)) {
      unmatched += 1;
      continue;
    }
    const dueDates = match.payments.map((p) => p.dueDate);
    proposals.push({
      unit,
      totalKrw,
      // 한 통이라도 날짜를 못 읽었으면 「마지막 지급일」을 단정하지 않는다.
      payoutDate: dueDates.every((d) => d !== null) ? (dueDates as string[]).sort().at(-1)! : null,
      members,
      lines: match.payments.map(({ yearMonth, amountKrw, dueDate, label }) => ({ yearMonth, amountKrw, dueDate, label })),
      sellerMatched: match.sellerMatched,
    });
  }
  return { proposals, unmatched, ambiguous };
}

/** 같은 내용을 두 번 올리지 않기 위한 지문 — 금액·날짜·지금 적힌 날짜 중 하나라도 바뀌면 새 제안이다. */
export function statementPaymentFingerprint(p: StatementPaymentProposal): string {
  const source = JSON.stringify([
    p.unit.unitKey,
    p.unit.payoutDate,
    p.payoutDate,
    p.members.map((m) => [m.campaignId, m.goodsCostKrw]),
    p.lines.map((l) => [l.yearMonth, l.amountKrw, l.dueDate]),
  ]);
  return createHash("sha256").update(source).digest("hex").slice(0, 32);
}
