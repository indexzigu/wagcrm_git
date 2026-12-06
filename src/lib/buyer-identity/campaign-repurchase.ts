/**
 * Per-campaign repurchase across all our campaigns and channels (design 2026-12-06 §5.4, §9).
 *
 * buyers            = distinct people (linked identities) who bought in this campaign
 * returningAll      = of those, people who bought in any of our campaigns that ENDED before this
 *                     campaign started (campaigns overlapping it don't count — not "earlier")
 * returningSameSeller = the same, limited to this seller's campaigns — and, like the existing
 *                     seller repurchase card (`cross-campaign-repurchase.ts`), overlapping seller
 *                     campaigns form one event and manual-fee-basis campaigns are left out (design §9).
 *                     That card counts Naver members only; this one links phone/address too, so the
 *                     two numbers can differ — they are different metrics, not two copies of one.
 *
 * People are linked at query time (union-find over LINKING_KEY_TYPES), not stored, so a rule
 * change recomputes everything. Old Naver campaigns whose snapshots expired join through
 * `CampaignBuyerFingerprint` rows as NAVER_MEMBER_LEGACY pseudo-identities.
 * Output is counts only — owner screens only (seller surfaces are out of scope, §10).
 */
import { getPrisma } from "@/lib/prisma";
import { clusterCampaignEvents, resolveRepurchaseExcludedCampaignIds } from "@/lib/cross-campaign-repurchase";
import { endOfDayKstMs } from "@/lib/mobile-pulse-data";
import { LINKING_KEY_TYPES, type MatchKeyType } from "./match-keys";

export type RepurchaseKeyRow = { campaignId: string; identityId: string; keyType: MatchKeyType; keyHash: string };
export type RepurchaseCampaign = { sellerId: string; startDate: Date; endDate: Date };
export type CampaignRepurchase = { buyers: number; returningAll: number; returningSameSeller: number };

const MAX_EXPANSION_ROUNDS = 4;
const CHUNK = 1000;

