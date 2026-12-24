import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({
  dealExists: vi.fn(),
  create: vi.fn(),
  remove: vi.fn(),
  linkOfficialMall: vi.fn(),
  saveOfficial: vi.fn(),
  unlinkOfficialMall: vi.fn(),
}));
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api-auth", () => ({ requireAuth: () => auth() }));
vi.mock("@/repositories/channelPriceRecordRepository", () => ({ channelPriceRecordRepository: repo }));

import * as prices from "./route";
import * as mall from "../official-mall/route";

const request = (method: string, body: unknown) => new Request("http://localhost/x", { method, body: JSON.stringify(body) });
const MALL_URL = "https://www.nutrione.co.kr/item/dtl/1";

describe("채널 가격·공식몰 연결 API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.spyOn(console, "error").mockImplementation(() => {});
    auth.mockResolvedValue({ authenticated: true });
    repo.dealExists.mockImplementation(async (id: string) => id === "deal");
    repo.remove.mockResolvedValue(1);
  });

  it("로그인하지 않으면 모든 요청을 막는다", async () => {
    auth.mockResolvedValue({ authenticated: false, response: new Response(null, { status: 401 }) });
    for (const handler of [prices.GET, prices.POST, prices.DELETE, mall.PUT, mall.DELETE]) {
      expect((await handler(request("POST", { dealId: "deal" }))).status).toBe(401);
    }
    expect(repo.create).not.toHaveBeenCalled();
  });

  it("값이 틀리거나 판매 조건이 없으면 저장하지 않는다", async () => {
    expect((await prices.POST(request("POST", { dealId: "deal", channel: "coupang" }))).status).toBe(400);
    expect((await prices.POST(request("POST", { dealId: "none", channel: "coupang", price: 1000 }))).status).toBe(404);
    expect(repo.create).not.toHaveBeenCalled();
    expect((await prices.POST(request("POST", { dealId: "deal", channel: "coupang", price: 1000 }))).status).toBe(200);
    expect(repo.create).toHaveBeenCalledWith("deal", expect.objectContaining({ price: 1000, shippingFee: null }));
  });

  it("공식몰 화면을 읽지 못하면 연결하지 않는다", async () => {
    const fetchMock = vi.fn(async () => new Response("", { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    expect((await mall.PUT(request("PUT", { dealId: "deal", url: "https://example.com/item/dtl/1" }))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    const res = await mall.PUT(request("PUT", { dealId: "deal", url: MALL_URL }));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain("403");
    expect(repo.linkOfficialMall).not.toHaveBeenCalled();
  });

  it("읽은 상품명과 가격을 돌려주고 연결한다", async () => {
    const product = { "@type": "Product", sku: "1", name: "가상 상품", offers: { price: "9900", availability: "https://schema.org/InStock" } };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(`<script type="application/ld+json">${JSON.stringify(product)}</script>`)));
    const res = await mall.PUT(request("PUT", { dealId: "deal", url: MALL_URL }));
    expect(await res.json()).toEqual({ product: { name: "가상 상품", price: 9900, shippingFee: null } });
    expect(repo.linkOfficialMall).toHaveBeenCalledWith("deal", MALL_URL);
    expect(repo.saveOfficial).toHaveBeenCalledOnce();
  });
});
