/**
 * Buyer match keys + identity encryption (pure apart from env key access).
 *
 * keyHash = HMAC-SHA256(secret derived from ENCRYPTION_KEY, `${keyType}:${normalizedValue}`).
 * A plain sha256 with a code-constant pepper (like `buyer-fingerprint.ts`) is NOT enough here:
 * the repo is public, so the pepper is public, and a phone number has only ~10^8 values —
 * such a hash would be reversible by enumeration. NAVER_MEMBER_LEGACY is the one exception:
 * it reproduces the existing fingerprint hash on purpose, so campaigns whose Naver snapshots
 * expired (only `CampaignBuyerFingerprint` remains) still link.
 *
 * Raw identity is kept encrypted (owner decision 2026-12-06, design §4 option ③) so new key
 * types can be computed later from the originals; bump MATCH_KEY_VERSION when rules change.
 */
import { createHmac } from "node:crypto";
import { deriveLabeledSecret, encrypt } from "@/lib/encryption";
import { hashBuyerKey } from "@/lib/buyer-fingerprint";
import { normalizeAddress, normalizeName, normalizePhone } from "./normalize";

export const MATCH_KEY_VERSION = 1;
const MATCH_DERIVATION_LABEL = "wagcrm-buyer-match-v1";

export type MatchKeyType = "PHONE" | "NAME_PHONE" | "NAME_ADDR" | "ADDR" | "NAVER_MEMBER" | "NAVER_MEMBER_LEGACY";

/**
 * Key types that make two identities the same person (design §5.2). ADDR and NAME_PHONE are
 * stored for future rules only — ADDR alone merges family members / one building.
 */
export const LINKING_KEY_TYPES: readonly MatchKeyType[] = ["PHONE", "NAVER_MEMBER", "NAVER_MEMBER_LEGACY", "NAME_ADDR"];

export type IdentityInput = {
  buyerName?: string | null;
  buyerPhone?: string | null;
  recipientName?: string | null;
  recipientPhone?: string | null;
  address?: string | null;
  zipCode?: string | null;
  naverMember?: string | null;
};

export type MatchKey = { keyType: MatchKeyType; keyHash: string };

export type EncryptedIdentity = {
  buyerNameEnc: string;
  buyerPhoneEnc: string;
  recipientNameEnc: string;
  recipientPhoneEnc: string;
  addressEnc: string;
  zipCodeEnc: string;
  naverMemberEnc: string;
};

function hmac(secret: Buffer, keyType: MatchKeyType, value: string): string {
  return createHmac("sha256", secret).update(`${keyType}:${value}`).digest("hex");
}

export function buildMatchKeys(input: IdentityInput): MatchKey[] {
  const secret = deriveLabeledSecret(MATCH_DERIVATION_LABEL);
  // The buyer phone identifies the purchaser; the recipient phone may be a gift recipient,
  // so it stands in only when the file has no buyer phone (design §5.2).
  const phone = normalizePhone(input.buyerPhone) ?? normalizePhone(input.recipientPhone);
  const name = normalizeName(input.buyerName) ?? normalizeName(input.recipientName);
  const address = normalizeAddress(input.address);
  const member = input.naverMember ? String(input.naverMember).trim() : "";

  const keys: MatchKey[] = [];
  const push = (keyType: MatchKeyType, value: string | null) => {
    if (value) keys.push({ keyType, keyHash: hmac(secret, keyType, value) });
  };
  push("PHONE", phone);
  push("NAME_PHONE", name && phone ? `${name}|${phone}` : null);
  push("NAME_ADDR", name && address ? `${name}|${address}` : null);
  push("ADDR", address);
  push("NAVER_MEMBER", member || null);
  if (member) keys.push({ keyType: "NAVER_MEMBER_LEGACY", keyHash: hashBuyerKey(member) });
  return keys;
}

export function encryptIdentity(input: IdentityInput): EncryptedIdentity {
  const enc = (value: string | null | undefined) => (value ? encrypt(String(value).trim()) : "");
  return {
    buyerNameEnc: enc(input.buyerName),
    buyerPhoneEnc: enc(input.buyerPhone),
    recipientNameEnc: enc(input.recipientName),
    recipientPhoneEnc: enc(input.recipientPhone),
    addressEnc: enc(input.address),
    zipCodeEnc: enc(input.zipCode),
    naverMemberEnc: enc(input.naverMember),
  };
}
