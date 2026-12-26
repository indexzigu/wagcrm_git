import type { BankRow, LedgerCategory, LedgerEvidence, LedgerRow } from "@/lib/ledger-book";
import { toKstYmd } from "@/lib/date-utils";
import { getPrisma } from "@/lib/prisma";

export const ledgerRepository = {
  async listYear(year: number): Promise<LedgerRow[]> {
    const rows = await getPrisma().ledgerEntry.findMany({
      where: {
        occurredAt: { gte: new Date(`${year}-01-01T00:00:00+09:00`), lt: new Date(`${year + 1}-01-01T00:00:00+09:00`) },
      },
      orderBy: { occurredAt: "asc" },
      select: { id: true, occurredAt: true, amount: true, counterparty: true, method: true, category: true, evidence: true },
    });
    return rows.map(({ occurredAt, amount, category, evidence, ...row }) => ({
      ...row,
      date: toKstYmd(occurredAt),
      amount: Number(amount),
      category: category as LedgerCategory | null,
      evidence: evidence as LedgerEvidence | null,
    }));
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

  async classify(ids: string[], category: LedgerCategory | null, evidence: LedgerEvidence | null): Promise<number> {
    const { count } = await getPrisma().ledgerEntry.updateMany({
      where: { id: { in: ids } },
      data: { category, evidence, confirmedAt: category ? new Date() : null },
    });
    return count;
  },
};
