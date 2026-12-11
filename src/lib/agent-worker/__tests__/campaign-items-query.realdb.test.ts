/**
 * `get_campaign_items` 의 `query` 검색을 **실 SQLite**(격리 임시 파일)에서 돌린다 — 목(mock) 테스트는 Prisma 조건 모양만
 * 보므로, 여러 낱말 조건(낱말끼리 AND · 칸끼리 OR)이 실제 질의 엔진에서 맞는 캠페인만 고르는지 여기서 고정한다.
 * 이름은 전부 지어낸 값이다(공개 레포).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pushSqliteTestSchema } from "@/test/sqlite-test-db";

vi.mock("@/lib/prisma-client", () => ({ isSqliteDatabaseUrl: () => true }));

const { readCampaignItems } = await import("../campaign-items");

const REPO_ROOT = process.cwd();
let tmpDir: string;
let realPrisma: any;

const ids = { brandBySellerA: "", brandBySellerB: "", otherBySellerA: "" };

async function seed(): Promise<void> {
  const partner = await realPrisma.partner.create({ data: { id: "ptn1", name: "가상 브랜드사", type: "BRAND" } });
  const seller = (id: string, alias: string) =>
    realPrisma.seller.create({ data: { id, name: `가상셀러 ${id}`, alias, snsType: "INSTAGRAM", snsHandle: `fake_${id}` } });
  const sellerA = await seller("slrA", "별칭하나");
  const sellerB = await seller("slrB", "별칭둘");
  const deal = (id: string, dealName: string) =>
    realPrisma.deal.create({
      data: {
        id,
        dealName,
        partnerId: partner.id,
        partnerCompanyName: "가상 브랜드사",
        sellingPrice: 10_000,
        costPrice: 8_000,
        totalCommissionRate: 20,
        baseMarginPolicy: "{}",
      },
    });
  const brandDeal = await deal("mainBrand", "가상브랜드 크림");
  const otherDeal = await deal("mainOther", "다른 상품");
  await realPrisma.deal.create({
    data: {
      id: "optBrand",
      dealName: "가상브랜드 크림 - 3개입",
      partnerId: partner.id,
      sellingPrice: 27_000,
      costPrice: 21_600,
      totalCommissionRate: 20,
      dealType: "OPTION",
      parentDealId: brandDeal.id,
      baseMarginPolicy: "{}",
    },
  });
  const campaign = (id: string, dealId: string, sellerId: string, day: number) =>
    realPrisma.salesCampaign.create({
      data: {
        id,
        dealId,
        sellerId,
        startDate: new Date(`2026-04-${String(day).padStart(2, "0")}T00:00:00.000Z`),
        endDate: new Date(`2026-04-${String(day + 6).padStart(2, "0")}T00:00:00.000Z`),
        salesChannel: "BRAND_MALL",
        baseNaverLink: "https://example.invalid/item",
        generatedTrackingLink: "https://example.invalid/t",
        status: "ACTIVE",
        totalMarginRate: 25,
        sellerMarginRate: 10,
      },
    });
  ids.brandBySellerA = (await campaign("campBrandA", brandDeal.id, sellerA.id, 1)).id;
  ids.brandBySellerB = (await campaign("campBrandB", brandDeal.id, sellerB.id, 2)).id;
  ids.otherBySellerA = (await campaign("campOtherA", otherDeal.id, sellerA.id, 3)).id;
}

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), "campaign-items-query-realdb-"));
  const dbPath = join(tmpDir, "test.db");
  pushSqliteTestSchema(dbPath, REPO_ROOT);
  const generatedClientPath = join(REPO_ROOT, "prisma", "generated", "prisma-sqlite", "index.js");
  const { PrismaClient } = await import(/* @vite-ignore */ generatedClientPath);
  realPrisma = new PrismaClient({ datasources: { db: { url: `file:${dbPath}` } } });
  await seed();
}, 120_000);

afterAll(async () => {
  await realPrisma?.$disconnect();
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
});

const found = async (query: string) =>
  (await readCampaignItems({ query }, realPrisma)).campaigns.map((campaign) => campaign.id).sort();

describe("get_campaign_items query on a real engine", () => {
  it("one word keeps matching every campaign of that seller (positive control)", async () => {
    expect(await found("별칭하나")).toEqual([ids.brandBySellerA, ids.otherBySellerA].sort());
  });

  it("a deal word plus a seller word finds only the campaign that has both", async () => {
    expect(await found("가상브랜드 별칭하나")).toEqual([ids.brandBySellerA]);
    expect(await found("별칭둘 가상브랜드")).toEqual([ids.brandBySellerB]);
  });

  it("an option-name word counts for its main deal's campaigns", async () => {
    expect(await found("3개입 별칭하나")).toEqual([ids.brandBySellerA]);
  });

  it("a word that matches nothing yields no campaign", async () => {
    expect(await found("가상브랜드 없는낱말")).toEqual([]);
  });
});
