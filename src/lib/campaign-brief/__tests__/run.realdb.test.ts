/**
 * 브리핑·회고 한 회차를 실 SQLite(격리 임시 파일)에서 돌린다 — 대상 선정·한 번만 발송·묶음 접기·메모 저장.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pushSqliteTestSchema } from "@/test/sqlite-test-db";

let tmpDir: string;
let db: any;

vi.mock("@/lib/prisma", () => ({ getPrisma: () => db }));
vi.mock("@/lib/prisma-client", () => ({ isSqliteDatabaseUrl: () => true, isRemoteDatabaseUrl: () => false }));

import { readCampaignBrief } from "../read";
import { BRIEF_ACTION, MAX_SENDS_PER_KIND, RETRO_ACTION, runCampaignBrief } from "../run";

const NOW = new Date("2027-01-20T03:00:00Z");
const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

let sent: string[];
const post = async (text: string) => {
  sent.push(text);
  return { sent: true as const };
};
const run = () => runCampaignBrief({ now: NOW, post });

let round = 0;
function campaign(over: Record<string, unknown> = {}) {
  round += 1;
  return db.salesCampaign.create({
    data: {
      dealId: "d1",
      sellerId: "s1",
      roundNumber: round,
      startDate: day("2027-02-01"),
      endDate: day("2027-02-05"),
      salesChannel: "BRAND_MALL",
      baseNaverLink: "https://smartstore.naver.com",
      generatedTrackingLink: "https://smartstore.naver.com/?nt_source=x",
      status: "PREPARATION",
      createdAt: hoursAgo(2),
      ...over,
    },
  });
}
const ended = (over: Record<string, unknown> = {}) =>
  campaign({
    startDate: day("2027-01-04"),
    endDate: day("2027-01-08"),
    createdAt: day("2026-12-01"),
    status: "CLOSED",
    ...over,
  });

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), "wag-crm-campaign-brief-"));
  const dbPath = join(tmpDir, "test.db");
  pushSqliteTestSchema(dbPath);
  const { PrismaClient } = await import(
    /* @vite-ignore */ join(process.cwd(), "prisma", "generated", "prisma-sqlite", "index.js")
  );
  db = new PrismaClient({ datasources: { db: { url: `file:${dbPath}` } } });
}, 30_000);

afterAll(async () => {
  await db?.$disconnect();
  rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  sent = [];
  round = 0;
  for (const model of [
    "linkClick", "trackedLink", "asset", "productQna", "campaignNote", "campaignActivity",
    "salesCampaign", "campaignGroup", "orderCampaign", "deal", "partner", "seller",
  ]) {
    await db[model].deleteMany({});
  }
  await db.seller.createMany({
    data: [
      { id: "s1", name: "본명A", alias: "셀러A", snsType: "INSTAGRAM", snsHandle: "a" },
      { id: "s2", name: "셀러B", snsType: "INSTAGRAM", snsHandle: "b" },
    ],
  });
  await db.partner.create({ data: { id: "p1", name: "거래처", type: "BRAND" } });
  await db.deal.createMany({
    data: [
      { id: "d1", dealName: "무선 청소기", baseMarginPolicy: "x", partnerId: "p1" },
      { id: "d2", dealName: "가습기", baseMarginPolicy: "x", partnerId: "p1" },
    ],
  });
});

