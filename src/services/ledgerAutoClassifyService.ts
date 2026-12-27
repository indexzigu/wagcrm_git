/**
 * 통장 거래 자동 분류. 순서: 같은 거래처에 지난번 고른 분류 → 등록된 셀러·거래처 → 이름 규칙 → AI.
 * ⛔ 자동으로 넣은 분류는 확인한 때(`confirmedAt`)를 비워 둔다. 오너가 확인하기 전에는 배우지도, 장부에 싣지도 않는다.
 */
import { plainName } from "@/lib/cash-flow-plan";
import { askCategories } from "@/lib/ledger-ai";
import { needsEvidence, suggestCategory, usualEvidence, type AutoHint, type CategoryHint, type LedgerCategory, type LedgerRow } from "@/lib/ledger-book";
import { getPrisma } from "@/lib/prisma";
import { ledgerRepository } from "@/repositories/ledgerRepository";

const CARD_METHOD = "체크";

/** 등록된 셀러와 거래처의 이름. 짧은 이름이 남의 이름에 들어 있을 수 있어 똑같은 이름만 찾는다. */
async function loadParties() {
  const prisma = getPrisma();
  const [sellers, partners] = await Promise.all([
    prisma.seller.findMany({ where: { campaigns: { some: {} } }, select: { name: true, alias: true, realName: true } }),
    prisma.partner.findMany({ select: { name: true } }),
  ]);
  const names = (list: (string | null)[]) => new Set(list.map((name) => plainName(name ?? "")).filter((name) => name.length >= 2));
  return { sellers: names(sellers.flatMap(({ name, alias, realName }) => [name, alias, realName])), partners: names(partners.map(({ name }) => name)) };
}

/** 통장 이름은 「본명(활동명」처럼 적히고 뒤가 잘리기도 한다 — 전체, 괄호 앞, 괄호 안을 따로 찾는다. */
function partyCategory(row: LedgerRow, { sellers, partners }: Awaited<ReturnType<typeof loadParties>>): CategoryHint | null {
  if (row.method === CARD_METHOD) return null;
  const [before, inside = ""] = row.counterparty.split(/[()]/);
  const isIn = (names: Set<string>) => [row.counterparty, before, inside].some((name) => names.has(plainName(name)));
  if (row.amount > 0) return isIn(partners) ? { category: "COMMISSION", evidence: null } : null;
  // 같은 이름이 양쪽에 있으면 보낸 돈은 셀러 몫이다.
  if (isIn(sellers)) return { category: "SELLER_FEE", evidence: null };
  return isIn(partners) ? { category: "GOODS", evidence: null } : null;
}

const NOTHING: AutoHint = { category: null, evidence: null };

/**
 * 확인하지 않은 거래를 처음부터 다시 분류한다. 지금 기준으로 정할 수 없으면 전에 자동으로 넣은 분류도 지운다 —
 * 그래야 기준을 고치거나 오너가 새로 고른 뒤 틀린 분류가 남지 않는다.
 * `aiFailed` 는 AI 의 답을 받지 못해 그대로 둔 거래가 있다는 뜻이다.
 */
export async function autoClassifyLedger(): Promise<{ classified: number; aiFailed: boolean }> {
  const [rows, learned, parties] = await Promise.all([
    ledgerRepository.listUnconfirmed(),
    ledgerRepository.learnedCategories(),
    loadParties(),
  ]);
  let classified = 0;
  const write = async (changes: { row: LedgerRow; hint: AutoHint }[]) => {
    const groups = new Map<string, { ids: string[]; hint: AutoHint; from: LedgerCategory | null }>();
    for (const { row, hint } of changes) {
      if (row.category === hint.category && (!hint.category || row.evidence === hint.evidence)) continue;
      const key = [hint.category, hint.evidence, row.category].join("|");
      groups.set(key, { ids: [...(groups.get(key)?.ids ?? []), row.id], hint, from: row.category });
    }
    for (const { ids, hint, from } of groups.values()) {
      const count = await ledgerRepository.classifyAuto(ids, hint, from);
      if (hint.category) classified += count;
    }
  };

  const byRule: { row: LedgerRow; hint: AutoHint }[] = [];
  const shops = new Map<string, LedgerRow[]>();
  for (const row of rows) {
    const found = suggestCategory(row, learned, partyCategory(row, parties));
    if (found) byRule.push({ row, hint: { category: found.category, evidence: needsEvidence(found.category) ? found.evidence : null } });
    else if (row.amount < 0 && row.method === CARD_METHOD) shops.set(row.counterparty, [...(shops.get(row.counterparty) ?? []), row]);
    else byRule.push({ row, hint: NOTHING });
  }
  // AI 를 기다리는 동안 오너가 고칠 수 있다 — 규칙으로 정한 것은 먼저 적고, 그사이 바뀐 거래는 저장할 때 걸러진다.
  await write(byRule);
  if (shops.size === 0) return { classified, aiFailed: false };

  const { categories, failed } = await askCategories(
    [...shops.keys()],
    learned.filter((item) => !item.deposit && item.method === CARD_METHOD),
  );
  const byAi = [...shops.values()].flatMap((shopRows, i) => {
    const category = categories[i];
    if (category === undefined) return [];
    return shopRows.map((row) => ({
      row,
      hint: category ? { category, evidence: needsEvidence(category) ? usualEvidence(row) : null } : NOTHING,
    }));
  });
  await write(byAi);
  return { classified, aiFailed: failed };
}
