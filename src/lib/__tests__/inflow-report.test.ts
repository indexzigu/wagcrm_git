// 유입 리포트 집계 계약.
//
// 이 표의 숫자는 "다음 회차에 누구와 또 할 것인가" 판단에 직접 들어간다. 조용히 어긋나면
// 셀러 선정이 틀어지므로, 특히 **라벨과 실제 집계가 일치하는가**(styleseed metric-integrity)를
// 고정한다.

import { describe, expect, it, vi } from "vitest";
import type { AppPrismaClient } from "../prisma-client";
import { getInflowReport } from "../inflow-report";

type GroupRow = {
  code: string;
  visitorHash: string;
  isBot: boolean;
  _count: { _all: number };
  _max: { occurredAt: Date | null };
};

function prismaWith(links: unknown[], grouped: GroupRow[]) {
  const groupBy = vi.fn().mockResolvedValue(grouped);
  return {
    groupBy,
    prisma: {
      trackedLink: { findMany: vi.fn().mockResolvedValue(links) },
      linkClick: { groupBy },
    } as unknown as AppPrismaClient,
  };
}

const NOW = new Date("2026-08-05T00:00:00Z");

const campaign = (over: Record<string, unknown> = {}) => ({
  dealId: "d1",
  sellerId: "s1",
  campaignName: "여름 앰플 - 하늘무드",
  roundNumber: 3,
  startDate: new Date("2026-08-01"),
  endDate: new Date("2026-08-10"),
  settlementSales: null,
  actualSales: null,
  sellerExpense: null,
  operatingProfit: null,
  quantity: null,
  deal: { dealName: "여름 앰플" },
  seller: { name: "실명", alias: "하늘무드" },
  ...over,
});

const link = (over: Record<string, unknown> = {}) => ({
  code: "aaaa1111",
  label: null,
  isActive: true,
  expiresAt: null,
  salesCampaignId: "c1",
  salesCampaign: campaign(),
  ...over,
});

const humanRow = (code: string, hash: string, n: number, at = new Date("2026-08-02")): GroupRow => ({
  code,
  visitorHash: hash,
  isBot: false,
  _count: { _all: n },
  _max: { occurredAt: at },
});

describe("getInflowReport — 기본", () => {
  it("링크가 없으면 클릭 조회를 건너뛴다", async () => {
    const { prisma, groupBy } = prismaWith([], []);
    const report = await getInflowReport(prisma, NOW);

    expect(report.links).toEqual([]);
    expect(groupBy).not.toHaveBeenCalled();
  });

  it("셀러는 별칭을 우선 표기한다 (P2 Seller Alias Priority)", async () => {
    const { prisma } = prismaWith([link()], []);
    const report = await getInflowReport(prisma, NOW);
    expect(report.links[0].sellerName).toBe("하늘무드");
  });

  it("별칭이 비어 있을 때만 실명으로 내려간다", async () => {
    for (const alias of [null, "", "   "]) {
      const { prisma } = prismaWith(
        [link({ salesCampaign: campaign({ seller: { name: "실명", alias } }) })],
        [],
      );
      const report = await getInflowReport(prisma, NOW);
      expect(report.links[0].sellerName, `alias=${JSON.stringify(alias)}`).toBe("실명");
    }
  });

  it("캠페인이 안 붙은 수동 링크도 목록에 남는다", async () => {
    const { prisma } = prismaWith(
      [link({ label: "수동 링크", salesCampaignId: null, salesCampaign: null })],
      [humanRow("aaaa1111", "v1", 5)],
    );
    const report = await getInflowReport(prisma, NOW);

    expect(report.links[0].campaignName).toBeNull();
    expect(report.links[0].label).toBe("수동 링크");
    expect(report.links[0].clicks).toBe(5);
  });
});