describe("브리핑", () => {
  it("새 캠페인을 지난 기록과 함께 한 번만 보내고, 다음 회차에는 다시 보내지 않는다", async () => {
    const old = await campaign({
      startDate: day("2026-11-03"), endDate: day("2026-11-07"), createdAt: day("2026-10-20"),
      status: "COMPLETED", actualSales: 1_000_000, settlementSales: 430_000, quantity: 5,
    });
    await campaign({
      sellerId: "s2", startDate: day("2026-10-01"), endDate: day("2026-10-05"), createdAt: day("2026-09-20"),
      status: "COMPLETED", actualSales: 700_000, quantity: 3,
    });
    await db.campaignNote.create({ data: { campaignId: old.id, content: "둘째 날 문의 몰림", actor: "a@example.com" } });
    const fresh = await campaign();

    expect(await run()).toMatchObject({ briefSent: 1, retroSent: 0, errors: 0 });
    expect(sent[0]).toContain("셀러A × 무선 청소기");
    expect(sent[0]).not.toContain("본명A");
    expect(sent[0]).toContain("매출 1,000,000원 · 판매 수량 5개");
    expect(sent[0]).not.toContain("430,000");
    expect(sent[0]).toContain("셀러B");
    expect(sent[0]).toContain("둘째 날 문의 몰림");
    expect(sent[0]).toContain("유입 측정 주소: CRM에 없음");
    expect(sent[0]).toContain(`/pipeline?campaignId=${fresh.id}`);

    expect(await run()).toMatchObject({ briefSent: 0, errors: 0 });
    expect(sent).toHaveLength(1);
  });

  it("지난 메모는 묶음에서 한 번만 싣고 정산 메모는 뺀다. 아직 시작 안 한 캠페인은 지난 판매가 아니다", async () => {
    await db.campaignGroup.create({ data: { id: "g1", sellerId: "s1" } });
    const old = { groupId: "g1", startDate: day("2026-11-03"), endDate: day("2026-11-07"), createdAt: day("2026-10-20"), status: "COMPLETED" };
    const [a, b] = [await campaign(old), await campaign({ ...old, dealId: "d2" })];
    // 시작일이 미래인데 마감 상태로 남은 행(날짜 오입력).
    await campaign({ startDate: day("2027-01-25"), endDate: day("2026-12-17"), createdAt: day("2026-10-20"), status: "CLOSED", actualSales: 777 });
    for (const [campaignId, content] of [[a.id, "재고 문의 많음"], [b.id, "재고 문의 많음"], [a.id, "[정산 정리] 송장 0000"]]) {
      await db.campaignNote.create({ data: { campaignId, content, actor: "a@example.com" } });
    }
    await campaign({ groupId: null });
    await campaign({ dealId: "d2", groupId: null });
    await run();
    expect(sent[0].match(/재고 문의 많음/g)).toHaveLength(1);
    const briefs = sent.filter((text) => text.includes("새 캠페인 등록"));
    expect(briefs).toHaveLength(2);
    expect(briefs.join()).not.toContain("송장");
    expect(briefs.join()).not.toContain("777");
    expect(sent.find((text) => text.includes("캠페인 정리"))).toContain("날짜를 확인해 주세요");
  });

  it("방금 등록했거나 오래된 캠페인, 드랍된 캠페인은 보내지 않는다", async () => {
    await campaign({ createdAt: new Date(NOW.getTime() - 5 * 60_000) });
    await campaign({ createdAt: day("2027-01-01") });
    await campaign({ status: "DROPPED" });
    expect(await run()).toMatchObject({ briefSent: 0 });
  });

  it("조합 캠페인은 한 통으로 접고 멤버 모두에 표시를 남긴다", async () => {
    await db.campaignGroup.create({ data: { id: "g1", sellerId: "s1" } });
    await campaign({ groupId: "g1" });
    await campaign({ groupId: "g1", dealId: "d2" });
    expect(await run()).toMatchObject({ briefSent: 1 });
    expect(sent[0]).toContain("무선 청소기 외 1건");
    expect(await db.campaignActivity.count({ where: { action: BRIEF_ACTION } })).toBe(2);
  });

  it("조합 멤버 등록이 30분 경계에 걸치면 마지막 멤버까지 기다렸다가 한 통으로 보낸다", async () => {
    await db.campaignGroup.create({ data: { id: "g1", sellerId: "s1" } });
    await campaign({ groupId: "g1", createdAt: new Date(NOW.getTime() - 31 * 60_000) });
    await campaign({ groupId: "g1", dealId: "d2", createdAt: new Date(NOW.getTime() - 29 * 60_000) });
    expect(await run()).toMatchObject({ briefSent: 0 });
    expect(await runCampaignBrief({ now: new Date(NOW.getTime() + 2 * 60_000), post })).toMatchObject({ briefSent: 1 });
  });

  it("자리표시자 주소는 「없음」, 확정된 자사 네이버 유입 주소와 단축링크는 「있음」이다", async () => {
    await campaign({ salesChannel: "OWN_MALL_NAVER", generatedTrackingLink: "https://smartstore.naver.com/shop/products/1?nt_source=a" });
    const linked = await campaign({ dealId: "d2" });
    await db.trackedLink.create({ data: { code: "abc", targetUrl: "https://example.com/p", salesCampaignId: linked.id } });
    await campaign({ salesChannel: "OWN_MALL_NAVER" });
    await run();
    expect(sent[0]).toContain("유입 측정 주소: 있음");
    expect(sent[1]).toMatch(/유입 측정 주소: 있음 \(.*abc\)/);
    expect(sent[2]).toContain("유입 측정 주소: CRM에 없음");
  });

  it("상한을 넘긴 만큼은 세어 알리고 다음 회차에 보낸다", async () => {
    for (let i = 0; i < MAX_SENDS_PER_KIND + 2; i += 1) await campaign();
    expect(await run()).toMatchObject({ briefSent: MAX_SENDS_PER_KIND, droppedByCap: 2 });
    expect(await run()).toMatchObject({ briefSent: 2, droppedByCap: 0 });
  });
});

