import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { normalizeAddress, normalizeName, normalizePhone } from "./normalize";
import { buildMatchKeys, encryptIdentity } from "./match-keys";
import { hashBuyerKey } from "@/lib/buyer-fingerprint";
import { decrypt, isEncrypted } from "@/lib/encryption";

// Synthetic values only (public repo, P0).
const ORIGINAL_KEY = process.env.ENCRYPTION_KEY;
beforeAll(() => {
  process.env.ENCRYPTION_KEY = "test-key-for-buyer-identity-0000";
});
afterAll(() => {
  if (ORIGINAL_KEY === undefined) delete process.env.ENCRYPTION_KEY;
  else process.env.ENCRYPTION_KEY = ORIGINAL_KEY;
});

const keyOf = (keys: { keyType: string; keyHash: string }[], type: string) =>
  keys.find((k) => k.keyType === type)?.keyHash;

describe("normalizePhone", () => {
  it("rejects placeholder numbers whose subscriber part is one repeated digit", () => {
    expect(normalizePhone("010-0000-0000")).toBeNull();
    expect(normalizePhone("010-1111-1111")).toBeNull();
    expect(normalizePhone("02-1111-1111")).toBeNull();
    expect(normalizePhone("010-1111-2222")).toBe("01011112222");
  });

  it("restores the leading 0 Excel drops from numeric phone cells", () => {
    expect(normalizePhone(String(1012345678))).toBe("01012345678");
  });

  it("normalizes format variants of the same mobile number", () => {
    expect(normalizePhone("010-1234-5678")).toBe("01012345678");
    expect(normalizePhone("010 1234 5678")).toBe("01012345678");
    expect(normalizePhone("+82 10-1234-5678")).toBe("01012345678");
    expect(normalizePhone("8201012345678")).toBe("01012345678");
  });
  it("rejects masked, empty and junk numbers", () => {
    expect(normalizePhone("010-****-5678")).toBeNull();
    expect(normalizePhone("")).toBeNull();
    expect(normalizePhone(null)).toBeNull();
    expect(normalizePhone("000-0000-0000")).toBeNull();
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("0504-1234-5678")).toBeNull();
  });
  it("accepts landlines", () => {
    expect(normalizePhone("02-123-4567")).toBe("021234567");
  });
});

describe("normalizeName / normalizeAddress", () => {
  it("strips whitespace in names", () => {
    expect(normalizeName(" 홍 길동 ")).toBe("홍길동");
    expect(normalizeName("  ")).toBeNull();
  });
  it("treats province spelling and parenthesized notes as equal", () => {
    expect(normalizeAddress("서울특별시 강남구 테스트로 1 (테스트동)")).toBe(
      normalizeAddress("서울 강남구 테스트로 1"),
    );
    expect(normalizeAddress("경기도 성남시 예시로 2")).toBe(normalizeAddress("경기 성남시 예시로2"));
    expect(normalizeAddress("")).toBeNull();
  });
});

describe("buildMatchKeys", () => {
  it("gives the same PHONE key regardless of channel formatting", () => {
    const a = buildMatchKeys({ buyerPhone: "010-1234-5678" });
    const b = buildMatchKeys({ buyerPhone: "+82 10 1234 5678" });
    expect(keyOf(a, "PHONE")).toBeDefined();
    expect(keyOf(a, "PHONE")).toBe(keyOf(b, "PHONE"));
  });
  it("uses the recipient phone for PHONE only when the buyer phone is missing", () => {
    const recipientOnly = buildMatchKeys({ recipientPhone: "010-1111-2222" });
    const withBuyer = buildMatchKeys({ buyerPhone: "010-3333-4444", recipientPhone: "010-1111-2222" });
    expect(keyOf(recipientOnly, "PHONE")).toBe(keyOf(buildMatchKeys({ buyerPhone: "01011112222" }), "PHONE"));
    expect(keyOf(withBuyer, "PHONE")).toBe(keyOf(buildMatchKeys({ buyerPhone: "01033334444" }), "PHONE"));
  });
  it("builds no PHONE key for a masked number but still builds NAME_ADDR", () => {
    const keys = buildMatchKeys({
      buyerName: "홍길동",
      buyerPhone: "010-****-5678",
      address: "서울특별시 강남구 테스트로 1",
    });
    expect(keyOf(keys, "PHONE")).toBeUndefined();
    expect(keyOf(keys, "NAME_ADDR")).toBeDefined();
    expect(keyOf(keys, "ADDR")).toBeDefined();
  });
  it("produces different hashes for different key types of the same value", () => {
    const keys = buildMatchKeys({ buyerPhone: "01012345678", naverMember: "01012345678" });
    expect(keyOf(keys, "PHONE")).not.toBe(keyOf(keys, "NAVER_MEMBER"));
  });
  it("keeps the legacy Naver fingerprint hash so old campaigns link", () => {
    const keys = buildMatchKeys({ naverMember: "123456789" });
    expect(keyOf(keys, "NAVER_MEMBER_LEGACY")).toBe(hashBuyerKey("123456789"));
  });
  it("does not leak the raw value in the hash", () => {
    const keys = buildMatchKeys({ buyerPhone: "01012345678" });
    for (const k of keys) expect(k.keyHash).not.toContain("01012345678");
    expect(keyOf(keys, "PHONE")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("encryptIdentity", () => {
  it("encrypts every provided field and leaves missing ones empty", () => {
    const enc = encryptIdentity({ buyerName: "홍길동", buyerPhone: "010-1234-5678", address: "서울 강남구" });
    expect(isEncrypted(enc.buyerNameEnc)).toBe(true);
    expect(decrypt(enc.buyerPhoneEnc)).toBe("010-1234-5678");
    expect(enc.recipientNameEnc).toBe("");
    expect(enc.naverMemberEnc).toBe("");
  });
});