class UnionFind {
  private parent = new Map<string, string>();
  find(x: string): string {
    let root = this.parent.get(x) ?? x;
    while (root !== (this.parent.get(root) ?? root)) root = this.parent.get(root) ?? root;
    this.parent.set(x, root);
    return root;
  }
  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

export function computeCampaignRepurchase(input: {
  target: { id: string; sellerId: string; startDate: Date };
  campaigns: Map<string, RepurchaseCampaign>;
  targetIdentityIds: string[];
  keys: RepurchaseKeyRow[];
  /** Same-seller rule inputs: overlap event index per seller campaign, and campaigns to leave out. */
  sameSeller?: { eventOf: Map<string, number>; excluded: ReadonlySet<string> };
}): CampaignRepurchase {
  const uf = new UnionFind();
  const firstByKey = new Map<string, string>();
  const campaignOf = new Map<string, string>();
  for (const row of input.keys) {
    campaignOf.set(row.identityId, row.campaignId);
    const groupKey = `${row.keyType}:${row.keyHash}`;
    const first = firstByKey.get(groupKey);
    if (first) uf.union(first, row.identityId);
    else firstByKey.set(groupKey, row.identityId);
  }

  const targetPeople = new Set(input.targetIdentityIds.map((id) => uf.find(id)));
  const priorAll = new Set<string>();
  const priorSame = new Set<string>();
  for (const [identityId, campaignId] of campaignOf) {
    if (campaignId === input.target.id) continue;
    const person = uf.find(identityId);
    if (!targetPeople.has(person)) continue;
    const campaign = input.campaigns.get(campaignId);
    if (!campaign || campaign.endDate >= input.target.startDate) continue;
    priorAll.add(person);
    if (campaign.sellerId !== input.target.sellerId) continue;
    const rule = input.sameSeller;
    if (rule) {
      if (rule.excluded.has(campaignId)) continue;
      const priorEvent = rule.eventOf.get(campaignId);
      const targetEvent = rule.eventOf.get(input.target.id);
      if (priorEvent === undefined || targetEvent === undefined || priorEvent >= targetEvent) continue;
    }
    priorSame.add(person);
  }
  return { buyers: targetPeople.size, returningAll: priorAll.size, returningSameSeller: priorSame.size };
}

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

/** Loads the connected keys around the target campaign, then computes. Read-only. */
export async function getCampaignRepurchase(campaignId: string): Promise<CampaignRepurchase | null> {
  const prisma = getPrisma();
  const target = await prisma.salesCampaign.findUnique({
    where: { id: campaignId },
    select: { id: true, sellerId: true, startDate: true },
  });
  if (!target) return null;

  const linking = [...LINKING_KEY_TYPES];
  const keys = new Map<string, RepurchaseKeyRow>();
  const addKey = (row: RepurchaseKeyRow) => keys.set(`${row.identityId}|${row.keyType}`, row);
  const fingerprintRow = (r: { salesCampaignId: string; buyerHash: string }): RepurchaseKeyRow => ({
    campaignId: r.salesCampaignId,
    identityId: `fp:${r.salesCampaignId}:${r.buyerHash}`,
    keyType: "NAVER_MEMBER_LEGACY",
    keyHash: r.buyerHash,
  });

  const targetIdentities = await prisma.buyerIdentity.findMany({ where: { salesCampaignId: campaignId }, select: { id: true } });
  const targetFingerprints = await prisma.campaignBuyerFingerprint.findMany({
    where: { salesCampaignId: campaignId },
    select: { salesCampaignId: true, buyerHash: true },
  });
  const targetIdentityIds = [...targetIdentities.map((i) => i.id), ...targetFingerprints.map((r) => fingerprintRow(r).identityId)];
  targetFingerprints.forEach((r) => addKey(fingerprintRow(r)));

  let identityFrontier = targetIdentities.map((i) => i.id);
  const seenIdentities = new Set(identityFrontier);
  const seenHashes = new Set<string>();
  let hashFrontier: { keyType: string; keyHash: string }[] = targetFingerprints.map((r) => ({ keyType: "NAVER_MEMBER_LEGACY", keyHash: r.buyerHash }));

  for (let round = 0; round < MAX_EXPANSION_ROUNDS; round += 1) {
    // identities → their linking keys
    for (const ids of chunks(identityFrontier)) {
      const rows = await prisma.buyerMatchKey.findMany({
        where: { identityId: { in: ids }, keyType: { in: linking } },
        select: { identityId: true, salesCampaignId: true, keyType: true, keyHash: true },
      });
      for (const r of rows) {
        addKey({ campaignId: r.salesCampaignId, identityId: r.identityId, keyType: r.keyType as MatchKeyType, keyHash: r.keyHash });
        hashFrontier.push({ keyType: r.keyType, keyHash: r.keyHash });
      }
    }
    // Keys link only within the same key type — a PHONE hash never meets a NAVER_MEMBER hash.
    const fresh = new Map<string, { keyType: string; keyHash: string }>();
    for (const h of hashFrontier) {
      const typed = `${h.keyType}:${h.keyHash}`;
      if (!seenHashes.has(typed)) fresh.set(typed, h);
    }
    fresh.forEach((_, typed) => seenHashes.add(typed));
    hashFrontier = [];
    if (fresh.size === 0) break;
    const freshTyped = new Set(fresh.keys());
    const newHashes = [...new Set([...fresh.values()].map((h) => h.keyHash))];
    const legacyHashes = new Set([...fresh.values()].filter((h) => h.keyType === "NAVER_MEMBER_LEGACY").map((h) => h.keyHash));
    // hashes → other identities (and legacy fingerprint rows) carrying them
    identityFrontier = [];
    for (const hashes of chunks(newHashes)) {
      const legacyInChunk = hashes.filter((h) => legacyHashes.has(h));
      const [matches, fingerprints] = await Promise.all([
        prisma.buyerMatchKey.findMany({
          where: { keyHash: { in: hashes }, keyType: { in: linking } },
          select: { identityId: true, salesCampaignId: true, keyType: true, keyHash: true },
        }),
        // Fingerprints hold the legacy member hash only — query them with legacy hashes only.
        legacyInChunk.length === 0
          ? Promise.resolve([])
          : prisma.campaignBuyerFingerprint.findMany({
              where: { buyerHash: { in: legacyInChunk } },
              select: { salesCampaignId: true, buyerHash: true },
            }),
      ]);
      for (const r of matches) {
        if (!freshTyped.has(`${r.keyType}:${r.keyHash}`)) continue;
        addKey({ campaignId: r.salesCampaignId, identityId: r.identityId, keyType: r.keyType as MatchKeyType, keyHash: r.keyHash });
        if (!seenIdentities.has(r.identityId)) {
          seenIdentities.add(r.identityId);
          identityFrontier.push(r.identityId);
        }
      }
      fingerprints.forEach((r) => addKey(fingerprintRow(r)));
    }
    if (identityFrontier.length === 0) break;
  }

  const rows = [...keys.values()];
  const campaignIds = [...new Set(rows.map((r) => r.campaignId).concat(campaignId))];
  const campaignRows = await prisma.salesCampaign.findMany({
    where: { id: { in: campaignIds } },
    select: { id: true, sellerId: true, startDate: true, endDate: true },
  });
  const campaigns = new Map(campaignRows.map((c) => [c.id, { sellerId: c.sellerId, startDate: c.startDate, endDate: c.endDate }]));
  const sellerCampaigns = await prisma.salesCampaign.findMany({
    where: { sellerId: target.sellerId },
    select: {
      id: true,
      startDate: true,
      endDate: true,
      sellerFeeBasisOverride: true,
      sellerMarginRate: true,
      campaignDeals: { select: { sellerMarginRate: true } },
    },
  });
  const sameSeller = {
    eventOf: clusterCampaignEvents(
      sellerCampaigns.map((c) => ({ id: c.id, startMs: c.startDate.getTime(), endMs: endOfDayKstMs(c.endDate) })),
    ),
    excluded: resolveRepurchaseExcludedCampaignIds(sellerCampaigns),
  };
  return computeCampaignRepurchase({ target, campaigns, targetIdentityIds, keys: rows, sameSeller });
}