describe("회고", () => {
  it("브랜드몰은 매출이 기록된 뒤 보내고 메모에 남긴다", async () => {
    const target = await ended();
    expect(await run()).toMatchObject({ retroSent: 0 });
    await db.salesCampaign.update({ where: { id: target.id }, data: { actualSales: 500_000, quantity: 4 } });
    expect(await run()).toMatchObject({ retroSent: 1 });
    const notes = await db.campaignNote.findMany({ where: { campaignId: target.id } });
    expect(notes).toHaveLength(1);
    expect(notes[0].content).toContain("매출 500,000원 · 판매 수량 4개");
    expect(notes[0].actorName).toBe("자동 회고");

    // 메모를 지워도 다시 보내지 않는다 — 표시는 활동 기록이다.
    await db.campaignNote.deleteMany({});
    expect(await run()).toMatchObject({ retroSent: 0 });
  });

  it("0 으로 태어난 매출·수량은 기록으로 치지 않는다. 입금만 확인됐으면 비율도 만들지 않는다", async () => {
    await ended({ startDate: day("2026-11-03"), endDate: day("2026-11-07"), actualSales: 1_000_000, quantity: 5 });
    const target = await ended({ actualSales: 0, quantity: 0 });
    expect(await run()).toMatchObject({ retroSent: 0 });
    await db.salesCampaign.update({ where: { id: target.id }, data: { isDepositReceived: true } });
    expect(await run()).toMatchObject({ retroSent: 1 });
    expect(sent[0]).toContain("매출 아직 없음 · 판매 수량 아직 없음");
    expect(sent[0]).not.toMatch(/ 0원|%/);
  });

  it("브랜드몰 조합은 멤버 전원의 매출을 기다리고, 일부만 있는 채 정산으로 가면 일부라고 밝힌다", async () => {
    await db.campaignGroup.create({ data: { id: "g1", sellerId: "s1" } });
    await ended({ groupId: "g1", actualSales: 100_000 });
    const second = await ended({ groupId: "g1", dealId: "d2", actualSales: 0 });
    expect(await run()).toMatchObject({ retroSent: 0 });
    await db.salesCampaign.update({ where: { id: second.id }, data: { status: "SETTLEMENT_WAIT" } });
    expect(await run()).toMatchObject({ retroSent: 1 });
    expect(sent[0]).toContain("기록되지 않은 상품이 1개 있어 위 매출은 전체가 아닐 수 있습니다");
  });

  it("지난 회차의 매출이 일부만 있으면 그렇다고 밝히고 비율을 만들지 않는다", async () => {
    await db.campaignGroup.create({ data: { id: "g1", sellerId: "s1" } });
    await db.campaignGroup.create({ data: { id: "g2", sellerId: "s1" } });
    const old = { groupId: "g1", startDate: day("2026-11-03"), endDate: day("2026-11-07") };
    await ended({ ...old, actualSales: 100_000, quantity: 2 });
    await ended({ ...old, dealId: "d2", actualSales: 0 });
    await ended({ groupId: "g2", actualSales: 300_000 });
    await ended({ groupId: "g2", dealId: "d2", actualSales: 300_000 });
    expect(await run()).toMatchObject({ retroSent: 1 });
    expect(sent[0]).toContain("매출 100,000원 (상품 1개는 매출 기록 없음)");
    expect(sent[0]).not.toContain("%");
  });

  it("주문 캠페인이 없는 멤버가 섞인 조합은 주문 건수를 적지 않는다", async () => {
    await db.campaignGroup.create({ data: { id: "g1", sellerId: "s1" } });
    const order = await db.orderCampaign.create({ data: { name: "주문", sellerName: "셀러A", isActive: false, cachedDistinctOrderCount: 7 } });
    const common = { groupId: "g1", salesChannel: "OWN_MALL_NAVER", actualSales: 1_000, status: "SETTLEMENT_WAIT" };
    await ended({ ...common, orderCampaignId: order.id });
    await ended({ ...common, dealId: "d2" });
    expect(await run()).toMatchObject({ retroSent: 1 });
    expect(sent[0]).not.toContain("주문 7건");
  });

  it("조합의 주문 캠페인 하나가 아직 집계 전이면 나머지 건수를 전체처럼 적지 않는다", async () => {
    await db.campaignGroup.create({ data: { id: "g1", sellerId: "s1" } });
    for (const [dealId, count] of [["d1", 7], ["d2", 0]] as const) {
      const order = await db.orderCampaign.create({ data: { name: dealId, sellerName: "셀러A", isActive: false, cachedDistinctOrderCount: count } });
      await ended({ groupId: "g1", dealId, salesChannel: "OWN_MALL_NAVER", actualSales: 1_000, orderCampaignId: order.id });
    }
    expect(await run()).toMatchObject({ retroSent: 1 });
    expect(sent[0]).not.toContain("주문 7건");
  });

  it("주문 캠페인이 연결되지 않은 자사몰은 정산 단계를 기다린다", async () => {
    const target = await ended({ salesChannel: "OWN_MALL", actualSales: 900_000 });
    expect(await run()).toMatchObject({ retroSent: 0 });
    await db.salesCampaign.update({ where: { id: target.id }, data: { status: "SETTLEMENT_WAIT" } });
    expect(await run()).toMatchObject({ retroSent: 1 });
  });

  it("매출이 없어도 입금이 확인되면 보내고, 매출은 「아직 없음」으로 적는다", async () => {
    await ended({ isDepositReceived: true });
    expect(await run()).toMatchObject({ retroSent: 1 });
    expect(sent[0]).toContain("매출 아직 없음");
  });

  it("자사몰은 매출이 있어도 주문 마감 처리나 정산 단계 전에는 보내지 않는다", async () => {
    const order = await db.orderCampaign.create({ data: { name: "주문", sellerName: "셀러A", isActive: true } });
    const target = await ended({ salesChannel: "OWN_MALL_NAVER", actualSales: 900_000, orderCampaignId: order.id });
    expect(await run()).toMatchObject({ retroSent: 0 });
    await db.orderCampaign.update({
      where: { id: order.id },
      data: {
        isActive: false,
        cachedDistinctOrderCount: 10,
        cachedInsights: JSON.stringify({ inflow: [{ path: "인스타그램", orders: 6 }, { path: "검색", orders: 4 }] }),
      },
    });
    expect(await run()).toMatchObject({ retroSent: 1 });
    expect(sent[0]).toContain("주문 10건");
    expect(sent[0]).toContain("인스타그램 60% · 검색 40%");
    expect(target.id).toBeTruthy();
  });

  it("주문 마감을 건너뛰고 정산 단계로 간 자사몰도 보내되 주문 건수는 지어내지 않는다", async () => {
    const order = await db.orderCampaign.create({ data: { name: "주문", sellerName: "셀러A", isActive: true } });
    await ended({ salesChannel: "OWN_MALL_NAVER", actualSales: 900_000, orderCampaignId: order.id, status: "SETTLEMENT_WAIT" });
    expect(await run()).toMatchObject({ retroSent: 1 });
    expect(sent[0]).not.toContain("주문");
  });

  it("조합은 멤버 전원이 끝나야 한 통을 보내고, 함께 쓰는 주문 건수를 한 번만 센다", async () => {
    await db.campaignGroup.create({ data: { id: "g1", sellerId: "s1" } });
    const order = await db.orderCampaign.create({
      data: { name: "주문", sellerName: "셀러A", isActive: false, cachedDistinctOrderCount: 7 },
    });
    const common = { groupId: "g1", salesChannel: "OWN_MALL_NAVER", orderCampaignId: order.id };
    await ended({ ...common, actualSales: 100_000 });
    const second = await ended({ ...common, dealId: "d2", actualSales: 200_000, status: "ACTIVE" });
    expect(await run()).toMatchObject({ retroSent: 0 });
    await db.salesCampaign.update({ where: { id: second.id }, data: { status: "CLOSED" } });
    expect(await run()).toMatchObject({ retroSent: 1 });
    expect(sent[0]).toContain("매출 300,000원");
    expect(sent[0]).toContain("주문 7건");
    expect(await db.campaignNote.count()).toBe(2);
    expect(await db.campaignActivity.count({ where: { action: RETRO_ACTION } })).toBe(2);
  });

  it("도입 전에 끝난 캠페인은 보내지 않는다", async () => {
    await ended({ startDate: day("2026-11-20"), endDate: day("2026-11-24"), actualSales: 1 });
    expect(await run()).toMatchObject({ retroSent: 0 });
  });

  it("문의는 한국 날짜로 판매 기간 안의 것만 센다", async () => {
    await ended({ salesChannel: "OWN_MALL_NAVER", actualSales: 1_000, status: "SETTLEMENT_WAIT" });
    const qna = (questionId: string, createDate: string) => ({ questionId, productId: "p", dealId: "d1", question: "q", createDate: new Date(createDate) });
    await db.productQna.createMany({
      data: [
        qna("1", "2027-01-04T00:30:00+09:00"), qna("2", "2027-01-08T23:30:00+09:00"),
        qna("3", "2027-01-03T23:30:00+09:00"), qna("4", "2027-01-09T00:30:00+09:00"),
      ],
    });
    await run();
    expect(sent[0]).toContain("상품 문의: 2건");
  });

  it("클릭은 미리보기 수집기를 빼고 센다", async () => {
    const target = await ended({ actualSales: 1_000 });
    const link = await db.trackedLink.create({
      data: { code: "xyz", targetUrl: "https://example.com/p", salesCampaignId: target.id, isActive: false },
    });
    const click = { trackedLinkId: link.id, code: "xyz", occurredAt: day("2027-01-05"), visitorHash: "h", device: "mobile", os: "ios", browser: "safari", channel: "인스타그램" };
    await db.linkClick.createMany({ data: [click, click, { ...click, isBot: true }] });
    await run();
    expect(sent[0]).toContain("단축링크 클릭 2회");
  });
});

