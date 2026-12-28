import type { Prisma } from "@prisma/client";
import { orderByBalance, type BankMove, type MoneyMove } from "@/lib/cash-flow-plan";
import {
  SHEET_KEY_PREFIX, evidenceOf, spenderOf, type AutoHint, type BankRow, type CategoryHint, type LearnedCategory, type LedgerCategory, type LedgerEvidence, type LedgerRow, type Spender,
} from "@/lib/ledger-book";
import { toKstYmd } from "@/lib/date-utils";
import { FIRST_LEDGER_YEAR } from "@/lib/ledger-year";
import { getPrisma } from "@/lib/prisma";

/** 거래내역 한 줄 — 장부 행에 잔액, 캠페인 연결, 쓴 사람을 더했다. */
export type LedgerMove = LedgerRow & MoneyMove & { spentBy: Spender | null; /** 시트에서 옮긴 옛 거래는 null */ balance: number | null };

/** 통장에서 온 거래인가 — 잔액이 찍혀 있어 잔액 계산에 쓸 수 있다. */
export const hasBalance = (move: LedgerMove): move is LedgerMove & BankMove => move.balance != null;

const FROM_SHEET = { bankKey: { startsWith: SHEET_KEY_PREFIX } };
const kstYearStart = (year: number) => new Date(`${year}-01-01T00:00:00+09:00`);

const MOVE_SELECT = {
  id: true, bankKey: true, occurredAt: true, amount: true, balance: true, counterparty: true, method: true,
  category: true, evidence: true, confirmedAt: true, campaignId: true, moneySlot: true, spentBy: true,
} as const;

function toMove({
  bankKey, occurredAt, amount, balance, category, evidence, confirmedAt, spentBy, ...row
}: Prisma.LedgerEntryGetPayload<{ select: typeof MOVE_SELECT }>): LedgerMove {
  return {
    ...row,
    at: occurredAt.toISOString(),
    date: toKstYmd(occurredAt),
    amount: Number(amount),
    balance: bankKey.startsWith(SHEET_KEY_PREFIX) ? null : Number(balance),
    category: category as LedgerCategory | null,
    evidence: evidenceOf({ ...row, category: category as LedgerCategory | null, evidence: evidence as LedgerEvidence | null }),
    confirmed: confirmedAt != null,
    spentBy: spenderOf({ ...row, amount: Number(amount), spentBy: spentBy as Spender | null }),
  };
}