describe("봇 · 방문 연인원", () => {
  it("봇은 클릭에서 빼고 따로 센다", async () => {
    const { prisma } = prismaWith(
      [link()],
      [
        humanRow("aaaa1111", "v1", 3),
        humanRow("aaaa1111", "v2", 1, new Date("2026-08-03")),
        { code: "aaaa1111", visitorHash: "bot1", isBot: true, _count: { _all: 7 }, _max: { occurredAt: new Date("2026-08-09") } },
      ],
    );
    const report = await getInflowReport(prisma, NOW);

    expect(report.links[0].clicks).toBe(4);
    expect(report.links[0].visitDays).toBe(2);
    expect(report.links[0].botClicks).toBe(7);
  });

  it("⚠️ visitDays 는 순 방문자가 아니라 **연인원**이다", async () => {
    // visitorHash = sha256(salt|IP|UA|**KST날짜**) — 날짜가 해시에 들어 있어 dedup 이
    // 하루 안에서만 성립한다. 같은 사람이 3일 동안 매일 누르면 해시가 3개 생기므로
    // 여기서 3 이 된다. 필드명을 uniqueVisitors 로 되돌리면 라벨이 다시 거짓말을 한다.
    const { prisma } = prismaWith(
      [link()],
      [
        humanRow("aaaa1111", "sameperson-0801", 1),
        humanRow("aaaa1111", "sameperson-0802", 1),
        humanRow("aaaa1111", "sameperson-0803", 1),
      ],
    );
    const report = await getInflowReport(prisma, NOW);

    expect(report.links[0].clicks).toBe(3);
    expect(report.links[0].visitDays).toBe(3); // 사람은 1명이지만 연인원은 3
  });

  it("마지막 클릭은 사람 기준이다", async () => {
    // 봇 미리보기 시각이 "최근 반응" 으로 보이면 죽은 링크가 살아 있는 것처럼 읽힌다.
    const { prisma } = prismaWith(
      [link()],
      [
        humanRow("aaaa1111", "v1", 1, new Date("2026-08-02T05:00:00Z")),
        { code: "aaaa1111", visitorHash: "bot1", isBot: true, _count: { _all: 1 }, _max: { occurredAt: new Date("2026-08-09T05:00:00Z") } },
      ],
    );
    const report = await getInflowReport(prisma, NOW);
    expect(report.links[0].lastClickAt?.toISOString()).toBe("2026-08-02T05:00:00.000Z");
  });
});

