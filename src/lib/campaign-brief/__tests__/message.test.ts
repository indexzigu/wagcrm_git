import { describe, expect, it } from "vitest";
import {
  buildBriefMessage,
  buildRetroMessage,
  toNoteText,
  toSlackText,
  type BriefFacts,
  type PastRun,
  type RetroFacts,
} from "../message";

const NOW = new Date("2026-12-28T03:00:00Z");
const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const past = (over: Partial<PastRun> = {}): PastRun => ({
  roundNumber: 2,
  startDate: day("2026-11-03"),
  endDate: day("2026-11-07"),
  sellerName: "셀러A",
  dealTitle: "무선 청소기",
  dealIds: ["d1"],
  salesMissing: 0,
  sales: 1_000_000,
  quantity: 5,
  ...over,
});
const brief = (over: Partial<BriefFacts> = {}): BriefFacts => ({
  sellerName: "셀러A",
  dealTitle: "무선 청소기",
  roundNumber: 3,
  period: { startDate: day("2027-01-12"), endDate: day("2027-01-16") },
  channelLabel: "자사몰(네이버)",
  now: NOW,
  sameDealSeller: [past()],
  otherSellers: [],
  otherDeals: [],
  pastNotes: [],
  link: { ready: 0, total: 1, urls: [] },
  ...over,
});
const retro = (over: Partial<RetroFacts> = {}): RetroFacts => ({
  sellerName: "셀러A",
  dealTitle: "무선 청소기",
  dealIds: ["d1"],
  roundNumber: 3,
  period: { startDate: day("2026-12-12"), endDate: day("2026-12-16") },
  channelLabel: "브랜드몰",
  now: NOW,
  sales: 1_180_000,
  quantity: 6,
  salesMissing: 0,
  provisional: false,
  orders: null,
  previous: past(),
  inflow: { kind: "unmeasured" },
  posts: 0,
  inquiries: null,
  humanNotes: 0,
  ...over,
});
const text = (facts: BriefFacts) => toNoteText(buildBriefMessage(facts));
const retroText = (facts: RetroFacts) => toNoteText(buildRetroMessage(facts));

describe("브리핑 문구", () => {
  it("지난 판매·시작까지 남은 날·측정 주소 없음을 적는다", () => {
    const out = text(brief());
    expect(out).toContain("새 캠페인 등록: 셀러A × 무선 청소기 (3회차)");
    expect(out).toContain("2027.01.12 ~ 01.16 · 자사몰(네이버) · 시작 15일 전");
    expect(out).toContain("2회차 2026.11.03 ~ 11.07 · 매출 1,000,000원 · 판매 수량 5개");
    expect(out).toContain("유입 측정 주소: CRM에 없음");
  });

  it("비어 있는 지난 매출은 0 이 아니라 「기록 없음」이다", () => {
    expect(text(brief({ sameDealSeller: [past({ sales: null, quantity: null })] }))).toContain(
      "매출 기록 없음 · 판매 수량 기록 없음",
    );
  });

  it("시작 뒤에 등록된 캠페인은 「이미 진행 중」이라고 밝힌다", () => {
    const out = text(brief({ period: { startDate: day("2026-12-27"), endDate: day("2026-12-30") } }));
    expect(out).toContain("이미 진행 중");
    expect(out).not.toContain("시작 전에 만들어야");
  });

  it("기간 미정과 뒤집힌 날짜를 그대로 드러낸다", () => {
    expect(text(brief({ period: null }))).toContain("기간 미정");
    expect(text(brief({ period: { startDate: day("2027-03-08"), endDate: day("2026-12-17") } }))).toContain(
      "시작일이 종료일보다 늦습니다",
    );
  });

  it("처음 파는 조합이면 그 사실과 셀러의 다른 상품 기록을 적는다", () => {
    const out = text(brief({ sameDealSeller: [], otherDeals: [past({ dealTitle: "가습기" })] }));
    expect(out).toContain("이 셀러가 같은 상품을 판 끝난 기록이 없습니다");
    expect(out).toContain("가습기");
  });

  it("측정 주소가 일부만 있으면 몇 개 중 몇 개인지 적는다", () => {
    expect(text(brief({ link: { ready: 1, total: 3, urls: [] } }))).toContain("3개 중 1개만 있음");
    expect(text(brief({ link: { ready: 1, total: 1, urls: ["https://go.ygrd.kr/abc"] } }))).toContain(
      "있음 (https://go.ygrd.kr/abc)",
    );
  });

  it("슬랙 제어 문자는 이스케이프하고 링크만 살린다", () => {
    const out = toSlackText(buildBriefMessage(brief({ sellerName: "<!channel> A&B" })), "https://crm.test/x");
    expect(out).toContain("&lt;!channel&gt; A&amp;B");
    expect(out).toContain("<https://crm.test/x|캠페인 열기>");
  });
});

describe("회고 문구", () => {
  it("지난 회차와 상품 구성이 같을 때만 증감률을 적는다", () => {
    expect(retroText(retro())).toContain("보다 매출 +18%");
    const changed = retroText(retro({ dealIds: ["d1", "d2"] }));
    expect(changed).not.toContain("%");
    expect(changed).toContain("매출 1,000,000원");
  });

  it("지난 매출이 0 이거나 없으면 증감률을 만들지 않는다", () => {
    expect(retroText(retro({ previous: past({ sales: 0 }) }))).not.toContain("%");
    expect(retroText(retro({ previous: null }))).toContain("비교할 지난 회차가 없습니다");
  });

  it("주문 건수는 있을 때만, 유입은 측정 방식에 맞게 적는다", () => {
    expect(retroText(retro())).not.toContain("주문");
    expect(retroText(retro({ orders: 4 }))).toContain("주문 4건");
    expect(retroText(retro())).toContain("유입: CRM에 집계된 값 없음");
    expect(retroText(retro({ inflow: { kind: "clicks", clicks: 0 } }))).toContain("단축링크 클릭 0회");
    expect(
      retroText(retro({ inflow: { kind: "paths", top: [{ path: "인스타그램", ratio: 62.4 }] } })),
    ).toContain("인스타그램 62%");
  });

  it("확정 전이면 그 사실을 밝히고 증감률을 만들지 않는다", () => {
    const out = retroText(retro({ provisional: true }));
    expect(out).toContain("아직 확정 전입니다");
    expect(out).toContain("매출 1,000,000원");
    expect(out).not.toMatch(/보다 매출/);
    expect(retroText(retro())).not.toContain("확정 전");
  });

  it("비어 있는 기록과 기준 날짜를 적는다", () => {
    const out = retroText(retro());
    expect(out).toContain("기록이 없는 것: 홍보 게시물 · 메모");
    expect(out).toContain("2026.12.28 기준");
    expect(out).toContain("바뀔 수 있음");
    expect(retroText(retro({ posts: 2, humanNotes: 1 }))).not.toContain("기록이 없는 것");
  });
});