export const ledgerRepository = {
  /** 고른 기간의 거래, 오래된 것부터. `to` 는 포함하지 않는다. */
  async listRange(from: Date, to: Date): Promise<LedgerMove[]> {
    const rows = await getPrisma().ledgerEntry.findMany({
      where: { occurredAt: { gte: from, lt: to } },
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
      select: MOVE_SELECT,
    });
    return rows.map(toMove);
  },

  /** 그 시각보다 앞서 이 캠페인들의 대금 칸에 이어 둔 거래. */
  async listLinkedBefore(at: Date, campaignIds: string[]): Promise<LedgerMove[]> {
    const rows = await getPrisma().ledgerEntry.findMany({
      where: { occurredAt: { lt: at }, campaignId: { in: campaignIds }, moneySlot: { not: null } },
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
      select: MOVE_SELECT,
    });
    return rows.map(toMove);
  },

  /** 그 시각 바로 앞 거래에 찍힌 잔액. 같은 초의 거래가 여럿이면 잔액이 이어지는 마지막 줄이다. */
  async balanceBefore(at: Date): Promise<number | null> {
    const last = await getPrisma().ledgerEntry.findFirst({
      where: { occurredAt: { lt: at }, NOT: FROM_SHEET },
      orderBy: { occurredAt: "desc" },
      select: { occurredAt: true },
    });
    if (!last) return null;
    const rows = await getPrisma().ledgerEntry.findMany({ where: { occurredAt: last.occurredAt, NOT: FROM_SHEET }, select: MOVE_SELECT });
    return orderByBalance(rows.map(toMove).filter(hasBalance)).at(-1)!.balance;
  },

  /** 통장에서 온 첫 거래와 시트에서 옮긴 마지막 거래의 날 — 두 곳의 거래가 겹치지 않게 나누는 경계다. */
  async sourceEdges(): Promise<{ firstBankDay: string | null; lastSheetDay: string | null }> {
    const { ledgerEntry } = getPrisma();
    const [bank, sheet] = await Promise.all([
      ledgerEntry.findFirst({ where: { NOT: FROM_SHEET }, orderBy: { occurredAt: "asc" }, select: { occurredAt: true } }),
      ledgerEntry.findFirst({ where: FROM_SHEET, orderBy: { occurredAt: "desc" }, select: { occurredAt: true } }),
    ]);
    return { firstBankDay: bank && toKstYmd(bank.occurredAt), lastSheetDay: sheet && toKstYmd(sheet.occurredAt) };
  },

  /** 거래처마다 가장 최근에 고르거나 확인한 분류. 자동으로 넣은 것은 배우지 않는다. */
  async learnedCategories(): Promise<LearnedCategory[]> {
    const rows = await getPrisma().ledgerEntry.findMany({
      where: { category: { not: null }, confirmedAt: { not: null } },
      orderBy: [{ confirmedAt: "desc" }, { occurredAt: "desc" }],
      select: { counterparty: true, amount: true, method: true, category: true, evidence: true },
    });
    const latest = new Map<string, LearnedCategory>();
    for (const row of rows) {
      const deposit = Number(row.amount) >= 0;
      const key = `${deposit}|${row.counterparty}`;
      if (latest.has(key)) continue;
      latest.set(key, {
        counterparty: row.counterparty,
        deposit,
        method: row.method,
        category: row.category as LedgerCategory,
        evidence: row.evidence as LedgerEvidence | null,
      });
    }
    return [...latest.values()];
  },

  async listYear(year: number): Promise<LedgerRow[]> {
    const rows = await getPrisma().ledgerEntry.findMany({
      where: {
        occurredAt: { gte: kstYearStart(year), lt: kstYearStart(year + 1) },
      },
      orderBy: { occurredAt: "asc" },
      select: MOVE_SELECT,
    });
    return rows.map(toMove);
  },

  /** 오너가 아직 손대지 않은 거래 — 분류가 없거나 자동으로 넣은 것이다. 장부를 만들지 않는 해의 거래는 뺀다. */
  async listUnconfirmed(): Promise<LedgerRow[]> {
    const rows = await getPrisma().ledgerEntry.findMany({
      where: { confirmedAt: null, occurredAt: { gte: kstYearStart(FIRST_LEDGER_YEAR) } },
      orderBy: { occurredAt: "asc" },
      select: MOVE_SELECT,
    });
    return rows.map(toMove);
  },

  /** 이미 있는 거래는 건너뛰고 새 거래만 넣는다. 유일 제약(`bankKey`)이 동시 저장까지 막는다. */
  async addNew(rows: BankRow[], createdBy: string): Promise<number> {
    if (rows.length === 0) return 0;
    const prisma = getPrisma();
    const found = await prisma.ledgerEntry.findMany({
      where: { bankKey: { in: rows.map((row) => row.bankKey) } },
      select: { bankKey: true },
    });
    const known = new Set(found.map((row) => row.bankKey));
    const fresh = rows.filter((row) => !known.has(row.bankKey));
    if (fresh.length === 0) return 0;
    const { count } = await prisma.ledgerEntry.createMany({ data: fresh.map((row) => ({ ...row, createdBy })) });
    return count;
  },

  /** 오너가 고른 분류. `null` 로 지운 것도 고른 것이라, 자동 분류가 다시 채우지 않는다. */
  async classify(ids: string[], category: LedgerCategory | null, evidence: LedgerEvidence | null): Promise<number> {
    const { count } = await getPrisma().ledgerEntry.updateMany({
      where: { id: { in: ids } },
      data: { category, evidence, confirmedAt: new Date() },
    });
    return count;
  },

  /** 오너가 손대지 않은 같은 거래처의 거래가 방금 고른 분류를 따라간다. */
  async followChoice(ids: string[], { category, evidence }: CategoryHint): Promise<number> {
    const prisma = getPrisma();
    const picked = await prisma.ledgerEntry.findMany({ where: { id: { in: ids } }, select: { counterparty: true, amount: true } });
    const { count } = await prisma.ledgerEntry.updateMany({
      where: {
        confirmedAt: null,
        OR: picked.map(({ counterparty, amount }) => ({ counterparty, amount: Number(amount) < 0 ? { lt: 0 } : { gte: 0 } })),
      },
      data: { category, evidence },
    });
    return count;
  },

  /** 자동 분류. 그사이 오너가 고른 거래는 건드리지 않는다. 분류가 아직 `from` 인 거래에만 적는다. */
  async classifyAuto(ids: string[], { category, evidence }: AutoHint, from: LedgerCategory | null): Promise<number> {
    const { count } = await getPrisma().ledgerEntry.updateMany({
      where: { id: { in: ids }, confirmedAt: null, category: from },
      data: { category, evidence },
    });
    return count;
  },

  /** 화면에서 본 분류 그대로인 거래만 확인한다. 저장된 증빙이 비어 있으면 화면에 보인 카드 증빙을 적는다. */
  async confirm(items: ({ id: string } & CategoryHint)[]): Promise<number> {
    const same = new Map<string, { ids: string[]; hint: CategoryHint }>();
    for (const { id, category, evidence } of items) {
      const key = `${category}|${evidence}`;
      same.set(key, { ids: [...(same.get(key)?.ids ?? []), id], hint: { category, evidence } });
    }
    const results = await getPrisma().$transaction(
      [...same.values()].map(({ ids, hint }) =>
        getPrisma().ledgerEntry.updateMany({
          where: { id: { in: ids }, category: hint.category, OR: [{ evidence: hint.evidence }, { evidence: null }], confirmedAt: null },
          data: { evidence: hint.evidence, confirmedAt: new Date() },
        }),
      ),
    );
    return results.reduce((sum, { count }) => sum + count, 0);
  },

  /** 카드를 쓴 사람을 적는다. `null` 은 고른 것을 지운다. */
  async setSpender(id: string, spentBy: Spender | null): Promise<number> {
    const { count } = await getPrisma().ledgerEntry.updateMany({ where: { id }, data: { spentBy } });
    return count;
  },

  /** 이 거래가 어느 캠페인의 돈인지 적는다. `null` 은 연결을 지운다. */
  async link(id: string, campaignId: string | null, moneySlot: string | null): Promise<number> {
    const { count } = await getPrisma().ledgerEntry.updateMany({ where: { id }, data: { campaignId, moneySlot } });
    return count;
  },
};