describe("발송 실패", () => {
  it("보내지 못하면 표시도 메모도 남기지 않아 다음 회차가 다시 시도한다", async () => {
    await campaign();
    await ended({ actualSales: 1_000 });
    const failed = await runCampaignBrief({ now: NOW, post: async () => ({ sent: false, reason: "not_configured" }) });
    expect(failed).toMatchObject({ briefSent: 0, retroSent: 0, errors: 2, lastError: "not_configured" });
    expect(await db.campaignActivity.count()).toBe(0);
    expect(await db.campaignNote.count()).toBe(0);
    expect(await run()).toMatchObject({ briefSent: 1, retroSent: 1 });
  });

  it("보냈는데 표시를 저장하지 못하면 한 통에서 멈추고 그 사실을 알린다", async () => {
    for (let i = 0; i < 3; i += 1) await campaign();
    await db.$executeRawUnsafe(`CREATE TRIGGER block_marks BEFORE INSERT ON "CampaignActivity" BEGIN SELECT RAISE(ABORT, 'blocked'); END`);
    try {
      expect(await run()).toMatchObject({ briefSent: 1, markFailed: true, lastError: "mark_failed" });
      expect(sent).toHaveLength(1);
    } finally {
      await db.$executeRawUnsafe("DROP TRIGGER block_marks");
    }
  });

  it("앞에서 계속 실패하는 항목이 상한을 차지하지 않는다", async () => {
    for (let i = 0; i < MAX_SENDS_PER_KIND + 1; i += 1) await campaign();
    let calls = 0;
    const flaky = async () => ((calls += 1) <= MAX_SENDS_PER_KIND ? { sent: false as const, reason: "http_500" } : { sent: true as const });
    expect(await runCampaignBrief({ now: NOW, post: flaky })).toMatchObject({ briefSent: 1, errors: MAX_SENDS_PER_KIND });
  });

  it("겹쳐 도는 회차는 아무것도 하지 않는다", async () => {
    await campaign();
    const [first, second] = await Promise.all([run(), run()]);
    expect([first.busy, second.busy].sort()).toEqual([false, true]);
    expect(sent).toHaveLength(1);
  });
});

