/**
 * 통장 거래 자동 분류. 순서: 같은 거래처에 지난번 고른 분류 → 등록된 셀러·거래처 → 이름 규칙 → AI.
 * ⛔ 자동으로 넣은 분류는 확인한 때(`confirmedAt`)를 비워 둔다. 오너가 확인하기 전에는 배우지도, 장부에 싣지도 않는다.
 */
import { sameName } from "@/lib/cash-flow-plan";
import { askCategories, isPersonLike, mayBePerson } from "@/lib/ledger-ai";
import { suggestCategory, usualEvidence, needsEvidence, type CategoryHint, type LedgerRow } from "@/lib/ledger-book";
import { getPrisma } from "@/lib/prisma";
import { ledgerRepository } from "@/repositories/ledgerRepository";

type Party = { names: string[]; seller: boolean };

async function loadParties(): Promise<Party[]> {
  const prisma = getPrisma();
  const [sellers, partners] = await Promise.all([
    prisma.seller.findMany({ where: { campaigns: { some: {} } }, select: { name: true, alias: true, realName: true } }),
    prisma.partner.findMany({ select: { name: true } }),
  ]);
  return [
    ...sellers.map(({ name, alias, realName }) => ({ names: [name, alias ?? "", realName ?? ""], seller: true })),
    ...partners.map(({ name }) => ({ names: [name], seller: false })),
  ];
}

const isParty = (row: Pick<LedgerRow, "counterparty">, party: Party) => party.names.some((name) => sameName(name, row.counterparty));

function partyCategory(row: LedgerRow, parties: Party[]): CategoryHint | null {
  const party = parties.find((candidate) => isParty(row, candidate));
  if (!party || (party.seller && row.amount > 0)) return null;
  return { category: party.seller ? "SELLER_FEE" : row.amount > 0 ? "COMMISSION" : "GOODS", evidence: null };
}

/** 확인하지 않은 거래를 다시 분류하고, 바뀐 건수를 돌려준다. `ai: false` 면 배운 것과 규칙만 쓴다. */
export async function autoClassifyLedger({ ai }: { ai: boolean }): Promise<number> {
  const [rows, learned, parties] = await Promise.all([
    ledgerRepository.listUnconfirmed(),
    ledgerRepository.learnedCategories(),
    loadParties(),
  ]);
  const found = new Map<LedgerRow, CategoryHint>();
  const unknown = new Map<string, LedgerRow[]>();
  for (const row of rows) {
    const hint = suggestCategory(row, learned, partyCategory(row, parties));
    if (hint) {
      found.set(row, hint);
    } else if (!row.category && !mayBePerson(row) && !parties.some((party) => isParty(row, party))) {
      const key = `${row.amount > 0}|${row.counterparty}`;
      unknown.set(key, [...(unknown.get(key) ?? []), row]);
    }
  }

  if (ai && unknown.size > 0) {
    const groups = [...unknown.values()];
    // 사람 이름과 셀러·거래처 이름은 보기로도 보내지 않는다.
    const examples = learned.filter(
      (item) => !isPersonLike(item.counterparty) && !parties.some((party) => isParty(item, party)),
    );
    const answers = await askCategories(
      groups.map(([row]) => ({ counterparty: row.counterparty, method: row.method, deposit: row.amount > 0 })),
      examples,
    );
    groups.forEach((group, i) => {
      const category = answers[i];
      if (category) for (const row of group) found.set(row, { category, evidence: usualEvidence(row) });
    });
  }

  const changes = new Map<string, { ids: string[]; hint: CategoryHint }>();
  for (const [row, { category, evidence }] of found) {
    const hint = { category, evidence: needsEvidence(category) ? evidence : null };
    if (row.category === hint.category && row.evidence === hint.evidence) continue;
    const key = `${hint.category}|${hint.evidence}`;
    const same = changes.get(key);
    if (same) same.ids.push(row.id);
    else changes.set(key, { ids: [row.id], hint });
  }
  let changed = 0;
  for (const { ids, hint } of changes.values()) changed += await ledgerRepository.classifyAuto(ids, hint);
  return changed;
}
