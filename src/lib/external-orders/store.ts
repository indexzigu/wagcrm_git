/**
 * Brand order upload persistence. One upload replaces the campaign's previous upload
 * (owner decision 2026-12-06: one file = one campaign), so re-uploading the same file
 * never doubles orders. Identity is encrypted and only match-key hashes are queryable.
 *
 * ⛔ Never writes SalesCampaign.quantity / actualSales / settlementSales or CampaignDeal —
 * settlement figures keep their existing source (design §2 failure conditions).
 */
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { getPrisma } from "@/lib/prisma";
import { buildMatchKeys, encryptIdentity, MATCH_KEY_VERSION } from "@/lib/buyer-identity/match-keys";
import { kstDateKey, type ParsedOrderLine } from "./parse-order-sheet";

export const UPLOAD_SOURCE = "UPLOAD";
const TX_TIMEOUT_MS = 60_000;

export type ExternalOrderSummary = {
  uploadedAt: string;
  rows: number;
  orders: number;
  quantity: number;
  amount: number;
  excludedRows: number;
  dateFrom: string;
  dateTo: string;
  basis: "buyer" | "recipient" | "none";
};

export async function replaceCampaignExternalOrders(
  campaignId: string,
  lines: ParsedOrderLine[],
): Promise<{ uploadId: string; lines: number }> {
  const prisma = getPrisma();
  const uploadId = randomUUID();
  const identities: Prisma.BuyerIdentityCreateManyInput[] = [];
  const keys: Prisma.BuyerMatchKeyCreateManyInput[] = [];
  const orderLines: Prisma.ExternalOrderLineCreateManyInput[] = [];
  for (const line of lines) {
    // Cancelled/returned lines stay as order rows (excluded from metrics) but get no buyer
    // identity — the same rule the Naver sweep applies via INVALID_ORDER_STATUSES.
    const identityId = line.excluded ? null : randomUUID();
    if (identityId) {
      identities.push({
        id: identityId,
        source: UPLOAD_SOURCE,
        originRef: `${campaignId}:${line.lineKey}`,
        salesCampaignId: campaignId,
        orderedAt: line.orderedAt,
        ...encryptIdentity(line.identity),
      });
      for (const key of buildMatchKeys(line.identity)) {
        keys.push({ identityId, salesCampaignId: campaignId, keyVersion: MATCH_KEY_VERSION, ...key });
      }
    }
    orderLines.push({
      salesCampaignId: campaignId,
      uploadId,
      orderKey: line.orderKey,
      lineKey: line.lineKey,
      orderedAt: line.orderedAt,
      optionLabel: line.optionLabel,
      quantity: line.quantity,
      amount: line.amount,
      rawStatus: line.rawStatus,
      excluded: line.excluded,
      identityId,
    });
  }

  await prisma.$transaction(
    async (tx) => {
      await tx.externalOrderLine.deleteMany({ where: { salesCampaignId: campaignId } });
      // Match keys cascade from their identity.
      await tx.buyerIdentity.deleteMany({ where: { salesCampaignId: campaignId, source: UPLOAD_SOURCE } });
      await tx.buyerIdentity.createMany({ data: identities });
      if (keys.length > 0) await tx.buyerMatchKey.createMany({ data: keys });
      await tx.externalOrderLine.createMany({ data: orderLines });
    },
    { timeout: TX_TIMEOUT_MS },
  );
  return { uploadId, lines: orderLines.length };
}

export async function getExternalOrderSummary(campaignId: string): Promise<ExternalOrderSummary | null> {
  const prisma = getPrisma();
  const lines = await prisma.externalOrderLine.findMany({
    where: { salesCampaignId: campaignId },
    select: { orderKey: true, orderedAt: true, quantity: true, amount: true, excluded: true, createdAt: true },
  });
  if (lines.length === 0) return null;
  // Basis is read from which key the identities produced, not from decrypted values.
  const [buyerPhones, anyPhoneKeys] = await Promise.all([
    prisma.buyerIdentity.count({ where: { salesCampaignId: campaignId, source: UPLOAD_SOURCE, NOT: { buyerPhoneEnc: "" } } }),
    prisma.buyerMatchKey.count({ where: { salesCampaignId: campaignId, keyType: "PHONE", identity: { source: UPLOAD_SOURCE } } }),
  ]);
  const valid = lines.filter((l) => !l.excluded);
  const dates = lines.map((l) => kstDateKey(l.orderedAt)).sort();
  const basis = anyPhoneKeys === 0 ? "none" : buyerPhones > 0 ? "buyer" : "recipient";
  return {
    uploadedAt: lines.reduce((max, l) => (l.createdAt > max ? l.createdAt : max), lines[0].createdAt).toISOString(),
    rows: lines.length,
    orders: new Set(valid.map((l) => l.orderKey)).size,
    quantity: valid.reduce((sum, l) => sum + l.quantity, 0),
    amount: valid.reduce((sum, l) => sum + Number(l.amount ?? 0), 0),
    excludedRows: lines.length - valid.length,
    dateFrom: dates[0],
    dateTo: dates[dates.length - 1],
    basis,
  };
}

