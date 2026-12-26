import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SALES_CHANNELS,
  compareChannelPrice,
  isFreshChannelPrice,
  latestPerSeller,
  parseChannelPriceInput,
} from "../channel-prices";
import { fetchOfficialMallProduct, normalizeOfficialMallUrl, parseOfficialMallProduct } from "../official-mall";

const repo = vi.hoisted(() => ({ findOfficialMallTargets: vi.fn(), saveOfficial: vi.fn() }));
vi.mock("@/repositories/channelPriceRecordRepository", () => ({ channelPriceRecordRepository: repo }));
import { checkOfficialMallPrices } from "../official-mall-check";

const URL_A = "https://www.nutrione.co.kr/item/dtl/1000000001";
const RULE = "<p>배송비 <b>3,000원</b> (30,000원 이상 구매 시 무료배송)</p>";

function page({ price = "50000", sku = "1000000001", availability = "https://schema.org/InStock", extra = RULE } = {}) {
  const product = { "@type": "Product", sku, name: "가상 상품 2박스", offers: { "@type": "Offer", price, availability } };
  return `<script type="application/ld+json">{"@type":"Organization"}</script>
    <script type="application/ld+json">${JSON.stringify(product)}</script>
    <div class="benefit"><span class="final">41,000</span><span class="label">회원 혜택가</span></div>${extra}`;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("채널 가격 비교", () => {
  it("배송비를 더해 비교하고, 배송비를 모르면 더 싸다고 확정하지 않는다", () => {
    expect(compareChannelPrice({ price: 9_000, shippingFee: 500 }, 10_000)).toBe("VIOLATED");
    expect(compareChannelPrice({ price: 9_000, shippingFee: 3_000 }, 10_000)).toBe("OK");
    expect(compareChannelPrice({ price: 10_000, shippingFee: 0 }, 10_000)).toBe("TIE");
    expect(compareChannelPrice({ price: 9_000, shippingFee: null }, 10_000)).toBe("REVIEW");
    expect(compareChannelPrice({ price: 10_000, shippingFee: null }, 10_000)).toBe("REVIEW");
    expect(compareChannelPrice({ price: 12_000, shippingFee: null }, 10_000)).toBe("OK");
    expect(compareChannelPrice({ price: 12_000, shippingFee: 0 }, 0)).toBe("NO_DATA");
  });

  it("7일이 지난 기록은 최신으로 보지 않는다", () => {
    const now = Date.parse("2026-12-24T00:00:00Z");
    expect(isFreshChannelPrice({ source: "MANUAL", observedAt: "2026-12-17T00:00:00Z" }, now)).toBe(true);
    expect(isFreshChannelPrice({ source: "OFFICIAL", observedAt: "2026-12-21T00:00:00Z" }, now)).toBe(false);
    expect(isFreshChannelPrice({ source: "MANUAL", observedAt: "2026-12-16T23:59:59Z" }, now)).toBe(false);
  });

  it("같은 채널·판매처는 최신 한 건만 남긴다", () => {
    const rows = [
      { id: 1, channel: "coupang", source: "MANUAL", mall: "가", url: null },
      { id: 2, channel: "coupang", source: "MANUAL", mall: "나", url: null },
      { id: 3, channel: "coupang", source: "MANUAL", mall: "가", url: "https://a" },
      { id: 4, channel: "11st", source: "MANUAL", mall: null, url: "https://a" },
      { id: 5, channel: "11st", source: "MANUAL", mall: null, url: "https://b" },
      { id: 6, channel: "nutrione", source: "MANUAL", mall: null, url: null },
      { id: 7, channel: "nutrione", source: "OFFICIAL", mall: null, url: "https://a" },
      { id: 8, channel: "nutrione", source: "OFFICIAL", mall: null, url: "https://b" },
    ];
    expect(latestPerSeller(rows).map((r) => r.id)).toEqual([1, 2, 4, 5, 6, 7]);
  });

  it("검색 주소에 검색어를 안전하게 넣는다", () => {
    for (const channel of SALES_CHANNELS) {
      if (!channel.searchUrl) continue;
      const url = new URL(channel.searchUrl("오메가3 & 6박스"));
      expect(url.protocol).toBe("https:");
      expect([...url.searchParams.values()]).toContain("오메가3 & 6박스");
    }
  });

  it("입력값을 검사하고 배송비 빈칸과 0을 구분한다", () => {
    const base = { channel: "coupang", price: 12_900 };
    expect(parseChannelPriceInput(base)).toEqual({
      input: { channel: "coupang", mall: null, price: 12_900, shippingFee: null, url: null },
    });
    expect(parseChannelPriceInput({ ...base, shippingFee: 0 })).toMatchObject({ input: { shippingFee: 0 } });
    for (const bad of [
      { ...base, channel: "toString" },
      { ...base, price: 0 },
      { ...base, price: 1.5 },
      { ...base, shippingFee: -1 },
      { ...base, url: "javascript:alert(1)" },
      null,
    ]) {
      expect(parseChannelPriceInput(bad)).toHaveProperty("error");
    }
  });
});

describe("뉴트리원 공식몰", () => {
  it("상품 상세 주소만 받는다", () => {
    expect(normalizeOfficialMallUrl("https://nutrione.co.kr/item/dtl/1000000001?utm=x#a")).toBe(URL_A);
    for (const bad of [
      "http://www.nutrione.co.kr/item/dtl/1",
      "https://www.nutrione.co.kr/search/search?query=a",
      "https://www.nutrione.co.kr.example.com/item/dtl/1",
      "https://www.nutrione.co.kr:8443/item/dtl/1",
      "https://127.0.0.1/item/dtl/1",
      "",
      null,
    ]) {
      expect(normalizeOfficialMallUrl(bad)).toBeNull();
    }
  });

  it("회원 혜택가가 아니라 일반 판매가를 읽고 배송비 기준을 적용한다", () => {
    expect(parseOfficialMallProduct(page(), URL_A)).toEqual({ name: "가상 상품 2박스", price: 50_000, shippingFee: 0 });
    expect(parseOfficialMallProduct(page({ price: "20000" }), URL_A).shippingFee).toBe(3_000);
    expect(parseOfficialMallProduct(page({ extra: "" }), URL_A).shippingFee).toBeNull();
  });

  it("판매 중이 아니거나 다른 상품이거나 가격이 없으면 실패한다", () => {
    expect(() => parseOfficialMallProduct(page({ availability: "https://schema.org/OutOfStock" }), URL_A)).toThrow("판매 중");
    expect(() => parseOfficialMallProduct(page({ sku: "9" }), URL_A)).toThrow("다른 상품");
    expect(() => parseOfficialMallProduct(page({ price: "" }), URL_A)).toThrow("가격");
    expect(() => parseOfficialMallProduct("<html></html>", URL_A)).toThrow("가격");
  });

  it("다른 곳으로 보내는 응답은 따라가지 않는다", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/" } }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchOfficialMallProduct(URL_A)).rejects.toThrow("302");
    expect(fetchMock).toHaveBeenCalledWith(URL_A, expect.objectContaining({ redirect: "manual" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("같은 상품은 한 번만 읽고, 한 상품의 실패가 나머지를 막지 않는다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const URL_B = "https://www.nutrione.co.kr/item/dtl/2";
    repo.findOfficialMallTargets.mockResolvedValue([
      { dealId: "b", url: URL_B },
      { dealId: "a1", url: URL_A },
      { dealId: "a2", url: URL_A },
    ]);
    const fetchMock = vi.fn(async (url: string) => (url === URL_B ? new Response("", { status: 500 }) : new Response(page())));
    vi.stubGlobal("fetch", fetchMock);
    expect(await checkOfficialMallPrices(Date.now() + 60_000, 0)).toEqual({ total: 3, saved: 2, failed: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(repo.saveOfficial.mock.calls.map((call) => call[0])).toEqual(["a1", "a2"]);
  });

  it("대상 조회가 실패해도 던지지 않고, 시간이 지났으면 읽지 않는다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    repo.findOfficialMallTargets.mockRejectedValueOnce(new Error("db"));
    expect((await checkOfficialMallPrices(Date.now() + 1_000, 0)).failed).toBe(1);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    repo.findOfficialMallTargets.mockResolvedValueOnce([{ dealId: "a", url: URL_A }]);
    expect((await checkOfficialMallPrices(Date.now() - 1, 0)).failed).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
