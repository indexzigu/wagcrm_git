// 뉴트리원 공식몰 상품 화면에서 일반 판매가를 읽는다 — 서버 전용.
//
// - 오너가 연결한 상품 상세 주소만 읽는다. 검색 경로(/search)는 robots.txt 가 금지한다(2026-12-24 확인).
// - 가격은 상품 구조화 데이터(JSON-LD)의 offers.price 만 쓴다. 화면에 크게 보이는 「회원 혜택가」는
//   신규 가입 쿠폰까지 적용한 값이라 누구나 사는 가격이 아니다.
// - 상품 설명·사진은 저장하지 않는다(이용약관의 지적재산권 조항).
const HOSTS = new Set(["www.nutrione.co.kr", "nutrione.co.kr"]);
const FETCH_TIMEOUT_MS = 8_000;

export type OfficialMallProduct = { name: string; price: number; shippingFee: number | null };

/** 상품 상세 주소만 받아 표준 주소로 바꾼다. 그 밖의 주소는 null. */
export function normalizeOfficialMallUrl(value: unknown): string | null {
  if (typeof value !== "string" || !URL.canParse(value.trim())) return null;
  const url = new URL(value.trim());
  const id = /^\/item\/dtl\/(\d+)\/?$/.exec(url.pathname)?.[1];
  return url.protocol === "https:" && HOSTS.has(url.hostname) && !url.port && id
    ? `https://www.nutrione.co.kr/item/dtl/${id}`
    : null;
}

type JsonLdProduct = { "@type"?: unknown; sku?: unknown; name?: unknown; offers?: unknown };

function findProduct(html: string): JsonLdProduct | null {
  for (const match of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try {
      data = JSON.parse(match[1]);
    } catch {
      continue;
    }
    const found = (Array.isArray(data) ? data : [data]).find(
      (entry): entry is JsonLdProduct => (entry as JsonLdProduct | null)?.["@type"] === "Product",
    );
    if (found) return found;
  }
  return null;
}

/** 「배송비 3,000원 (30,000원 이상 구매 시 무료배송)」 안내로 배송비를 정한다. 문구가 다르면 모름(null). */
function readShippingFee(html: string, price: number): number | null {
  const text = html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
  const rule = /배송비\s*([\d,]+)\s*원\s*\(\s*([\d,]+)\s*원 이상 구매 ?시 무료 ?배송/.exec(text);
  if (!rule) return null;
  const [fee, freeFrom] = [rule[1], rule[2]].map((n) => Number(n.replaceAll(",", "")));
  return price >= freeFrom ? 0 : fee;
}

/** 읽을 수 없거나 판매 중이 아니면 오너에게 보일 문구로 던진다. */
export function parseOfficialMallProduct(html: string, url: string): OfficialMallProduct {
  const product = findProduct(html);
  const offer = (Array.isArray(product?.offers) ? product.offers[0] : product?.offers) as
    | { price?: unknown; availability?: unknown }
    | undefined;
  const price = Number(offer?.price);
  if (!product || typeof product.name !== "string" || !Number.isInteger(price) || price <= 0) {
    throw new Error("공식몰 화면에서 가격을 찾지 못했습니다.");
  }
  if (product.sku != null && String(product.sku) !== url.split("/").pop()) {
    throw new Error("연결한 상품과 다른 상품 화면이 열렸습니다.");
  }
  if (typeof offer?.availability !== "string" || !/\/InStock$/i.test(offer.availability)) {
    throw new Error("공식몰에서 판매 중인지 확인하지 못했습니다.");
  }
  return { name: product.name, price, shippingFee: readShippingFee(html, price) };
}

export async function fetchOfficialMallProduct(url: string): Promise<OfficialMallProduct> {
  const target = normalizeOfficialMallUrl(url);
  if (!target) throw new Error("뉴트리원 공식몰 상품 주소가 아닙니다.");
  const res = await fetch(target, {
    // 다른 곳으로 보내면 따라가지 않는다 — 연결한 상품 화면만 읽는다.
    redirect: "manual",
    headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0 (compatible; PriceCheck/1.0)" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.status !== 200) throw new Error(`공식몰이 상품 화면을 주지 않았습니다. (HTTP ${res.status})`);
  return parseOfficialMallProduct(await res.text(), target);
}
