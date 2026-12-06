/**
 * Naver buyer identity sweep — gives Naver orders the same encrypted identity + match keys
 * as uploaded brand orders, so one buyer can be matched across channels (design 2026-12-06 §5.4).
 *
 * Runs beside `sweepBuyerFingerprints` in the naver-order-sync cron (same attribution, same
 * snapshot days). Idempotent: an order (productOrderId) already stored is skipped, so the
 * 15-minute cron re-covering a date is harmless. Snapshots are kept ~30 days, so history before
 * the first run cannot be recovered — older Naver campaigns link through NAVER_MEMBER_LEGACY
 * keys against `CampaignBuyerFingerprint` instead (campaign-repurchase.ts).
 *
 * ⛔ PII: reads raw orderer/shipping fields from the snapshot blob only to encrypt them.
 * Never log them; failures are counted, not described.
 */
import { getPrisma } from "@/lib/prisma";
import { INVALID_ORDER_STATUSES } from "@/lib/order-converter/group-orders";
import { attributeOrders, type PulseOrderLike, type PulseSalesCampaignSource } from "@/lib/mobile-pulse-data";
import { loadSweepInputs } from "@/lib/cross-campaign-repurchase";
import { buildMatchKeys, encryptIdentity, MATCH_KEY_VERSION, type IdentityInput } from "./match-keys";

export const NAVER_SOURCE = "NAVER";
const LOOKUP_CHUNK = 1000;

/** Raw fields the snapshot keeps on each flattened order (order + productOrder spread). */
type NaverIdentityOrder = PulseOrderLike & {
  ordererName?: string | null;
  ordererTel?: string | null;
  shippingAddress?: {
    name?: string | null;
    tel1?: string | null;
    baseAddress?: string | null;
    detailedAddress?: string | null;
    zipCode?: string | null;
  } | null;
};

export type NaverIdentityCandidate = {
  campaignId: string;
  productOrderId: string;
  orderedAt: Date;
  identity: IdentityInput;
};

/** Pure: attribute valid snapshot orders to campaigns and extract identity input. */
export function collectNaverIdentityCandidates(
  sources: PulseSalesCampaignSource[],
  orders: PulseOrderLike[],
): NaverIdentityCandidate[] {
  const byProductOrder = new Map<string, NaverIdentityCandidate>();
  attributeOrders(sources, orders, (raw, targetSc) => {
    const order = raw as NaverIdentityOrder;
    if (INVALID_ORDER_STATUSES.includes(order.productOrderStatus ?? "")) return;
    const productOrderId = order.productOrderId ? String(order.productOrderId) : "";
    if (!productOrderId || byProductOrder.has(productOrderId)) return;
    const when = new Date(order.paymentDate ?? order.orderDate ?? order.orderCreateDate ?? Date.now());
    const ship = order.shippingAddress ?? {};
    byProductOrder.set(productOrderId, {
      campaignId: targetSc.id,
      productOrderId,
      orderedAt: Number.isNaN(when.getTime()) ? new Date() : when,
      identity: {
        buyerName: order.ordererName ?? undefined,
        buyerPhone: order.ordererTel ?? undefined,
        recipientName: ship.name ?? undefined,
        recipientPhone: ship.tel1 ?? undefined,
        address: [ship.baseAddress, ship.detailedAddress].filter(Boolean).join(" ") || undefined,
        zipCode: ship.zipCode ?? undefined,
        naverMember: order.ordererNo ? String(order.ordererNo) : undefined,
      },
    });
  });
  return [...byProductOrder.values()];
}

/**
 * Pure: product orders that a snapshot shows as cancelled/returned. PAYMENT_WAITING is invalid for
 * metrics but not terminal (it may still be paid), so it is not a reason to delete an identity.
 */
export function collectCancelledProductOrderIds(
  sources: PulseSalesCampaignSource[],
  orders: PulseOrderLike[],
): Set<string> {
  const cancelled = new Set<string>();
  attributeOrders(sources, orders, (raw) => {
    const order = raw as NaverIdentityOrder;
    const status = order.productOrderStatus ?? "";
    if (order.productOrderId && status !== "PAYMENT_WAITING" && INVALID_ORDER_STATUSES.includes(status)) {
      cancelled.add(String(order.productOrderId));
    }
  });
  return cancelled;
}

export async function sweepNaverBuyerIdentities(dateKeys?: string[]): Promise<{ identities: number; keys: number; removed: number }> {
  const prisma = getPrisma();
  const { sources, orders } = await loadSweepInputs(dateKeys);
  if (sources.length === 0 || orders.length === 0) return { identities: 0, keys: 0, removed: 0 };
  // Orders cancelled after an earlier sweep stored them: drop those identities (keys cascade)
  // so the repurchase metric counts only orders that stood.
  const cancelled = [...collectCancelledProductOrderIds(sources, orders)];
  let removed = 0;
  for (let i = 0; i < cancelled.length; i += LOOKUP_CHUNK) {
    const result = await prisma.buyerIdentity.deleteMany({
      where: { source: NAVER_SOURCE, originRef: { in: cancelled.slice(i, i + LOOKUP_CHUNK) } },
    });
    removed += result.count;
  }
  const cancelledSet = new Set(cancelled);
  const candidates = collectNaverIdentityCandidates(sources, orders).filter((c) => !cancelledSet.has(c.productOrderId));

  const existing = new Set<string>();
  for (let i = 0; i < candidates.length; i += LOOKUP_CHUNK) {
    const refs = candidates.slice(i, i + LOOKUP_CHUNK).map((c) => c.productOrderId);
    const rows = await prisma.buyerIdentity.findMany({
      where: { source: NAVER_SOURCE, originRef: { in: refs } },
      select: { originRef: true },
    });
    for (const row of rows) existing.add(row.originRef);
  }
  const fresh = candidates.filter((c) => !existing.has(c.productOrderId));
  if (fresh.length === 0) return { identities: 0, keys: 0, removed };

  let identities = 0;
  let keys = 0;
  for (const candidate of fresh) {
    const created = await prisma.buyerIdentity.create({
      data: {
        source: NAVER_SOURCE,
        originRef: candidate.productOrderId,
        salesCampaignId: candidate.campaignId,
        orderedAt: candidate.orderedAt,
        ...encryptIdentity(candidate.identity),
        matchKeys: {
          create: buildMatchKeys(candidate.identity).map((key) => ({
            ...key,
            salesCampaignId: candidate.campaignId,
            keyVersion: MATCH_KEY_VERSION,
          })),
        },
      },
      select: { _count: { select: { matchKeys: true } } },
    });
    identities += 1;
    keys += created._count.matchKeys;
  }
  return { identities, keys, removed };
}
