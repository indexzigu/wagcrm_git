// 채널별 판매 가격 — 자동으로 볼 수 없는 채널을 오너가 직접 열어 보고 적는 기능의 공용 규칙(서버/클라 공유 순수함수).
// 채널 목록은 여기 하나다. 검색 주소는 오너가 누를 때 새 창으로만 열고, 서버가 읽지 않는다
// (이 채널들은 자동 접근을 금지하거나 거부한다, 2026-12-24 확인).
import { computeVerdict, type PriceVerdict } from "./verdict";

type SalesChannel = { key: string; label: string; searchUrl?: (query: string) => string };

const q = encodeURIComponent;

export const OFFICIAL_MALL_CHANNEL = "nutrione";

export const SALES_CHANNELS: readonly SalesChannel[] = [
  { key: "naver", label: "네이버", searchUrl: (s) => `https://search.shopping.naver.com/search/all?query=${q(s)}` },
  { key: "coupang", label: "쿠팡", searchUrl: (s) => `https://www.coupang.com/np/search?q=${q(s)}` },
  { key: "11st", label: "11번가", searchUrl: (s) => `https://search.11st.co.kr/pc/total-search?kwd=${q(s)}` },
  { key: "gmarket", label: "G마켓", searchUrl: (s) => `https://www.gmarket.co.kr/n/search?keyword=${q(s)}` },
  { key: "auction", label: "옥션", searchUrl: (s) => `https://www.auction.co.kr/n/search?keyword=${q(s)}` },
  { key: "ssg", label: "SSG", searchUrl: (s) => `https://www.ssg.com/search.ssg?target=all&query=${q(s)}` },
  { key: "lotteon", label: "롯데온", searchUrl: (s) => `https://www.lotteon.com/search/search/search.ecn?render=search&platform=pc&q=${q(s)}` },
  { key: "oliveyoung", label: "올리브영", searchUrl: (s) => `https://www.oliveyoung.co.kr/store/search/getSearchMain.do?query=${q(s)}` },
  { key: "kurly", label: "컬리", searchUrl: (s) => `https://www.kurly.com/search?sword=${q(s)}` },
  { key: "kakao", label: "카카오 선물하기", searchUrl: (s) => `https://gift.kakao.com/search/result?query=${q(s)}` },
  { key: OFFICIAL_MALL_CHANNEL, label: "뉴트리원 공식몰" },
  { key: "etc", label: "기타" },
];

export const SALES_CHANNEL_LABEL: Record<string, string> = Object.fromEntries(
  SALES_CHANNELS.map((channel) => [channel.key, channel.label]),
);

export function isSalesChannel(value: unknown): value is string {
  return typeof value === "string" && Object.hasOwn(SALES_CHANNEL_LABEL, value);
}

export type ChannelPriceRecordView = {
  id: string;
  dealId: string;
  channel: string;
  source: string;
  mall: string | null;
  price: number;
  /** null = 배송비 모름, 0 = 무료 */
  shippingFee: number | null;
  url: string | null;
  observedAt: string;
};

/** 이보다 오래된 기록은 지금 가격이라고 볼 수 없어 비교에서 뺀다. */
const MANUAL_FRESH_DAYS = 7;
/** 매일 읽는 공식몰 값이 이틀 넘게 그대로면 읽기에 실패하고 있거나 점검 기간이 끝난 것이다. */
const OFFICIAL_FRESH_DAYS = 2;

export function channelPriceFreshDays(source: string): number {
  return source === "OFFICIAL" ? OFFICIAL_FRESH_DAYS : MANUAL_FRESH_DAYS;
}

export function isFreshChannelPrice(
  record: Pick<ChannelPriceRecordView, "observedAt" | "source">,
  now = Date.now(),
): boolean {
  return now - Date.parse(record.observedAt) <= channelPriceFreshDays(record.source) * 24 * 60 * 60 * 1000;
}

/** 우리 최종가와 비교한다. 배송비를 모르면 상품가만으로 이미 우리보다 비쌀 때만 확정한다. */
export function compareChannelPrice(
  record: Pick<ChannelPriceRecordView, "price" | "shippingFee">,
  ourTotalPrice: number,
): PriceVerdict {
  const verdict = computeVerdict({
    ourPrice: ourTotalPrice,
    minValidPrice: record.price + (record.shippingFee ?? 0),
  });
  const isCertain = record.shippingFee !== null || verdict === "OK" || verdict === "NO_DATA";
  return isCertain ? verdict : "REVIEW";
}

/** 같은 채널·판매처(이름이 없으면 상품 주소)는 가장 최근에 본 기록 하나만 남긴다(입력은 최신순). */
export function latestPerSeller<T extends Pick<ChannelPriceRecordView, "channel" | "source" | "mall" | "url">>(records: readonly T[]): T[] {
  const seen = new Set<string>();
  return records.filter((record) => {
    const key = JSON.stringify([record.channel, record.source, record.mall ? ["mall", record.mall] : ["url", record.source === "OFFICIAL" ? "" : record.url]]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const MAX_PRICE = 100_000_000;
const MAX_TEXT = 100;
const MAX_URL = 2_000;

export type ChannelPriceInput = {
  channel: string;
  mall: string | null;
  price: number;
  shippingFee: number | null;
  url: string | null;
};

function isWon(value: unknown, min: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= MAX_PRICE;
}

/** 요청 본문 검사. 문제가 있으면 오너에게 보일 문구를 돌려준다. */
export function parseChannelPriceInput(body: unknown): { input: ChannelPriceInput } | { error: string } {
  const raw = (body ?? {}) as Record<string, unknown>;
  if (!isSalesChannel(raw.channel)) return { error: "채널을 골라 주세요." };
  if (!isWon(raw.price, 1)) return { error: "상품가를 숫자로 적어 주세요." };
  if (raw.shippingFee != null && !isWon(raw.shippingFee, 0)) return { error: "배송비를 숫자로 적어 주세요." };
  const mall = typeof raw.mall === "string" ? raw.mall.trim() : "";
  if (mall.length > MAX_TEXT) return { error: `판매처 이름은 ${MAX_TEXT}자까지입니다.` };
  const url = typeof raw.url === "string" ? raw.url.trim() : "";
  if (url && (url.length > MAX_URL || !/^https?:\/\//i.test(url) || !URL.canParse(url))) {
    return { error: "상품 주소는 http로 시작하는 주소로 적어 주세요." };
  }
  return {
    input: {
      channel: raw.channel,
      mall: mall || null,
      price: raw.price,
      shippingFee: (raw.shippingFee as number | null | undefined) ?? null,
      url: url || null,
    },
  };
}