describe("정산 조인 — 리포트는 시차를 담는다", () => {
  it("정산 전이면 금액이 전부 null 이다 (0 이 아니다)", async () => {
    // 🪤 0 으로 접으면 "아직 정산 전" 과 "정산했는데 0원" 이 구분되지 않는다.
    const { prisma } = prismaWith([link()], [humanRow("aaaa1111", "v1", 10)]);
    const report = await getInflowReport(prisma, NOW);
    const row = report.links[0];

    expect(row.clicks).toBe(10);
    expect(row.sales).toBeNull();
    expect(row.salesSource).toBeNull();
    expect(row.operatingProfit).toBeNull();
    expect(row.revenuePerClick).toBeNull();
    expect(row.profitPerClick).toBeNull();
  });

  it("정산이 붙으면 클릭당 매출·비용·순이익이 나온다", async () => {
    const { prisma } = prismaWith(
      [
        link({
          salesCampaign: campaign({
            settlementSales: 1_000_000,
            sellerExpense: 300_000,
            operatingProfit: 400_000,
            quantity: 40,
          }),
        }),
      ],
      [humanRow("aaaa1111", "v1", 100)],
    );
    const report = await getInflowReport(prisma, NOW);
    const row = report.links[0];

    expect(row.salesSource).toBe("settlement");
    expect(row.revenuePerClick).toBe(10_000);
    expect(row.costPerClick).toBe(3_000);
    expect(row.profitPerClick).toBe(4_000);
    expect(row.quantity).toBe(40);
  });

  it("수수료매출이 없으면 실매출이 있어도 sales·revenuePerClick 은 null 이다", async () => {
    const { prisma } = prismaWith(
      [link({ salesCampaign: campaign({ settlementSales: null, actualSales: 500_000 }) })],
      [humanRow("aaaa1111", "v1", 50)],
    );
    const report = await getInflowReport(prisma, NOW);

    expect(report.links[0].sales).toBeNull();
    expect(report.links[0].salesSource).toBeNull();
    expect(report.links[0].revenuePerClick).toBeNull();
  });

  it("행마다 수수료매출 유무가 갈려도 NaN 없이 값·null 이 그대로 나온다 (정렬·합계가 건너뛸 수 있는 형태)", async () => {
    const { prisma } = prismaWith(
      [
        link({ code: "aaaa1111", salesCampaign: campaign({ settlementSales: 200_000 }) }),
        link({ code: "bbbb2222", salesCampaign: campaign({ settlementSales: null, actualSales: 900_000 }) }),
      ],
      [humanRow("aaaa1111", "v1", 20), humanRow("bbbb2222", "v2", 20)],
    );
    const { links } = await getInflowReport(prisma, NOW);
    const byCode = Object.fromEntries(links.map((l) => [l.code, l]));

    expect(byCode.aaaa1111.revenuePerClick).toBe(10_000);
    expect(byCode.bbbb2222.revenuePerClick).toBeNull();
    const sum = links.reduce((acc, l) => acc + (l.sales ?? 0), 0);
    expect(sum).toBe(200_000);
    expect(links.some((l) => Number.isNaN(l.revenuePerClick as number))).toBe(false);
  });

  it("클릭이 0 이면 비율을 만들지 않는다", async () => {
    // 0 으로 나누면 Infinity 가 화면에 샌다.
    const { prisma } = prismaWith(
      [link({ salesCampaign: campaign({ settlementSales: 1_000_000, operatingProfit: 1 }) })],
      [],
    );
    const report = await getInflowReport(prisma, NOW);

    expect(report.links[0].clicks).toBe(0);
    expect(report.links[0].revenuePerClick).toBeNull();
    expect(report.links[0].profitPerClick).toBeNull();
  });

  it("영업이익은 영속된 값을 그대로 읽는다 (재계산하지 않는다)", async () => {
    // `campaign-financials.ts` 가 세금·운영비·기타비용까지 넣어 계산한 값이다.
    // 여기서 매출 - 셀러비용으로 다시 만들면 손익 리포트와 갈라진다.
    const { prisma } = prismaWith(
      [
        link({
          salesCampaign: campaign({
            settlementSales: 1_000_000,
            sellerExpense: 300_000,
            operatingProfit: 123_456, // 매출-비용(700,000) 과 일부러 다르게
          }),
        }),
      ],
      [humanRow("aaaa1111", "v1", 1)],
    );
    const report = await getInflowReport(prisma, NOW);
    expect(report.links[0].operatingProfit).toBe(123_456);
    expect(report.links[0].profitPerClick).toBe(123_456);
  });
});

describe("직전 회차 대비", () => {
  const twoRounds = (round2Clicks: number) => ({
    links: [
      link({ code: "r2", salesCampaign: campaign({ roundNumber: 2 }) }),
      link({ code: "r1", salesCampaign: campaign({ roundNumber: 1 }) }),
    ],
    grouped: [
      humanRow("r2", "a", round2Clicks),
      humanRow("r1", "b", 100),
    ],
  });

  it("같은 딜·셀러의 직전 회차 클릭을 붙인다", async () => {
    const { links, grouped } = twoRounds(150);
    const { prisma } = prismaWith(links, grouped);
    const report = await getInflowReport(prisma, NOW);

    expect(report.links.find((r) => r.code === "r2")?.previousRoundClicks).toBe(100);
  });

  it("1회차이거나 직전 회차 링크가 없으면 null 이다 (0 이 아니다)", async () => {
    // 🪤 0 으로 접으면 "직전에 클릭이 0이었다" 와 "비교 대상이 없다" 가 같아진다.
    const { prisma } = prismaWith(
      [link({ code: "r1", salesCampaign: campaign({ roundNumber: 1 }) })],
      [humanRow("r1", "a", 10)],
    );
    const first = await getInflowReport(prisma, NOW);
    expect(first.links[0].previousRoundClicks).toBeNull();

    const orphan = prismaWith(
      [link({ code: "r5", salesCampaign: campaign({ roundNumber: 5 }) })],
      [humanRow("r5", "a", 10)],
    );
    const gap = await getInflowReport(orphan.prisma, NOW);
    expect(gap.links[0].previousRoundClicks).toBeNull();
  });

  it("다른 셀러의 같은 회차를 끌어오지 않는다", async () => {
    // 음성 대조군 — 키가 딜·셀러를 안 보고 회차만 보면 여기서 걸린다.
    const { prisma } = prismaWith(
      [
        link({ code: "mine", salesCampaign: campaign({ roundNumber: 2 }) }),
        link({ code: "other", salesCampaign: campaign({ roundNumber: 1, sellerId: "s2" }) }),
      ],
      [humanRow("mine", "a", 10), humanRow("other", "b", 999)],
    );
    const report = await getInflowReport(prisma, NOW);
    expect(report.links.find((r) => r.code === "mine")?.previousRoundClicks).toBeNull();
  });
});

