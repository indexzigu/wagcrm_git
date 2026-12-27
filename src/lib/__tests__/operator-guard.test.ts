import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createGroup } from "@/app/api/campaign-groups/route";
import { DELETE as dissolve, PATCH as editGroup } from "@/app/api/campaign-groups/[id]/route";
import { PATCH as relinkCampaign } from "@/app/api/links/campaign/[campaignId]/route";
import { DELETE as unlinkDeal, PATCH as relinkDeal } from "@/app/api/links/deal/[dealId]/route";
import { POST as uploadLicense } from "@/app/api/partners/[id]/business-info/route";
import { DELETE as unlinkSeller, POST as linkSeller } from "@/app/api/links/seller-partner/route";
import { POST as createCampaign } from "@/app/api/campaigns/route";

/** 열려 있는 라우트가 정산이 끝난 캠페인과 적힌 계좌를 우회로로 바꾸지 못하는지 — 서비스에 닿기 전에 403 이어야 한다. */
const service = vi.fn();
const sellerUpdate = vi.fn();
const context = { userId: "u2", email: "staff@example.com", role: "operator" };

vi.mock("@/lib/api-auth", () => ({ requireAuth: async () => ({ authenticated: true, context }) }));
vi.mock("@/lib/auth-context", () => ({ getAuthContext: async () => context }));
vi.mock("@/lib/google-calendar-sync", () => ({}));
vi.mock("@/services/partnerService", () => ({ PartnerService: { parseBusinessCardOcr: () => service() } }));
vi.mock("@/lib/link-manager", () => ({
  changeCampaignDeal: () => service(),
  changeDealPartner: () => service(),
  unlinkDealFromPartner: () => service(),
}));
vi.mock("@/services/campaignService", () => ({ campaignService: { createCampaign: () => service() } }));
vi.mock("@/services/campaignGroupService", () => ({
  CampaignGroupError: class extends Error {},
  campaignGroupService: { createGroup: () => service(), addMembers: () => service(), removeMembers: () => service(), dissolveGroup: () => service() },
}));
vi.mock("@/lib/prisma", () => ({
  getPrisma: () => ({
    salesCampaign: { findMany: async () => [{ status: "COMPLETED", group: null }], findUnique: async () => ({ status: "COMPLETED" }), findFirst: async () => ({ id: "c1" }) },
    partner: { findUnique: async () => ({ bankAccount: null, businessNumber: null }) },
    deal: { findUnique: async () => ({ partnerId: "p1", campaigns: [] }) },
    seller: { findFirst: async () => null, findUnique: async () => ({ id: "s1", agencyId: "p1", accountNumber: null, agency: { bankAccount: "가상은행 1" }, campaigns: [] }), update: sellerUpdate },
  }),
}));

const request = (method: string, body?: unknown) =>
  new Request("http://localhost/api", { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }) as never;
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });

beforeEach(() => {
  service.mockReset();
  sellerUpdate.mockReset();
});

describe("operator 우회로", () => {
  it.each([
    ["그룹 만들기", () => createGroup(request("POST", { campaignIds: ["c1", "c2"] }))],
    ["그룹에 넣기", () => editGroup(request("PATCH", { addCampaignIds: ["c3"] }), params({ id: "g1" }))],
    ["그룹에서 빼기", () => editGroup(request("PATCH", { removeCampaignIds: ["c1"] }), params({ id: "g1" }))],
    ["그룹 해체", () => dissolve(request("DELETE"), params({ id: "g1" }))],
    ["판매 조건 바꾸기", () => relinkCampaign(request("PATCH", { dealId: "d2" }), params({ campaignId: "c1" }))],
    ["사업자등록증 올리기", () => uploadLicense(request("POST", { fileBase64: "x", mimeType: "image/png" }), params({ id: "p1" }))],
    ["판매 조건의 거래처 바꾸기", () => relinkDeal(request("PATCH", { partnerId: "p2" }), params({ dealId: "d1" }))],
    ["판매 조건의 거래처 떼기", () => unlinkDeal(request("DELETE"), params({ dealId: "d1" }))],
    ["셀러 거래처 바꾸기", () => linkSeller(request("POST", { sellerId: "s1", partnerId: "p2" }))],
    ["셀러 거래처 떼기", () => unlinkSeller(request("DELETE", { sellerId: "s1" }))],
    [
      "정산 완료로 만들기",
      () =>
        createCampaign(
          request("POST", {
            dealId: "d1", sellerId: "s1", startDate: "2026-03-01", endDate: "2026-03-05", salesChannel: "OWN_MALL",
            baseNaverLink: "https://example.com", status: "COMPLETED",
          }),
        ),
    ],
  ])("%s 는 403 이다", async (_name, call) => {
    const response = await call();
    expect(response.status).toBe(403);
    expect((await response.json()).error).toMatch(/관리자만/);
    expect(service).not.toHaveBeenCalled();
    expect(sellerUpdate).not.toHaveBeenCalled();
  });
});
