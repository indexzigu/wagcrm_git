/**
 * 통장 거래 자동 분류. 순서: 같은 거래처에 지난번 고른 분류 → 등록된 셀러·거래처 → 이름 규칙 → AI.
 * ⛔ 자동으로 넣은 분류는 확인한 때(`confirmedAt`)를 비워 둔다. 오너가 확인하기 전에는 배우지도, 장부에 싣지도 않는다.
 */
import { plainName } from "@/lib/cash-flow-plan";
import { askCategories } from "@/lib/ledger-ai";
import { needsEvidence, suggestCategory, usualEvidence, type CategoryHint, type LedgerCategory, type LedgerRow } from "@/lib/ledger-book";
import { getPrisma } from "@/lib/prisma";
import { ledgerRepository } from "@/repositories/ledgerRepository";

const CARD_METHOD = "체크";

/** 등록된 셀러와 거래처의 이름. 짧은 이름이 남의 이름에 들어 있을 수 있어 똑같은 이름만 찾는다. */
async function loadParties(): Promise<Map<string, "seller" | "partner">> {
  const prisma = getPrisma();
  const [sellers, partners] = await Promise.all([
    prisma.seller.findMany({ where: { campaigns: { some: {} } }, select: { name: true, alias: true, realName: true } }),
    prisma.partner.findMany({ select: { name: true } }),
  ]);
  const parties = new Map<string, "seller" | "partner">();
  for (const { name, alias, realName } of sellers) for (const each of [name, alias, realName]) if (each?.trim()) parties.set(plainName(each), "seller");
  for (const { name } of partners) parties.set(plainName(name), "partner");
  return parties;
}

function partyCategory(row: LedgerRow, parties: Map<string, "seller" | "partner">): CategoryHint | null {
  const party = row.method === CARD_METHOD ? undefined : parties.get(plainName(row.counterparty));
  if (!party || (party === "seller" && row.amount > 0)) return null;
  return { category: party === "seller" ? "SELLER_FEE" : row.amount > 0 ? "COMMISSION" : "GOODS", evidence: null };
}

/** 확인하지 않은 거래를 분류한다. `aiFailed` 는 AI 의 답을 받지 못해 비워 둔 거래가 있다는 뜻이다. */
export async function autoClassifyLedger(): Promise<{ classified: number; aiFailed: boolean }> {
  const [rows, learned, parties] = await Promise.all([
    ledgerRepository.listUnconfirmed(),
    ledgerRepository.learnedCategories(),
    loadParties(),
  ]);
  const byRule = new Map<string, { ids: string[]; hint: CategoryHint }>();
  const shops = new Map<string, string[]>();
  for (const row of rows) {
    const found = suggestCategory(row, learned, partyCategory(row, parties));
    if (found) {
      const hint = { category: found.category, evidence: needsEvidence(found.category) ? found.evidence : null };
      if (row.category === hint.category && row.evidence === hint.evidence) continue;
      const key = `${hint.category}|${hint.evidence}`;
      byRule.set(key, { ids: [...(byRule.get(key)?.ids ?? []), row.id], hint });
    } else if (!row.category && row.amount < 0 && row.method === CARD_METHOD) {
      shops.set(row.counterparty, [...(shops.get(row.counterparty) ?? []), row.id]);
    }
  }
  let classified = 0;
  // AI 를 기다리는 동안 오너가 고칠 수 있다 — 규칙으로 정한 것은 먼저 적고, AI 의 답은 아직 빈 거래에만 적는다.
  for (const { ids, hint } of byRule.values()) classified += await ledgerRepository.classifyAuto(ids, hint);
  if (shops.size === 0) return { classified, aiFailed: false };

  const { categories, failed } = await askCategories(
    [...shops.keys()],
    learned.filter((item) => !item.deposit && item.method === CARD_METHOD),
  );
  const byAi = new Map<LedgerCategory, string[]>();
  [...shops.values()].forEach((ids, i) => {
    const category = categories[i];
    if (category) byAi.set(category, [...(byAi.get(category) ?? []), ...ids]);
  });
  for (const [category, ids] of byAi) {
    const evidence = needsEvidence(category) ? usualEvidence({ method: CARD_METHOD }) : null;
    classified += await ledgerRepository.classifyAuto(ids, { category, evidence }, { onlyEmpty: true });
  }
  return { classified, aiFailed: failed };
}