describe("판매 기간 묶음", () => {
  const stageOf = async (over: Record<string, unknown>, clicks = 0, now = NOW) => {
    const { prisma } = prismaWith([link(over)], clicks > 0 ? [humanRow("aaaa1111", "v1", clicks)] : []);
    return (await getInflowReport(prisma, now)).links[0].stage;
  };

  it("판매 중인데 클릭이 0 인 링크만 따로 뽑는다", async () => {
    expect(await stageOf({})).toBe("silent");
    expect(await stageOf({}, 3)).toBe("selling");
    // 끝난 캠페인의 클릭 0 은 지금 손쓸 일이 아니다.
    expect(await stageOf({ salesCampaign: campaign({ startDate: new Date("2026-06-01"), endDate: new Date("2026-06-10") }) })).toBe("closed");
    expect(await stageOf({ salesCampaign: campaign({ startDate: new Date("2026-08-06") }) })).toBe("upcoming");
    expect(await stageOf({ salesCampaignId: null, salesCampaign: null })).toBe("unlinked");
    // 기간 미정이면 자리 채움 날짜로 판매중이라 하지 않는다.
    expect(await stageOf({ salesCampaign: campaign({ periodPlaceholderAt: new Date("2026-08-01") }) })).toBe("upcoming");
  });

  it("종료일 당일은 밤까지 판매중이고, 자정이 지나면 마감이다 (KST)", async () => {
    expect(await stageOf({}, 3, new Date("2026-08-10T14:59:00Z"))).toBe("selling");
    expect(await stageOf({}, 3, new Date("2026-08-10T15:01:00Z"))).toBe("closed");
  });
});

describe("날짜별 클릭 (판매 시작일 = 1일째)", () => {
  const dailyOf = async (grouped: GroupRow[], now = NOW) =>
    (await getInflowReport(prismaWith([link()], grouped).prisma, now)).links[0].dailyClicks;

  it("KST 날짜로 나누고, 오지 않은 날은 채우지 않는다", async () => {
    // now = 08-05 → 1~5일째까지만. 08-02 15:30Z 는 한국 시각으로 08-03 이다.
    expect(
      await dailyOf([
        humanRow("aaaa1111", "a", 4, new Date("2026-08-01T03:00:00Z")),
        humanRow("aaaa1111", "b", 2, new Date("2026-08-01T09:00:00Z")),
        humanRow("aaaa1111", "c", 1, new Date("2026-08-02T15:30:00Z")),
      ]),
    ).toEqual([6, 0, 1, 0, 0]);
  });

  it("시작 전 클릭·봇 클릭은 세지 않고, 14일까지만 본다", async () => {
    const days = await dailyOf(
      [
        humanRow("aaaa1111", "pre", 9, new Date("2026-07-31T03:00:00Z")),
        { ...humanRow("aaaa1111", "bot", 7, new Date("2026-08-01T03:00:00Z")), isBot: true },
        humanRow("aaaa1111", "last", 1, new Date("2026-08-14T03:00:00Z")),
        humanRow("aaaa1111", "after", 5, new Date("2026-08-15T03:00:00Z")),
      ],
      new Date("2026-09-01T00:00:00Z"),
    );
    expect(days).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  });

  it("아직 시작 전이면 비어 있다", async () => {
    expect(await dailyOf([], new Date("2026-07-20T00:00:00Z"))).toEqual([]);
  });
});
