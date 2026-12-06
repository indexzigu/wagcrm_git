import { describe, expect, it } from "vitest";
import { computeCampaignRepurchase, type RepurchaseKeyRow } from "./campaign-repurchase";

const d = (iso: string) => new Date(iso);
const campaigns = new Map([
  ["target", { sellerId: "s1", startDate: d("2026-09-01"), endDate: d("2026-09-10") }],
  ["old-same", { sellerId: "s1", startDate: d("2026-06-01"), endDate: d("2026-06-10") }],
  ["old-other", { sellerId: "s2", startDate: d("2026-07-01"), endDate: d("2026-07-10") }],
  ["overlap", { sellerId: "s2", startDate: d("2026-08-28"), endDate: d("2026-09-05") }],
  ["later", { sellerId: "s1", startDate: d("2026-10-01"), endDate: d("2026-10-10") }],
]);
const k = (campaignId: string, identityId: string, keyType: RepurchaseKeyRow["keyType"], keyHash: string): RepurchaseKeyRow => ({
  campaignId,
  identityId,
  keyType,
  keyHash,
});

describe("computeCampaignRepurchase", () => {
  it("links a brand-mall buyer to an earlier Naver order through the phone key", () => {
    const res = computeCampaignRepurchase({
      target: { id: "target", sellerId: "s1", startDate: d("2026-09-01") },
      campaigns,
      targetIdentityIds: ["t1", "t2"],
      keys: [k("target", "t1", "PHONE", "p1"), k("old-other", "n1", "PHONE", "p1"), k("target", "t2", "PHONE", "p2")],
    });
    expect(res).toEqual({ buyers: 2, returningAll: 1, returningSameSeller: 0 });
  });

  it("counts same-seller returners separately and ignores overlapping or later campaigns", () => {
    const res = computeCampaignRepurchase({
      target: { id: "target", sellerId: "s1", startDate: d("2026-09-01") },
      campaigns,
      targetIdentityIds: ["t1", "t2", "t3"],
      keys: [
        k("target", "t1", "NAME_ADDR", "a1"),
        k("old-same", "o1", "NAME_ADDR", "a1"),
        k("target", "t2", "PHONE", "p2"),
        k("overlap", "x1", "PHONE", "p2"),
        k("target", "t3", "PHONE", "p3"),
        k("later", "l1", "PHONE", "p3"),
      ],
    });
    expect(res).toEqual({ buyers: 3, returningAll: 1, returningSameSeller: 1 });
  });

  it("counts one person once even with several orders, and follows chains across key types", () => {
    const res = computeCampaignRepurchase({
      target: { id: "target", sellerId: "s1", startDate: d("2026-09-01") },
      campaigns,
      targetIdentityIds: ["t1", "t2"],
      keys: [
        k("target", "t1", "PHONE", "p1"),
        k("target", "t2", "PHONE", "p1"),
        // t1's phone matches a Naver identity whose member key matches a legacy fingerprint row
        k("later", "n1", "PHONE", "p1"),
        k("later", "n1", "NAVER_MEMBER_LEGACY", "m1"),
        k("old-same", "fp:old-same:m1", "NAVER_MEMBER_LEGACY", "m1"),
      ],
    });
    expect(res).toEqual({ buyers: 1, returningAll: 1, returningSameSeller: 1 });
  });

  it("does not link through a hash of a different key type", () => {
    const res = computeCampaignRepurchase({
      target: { id: "target", sellerId: "s1", startDate: d("2026-09-01") },
      campaigns,
      targetIdentityIds: ["t1"],
      keys: [k("target", "t1", "PHONE", "same"), k("old-same", "o1", "NAVER_MEMBER", "same")],
    });
    expect(res.returningAll).toBe(0);
  });
});

describe("computeCampaignRepurchase — same-seller rule (design §9)", () => {
  const target = { id: "target", sellerId: "s1", startDate: d("2026-09-01") };
  const keys = [k("target", "t1", "PHONE", "p1"), k("old-same", "o1", "PHONE", "p1")];

  it("leaves out manual-fee-basis campaigns from the same-seller value only", () => {
    const res = computeCampaignRepurchase({
      target,
      campaigns,
      targetIdentityIds: ["t1"],
      keys,
      sameSeller: { eventOf: new Map([["old-same", 0], ["target", 1]]), excluded: new Set(["old-same"]) },
    });
    expect(res).toEqual({ buyers: 1, returningAll: 1, returningSameSeller: 0 });
  });

  it("does not count a seller campaign chained into the target's overlap event", () => {
    const res = computeCampaignRepurchase({
      target,
      campaigns,
      targetIdentityIds: ["t1"],
      keys,
      sameSeller: { eventOf: new Map([["old-same", 1], ["target", 1]]), excluded: new Set() },
    });
    expect(res).toEqual({ buyers: 1, returningAll: 1, returningSameSeller: 0 });
  });
});