describe("봇 조회", () => {
  const read = (id: string) => readCampaignBrief(db, id, NOW);
  const plainSent = () => sent.map((text) => text.replace(/^\*(.*)\*$/m, "$1").split("\n").slice(0, -1).join("\n"));

  it("자동 알림과 같은 글을 주고, 발송 표시와 메모는 남기지 않는다", async () => {
    const live = await campaign();
    const done = await ended({ actualSales: 100_000, quantity: 2 });
    const brief = await read(live.id);
    const retro = await read(done.id);
    expect(brief).toMatchObject({ kind: "brief" });
    expect(retro).toMatchObject({ kind: "retro" });
    expect(await db.campaignActivity.count()).toBe(0);
    expect(await db.campaignNote.count()).toBe(0);

    await run();
    expect(plainSent()).toEqual([brief?.text, retro?.text]);
  });

  it("먼저 등록한 상품이 더 늦게 끝난 조합도 자동 회고와 제목까지 같다", async () => {
    await db.campaignGroup.create({ data: { id: "g1", sellerId: "s1" } });
    const early = await ended({ groupId: "g1", endDate: day("2027-01-09"), createdAt: day("2026-12-01"), actualSales: 100_000 });
    await ended({ groupId: "g1", dealId: "d2", endDate: day("2027-01-08"), createdAt: day("2026-12-02"), actualSales: 50_000 });
    const answer = await read(early.id);
    expect(answer?.text).toContain("가습기 외 1건");
    await run();
    expect(plainSent()).toEqual([answer?.text]);
  });

  it("주문 마감 전 자사몰은 자동 회고가 기다리는 동안 확정 전이라고 밝힌 회고를 준다", async () => {
    await ended({ startDate: day("2026-12-12"), endDate: day("2026-12-16"), status: "COMPLETED", salesChannel: "OWN_MALL_NAVER", actualSales: 200_000 });
    const waiting = await ended({ salesChannel: "OWN_MALL_NAVER", actualSales: 100_000 });
    const answer = await read(waiting.id);
    expect(answer?.kind).toBe("retro");
    expect(answer?.text).toContain("아직 확정 전입니다");
    expect(answer?.text).not.toContain("%");
    await run();
    expect(plainSent()).not.toContain(answer?.text);
    expect(sent.some((text) => text.includes("확정 전"))).toBe(false);
  });

  it("조합 멤버를 물으면 조합 전체로 답하고, 한 멤버라도 판매 중이면 브리핑이다", async () => {
    await db.campaignGroup.create({ data: { id: "g1", sellerId: "s1" } });
    const first = await ended({ groupId: "g1", actualSales: 100_000 });
    const second = await campaign({ groupId: "g1", dealId: "d2", status: "ACTIVE" });
    const answers = [await read(first.id), await read(second.id)];
    expect(answers[0]?.kind).toBe("brief");
    expect(answers[0]).toEqual(answers[1]);
  });

  it("없거나 중단된 캠페인은 답하지 않는다", async () => {
    const dropped = await campaign({ status: "DROPPED" });
    expect(await read(dropped.id)).toBeNull();
    expect(await read("missing")).toBeNull();
  });
});
