import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  campaignDeal: { findMany: vi.fn() },
  priceMonitorSnapshot: { findMany: vi.fn() },
}));
const fetchAllMarketPricesMock = vi.hoisted(() => vi.fn());
const evaluateMarketPriceMock = vi.hoisted(() => vi.fn());
const upsertDailyMock = vi.hoisted(() => vi.fn());
const officialMallMock = vi.hoisted(() => vi.fn());
const updateEvidenceMock = vi.hoisted(() => vi.fn());
const findLabelsMock = vi.hoisted(() => vi.fn());
const buildSearchQueryMock = vi.hoisted(() => vi.fn());
const resolveMonitorFieldsMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/prisma", () => ({ getPrisma: () => prismaMock }));
vi.mock("@/lib/cron-auth", () => ({ verifyCronAuth: () => true }));
vi.mock("@/lib/system-task-status", () => ({
  withSystemTaskStatus: (_key: string, handler: (request: Request) => Promise<Response>) => handler,
}));
vi.mock("@/lib/cron-error-text", () => ({ describeErrorChain: (error: unknown) => String(error) }));
vi.mock("@/lib/price-monitor/query-builder", () => ({
  buildMonitorWindowWhere: () => ({}),
  buildSearchQuery: (...args: unknown[]) => buildSearchQueryMock(...args),
  inferQuantityFromName: () => null,
  resolveMonitorFields: (...args: unknown[]) => resolveMonitorFieldsMock(...args),
}));
vi.mock("@/lib/price-monitor/pipeline", () => ({
  evaluateMarketPrice: (...args: unknown[]) => evaluateMarketPriceMock(...args),
}));
vi.mock("@/lib/price-monitor/market-fetch", () => ({
  fetchAllMarketPrices: (...args: unknown[]) => fetchAllMarketPricesMock(...args),
}));
vi.mock("@/repositories/priceMonitorSnapshotRepository", () => ({
  priceMonitorSnapshotRepository: {
    upsertDaily: (...args: unknown[]) => upsertDailyMock(...args),
    updateEvidence: (...args: unknown[]) => updateEvidenceMock(...args),
    parseEvidence: (row: { evidence: unknown }) => (typeof row.evidence === "string" ? JSON.parse(row.evidence) : row.evidence),
  },
}));

vi.mock("@/lib/price-monitor/official-mall-check", () => ({
  checkOfficialMallPrices: (...args: unknown[]) => officialMallMock(...args),
}));
vi.mock("@/repositories/priceMatchLabelRepository", () => ({
  priceMatchLabelRepository: { findByRootDealIds: (...args: unknown[]) => findLabelsMock(...args) },
}));

import { GET } from "./route";

const RESOLVED_FIELDS = {
  dealName: "테스트 딜",
  coreDealName: "테스트 딜",
  brandName: "테스트 브랜드",
  searchKeyword: "테스트 상품",
  modelName: null,
  unit: null,
  unitQuantity: null,
  childDealName: null,
  parentDealName: null,
};

describe("GET /api/cron/price-monitoring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    officialMallMock.mockResolvedValue({ total: 0, saved: 0, failed: 0 });
    updateEvidenceMock.mockReset();
    prismaMock.campaignDeal.findMany.mockResolvedValue([
      {
        campaign: { id: "campaign-1", shippingFee: null, freeShippingThreshold: null },
        deal: {
          id: "deal-1",
          dealName: "테스트 딜",
          brandName: "테스트 브랜드",
          unit: null,
          unitQuantity: null,
          sellingPrice: 10000,
          supplementaryInfo: null,
          monitorEnabled: true,
          parentDealId: null,
          parentDeal: null,
        },
      },
    ]);
    fetchAllMarketPricesMock.mockResolvedValue({
      allItems: [],
      minItem: null,
      errors: { naver: "NAVER_SEARCH_CLIENT_ID/SECRET 미설정", coupang: null, kakao: null },
      sources: {
        naver: { status: "error", checkedAt: "2026-11-13T04:00:00.000Z", itemCount: 0 },
        coupang: { status: "disabled", checkedAt: "2026-11-13T04:00:00.000Z", itemCount: 0 },
        kakao: { status: "empty", checkedAt: "2026-11-13T04:00:00.000Z", itemCount: 0 },
      },
    });
    evaluateMarketPriceMock.mockReturnValue({
      verdict: "NO_DATA",
      minValidItem: null,
      minConfidentItem: null,
      ourUnitPrice: null,
      validCount: 0,
      allScored: [],
    });
    prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue([]);
    upsertDailyMock.mockResolvedValue({ id: "saved-row" });
    findLabelsMock.mockResolvedValue(new Map());
    buildSearchQueryMock.mockReturnValue("테스트 상품");
    resolveMonitorFieldsMock.mockReturnValue(RESOLVED_FIELDS);
  });

  it("루트 딜의 오너 표시와 브랜드·회사 이름을 판정에 넘긴다(3축 판정 2026-11-13)", async () => {
    prismaMock.campaignDeal.findMany.mockResolvedValue([
      {
        campaign: { id: "campaign-1", shippingFee: null, freeShippingThreshold: null },
        deal: {
          id: "option-1",
          dealName: "테스트 딜 - 2박스",
          brandName: null,
          unit: "박스",
          unitQuantity: 2,
          sellingPrice: 10000,
          supplementaryInfo: null,
          monitorEnabled: true,
          parentDealId: "root-1",
          monitorBrandAliases: null,
          parentDeal: {
            dealName: "테스트 딜",
            brandName: "테스트 브랜드",
            supplementaryInfo: null,
            unit: "박스",
            monitorBrandAliases: "제조사A\n제조사B",
          },
        },
      },
    ]);
    const labels = [{ nameKey: "몰|상품", urlKey: null, label: "DIFFERENT" }];
    findLabelsMock.mockResolvedValue(new Map([["root-1", labels]]));

    await GET(new Request("http://localhost/api/cron/price-monitoring"));

    expect(findLabelsMock).toHaveBeenCalledWith(["root-1"]);
    expect(evaluateMarketPriceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        brandIdentities: ["테스트 브랜드", "제조사A", "제조사B"],
        ownerLabels: labels,
      }),
    );
  });

  it("성공 응답 최상위 targets 는 summary.total 과 같다(사고 정상화 증거용)", async () => {
    const response = await GET(new Request("http://localhost/api/cron/price-monitoring"));
    const body = await response.json();

    expect(body.summary.total).toBeGreaterThan(0);
    expect(body.targets).toBe(body.summary.total);
  });

  it("확인 대상이 0건이어도 targets: 0 을 싣는다", async () => {
    prismaMock.campaignDeal.findMany.mockResolvedValue([]);
    const body = await (await GET(new Request("http://localhost/api/cron/price-monitoring"))).json();

    expect(body.summary.total).toBe(0);
    expect(body.targets).toBe(0);
  });

  it("소스 상태를 evidence.sourceStates에 저장하고 부분 수집을 summary에 집계한다", async () => {
    const response = await GET(new Request("http://localhost/api/cron/price-monitoring"));
    const body = await response.json();

    expect(fetchAllMarketPricesMock).toHaveBeenCalledWith(
      "테스트 상품",
      expect.objectContaining({ deadlineAt: expect.any(Number) }),
    );
    expect(upsertDailyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        evidence: expect.objectContaining({
          sourceErrors: { naver: "NAVER_SEARCH_CLIENT_ID/SECRET 미설정", coupang: null, kakao: null },
          sourceStates: expect.objectContaining({
            naver: expect.objectContaining({ status: "error" }),
            coupang: expect.objectContaining({ status: "disabled" }),
          }),
        }),
      }),
    );
    expect(body.summary).toMatchObject({ sourceFailures: 1, partial: 1, failed: 0 });
    expect(body).toMatchObject({ success: true, failed: false });
  });

  it("사용 가능한 모든 소스가 실패하면 실행 상태도 실패로 선언한다", async () => {
    fetchAllMarketPricesMock.mockResolvedValue({
      allItems: [],
      minItem: null,
      errors: { naver: "수집 시간 제한", coupang: null, kakao: "HTTP 503" },
      sources: {
        naver: { status: "error", checkedAt: new Date().toISOString(), itemCount: 0 },
        coupang: { status: "disabled", checkedAt: new Date().toISOString(), itemCount: 0 },
        kakao: { status: "error", checkedAt: new Date().toISOString(), itemCount: 0 },
      },
    });

    const body = await (await GET(new Request("http://localhost/api/cron/price-monitoring"))).json();

    expect(body).toMatchObject({ success: false, failed: true });
    expect(body.summary).toMatchObject({ failed: 0, unprocessed: 0, collectionFailures: 1 });
    expect(body.failureReason).toContain("전체 소스 조회 실패");
    expect(upsertDailyMock).toHaveBeenCalledWith(expect.objectContaining({
      evidence: expect.objectContaining({ sourceErrors: expect.objectContaining({ naver: "수집 시간 제한", kakao: "HTTP 503" }) }),
    }));
  });

  it("전체 budget은 대상 조회 전부터 시작하고 최근 실수집 이력이 없는 만료 대상은 네트워크 없이 실패 증거를 저장한다", async () => {
    const target = {
      campaign: { id: "campaign-1", shippingFee: null, freeShippingThreshold: null },
      deal: {
        id: "deal-1",
        dealName: "테스트 딜",
        brandName: "테스트 브랜드",
        unit: null,
        unitQuantity: null,
        sellingPrice: 10000,
        supplementaryInfo: null,
        monitorEnabled: true,
        parentDealId: null,
        parentDeal: null,
      },
    };
    const realNow = Date.now();
    let currentNow = realNow;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => currentNow);
    prismaMock.campaignDeal.findMany.mockImplementation(async () => {
      currentNow = realNow + 240_001;
      return [target, { ...target, campaign: { ...target.campaign, id: "campaign-2" } }];
    });

    try {
      const response = await GET(new Request("http://localhost/api/cron/price-monitoring"));
      const body = await response.json();

      expect(fetchAllMarketPricesMock).not.toHaveBeenCalled();
      expect(upsertDailyMock).toHaveBeenCalledTimes(2);
      expect(upsertDailyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          evidence: expect.objectContaining({
            sourceErrors: {
              naver: expect.stringContaining("예산"),
              coupang: expect.stringContaining("예산"),
              kakao: expect.stringContaining("예산"),
            },
            sourceStates: expect.objectContaining({
              naver: expect.objectContaining({ status: "error", itemCount: 0 }),
              coupang: expect.objectContaining({ status: "error", itemCount: 0 }),
              kakao: expect.objectContaining({ status: "error", itemCount: 0 }),
            }),
          }),
        }),
      );
      expect(body).toMatchObject({ success: false, failed: true });
      expect(body.summary).toMatchObject({ total: 2, unprocessed: 2, sourceFailures: 6, partial: 2, failed: 0 });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("공식몰 확인 결과는 따로 싣고, 그 실패로 최저가 점검을 실패 처리하지 않는다", async () => {
    officialMallMock.mockResolvedValue({ total: 2, saved: 1, failed: 1 });
    const body = await (await GET(new Request("http://localhost/api/cron/price-monitoring"))).json();
    expect(body.officialMall).toEqual({ total: 2, saved: 1, failed: 1 });
    expect(body.failed).toBe(false);
  });

  it("대상 사이에 고정 300ms 지연을 넣지 않는다", async () => {
    const timeoutSpy = vi.spyOn(globalThis, "setTimeout");

    try {
      await GET(new Request("http://localhost/api/cron/price-monitoring"));
      expect(timeoutSpy.mock.calls.some(([, delay]) => delay === 300)).toBe(false);
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it("수집 중 예산이 만료되면 저장하더라도 실행을 미완료로 보고한다", async () => {
    const realNow = Date.now();
    let currentNow = realNow;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => currentNow);
    fetchAllMarketPricesMock.mockImplementation(async () => {
      currentNow = realNow + 240_001;
      return {
        allItems: [],
        minItem: null,
        errors: { naver: null, coupang: null, kakao: null },
        sources: {
          naver: { status: "empty", checkedAt: "2026-11-13T04:00:00.000Z", itemCount: 0 },
          coupang: { status: "empty", checkedAt: "2026-11-13T04:00:00.000Z", itemCount: 0 },
          kakao: { status: "empty", checkedAt: "2026-11-13T04:00:00.000Z", itemCount: 0 },
        },
      };
    });

    try {
      const response = await GET(new Request("http://localhost/api/cron/price-monitoring"));
      const body = await response.json();

      expect(upsertDailyMock).toHaveBeenCalledTimes(1);
      expect(body).toMatchObject({ success: false, failed: true });
      expect(body.summary).toMatchObject({ total: 1, failed: 0, unprocessed: 1 });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("일부 대상 저장 실패는 summary와 실행 실패 선언에 함께 반영한다", async () => {
    const target = {
      campaign: { id: "campaign-1", shippingFee: null, freeShippingThreshold: null },
      deal: {
        id: "deal-1",
        dealName: "테스트 딜",
        brandName: "테스트 브랜드",
        unit: null,
        unitQuantity: null,
        sellingPrice: 10000,
        supplementaryInfo: null,
        monitorEnabled: true,
        parentDealId: null,
        parentDeal: null,
      },
    };
    prismaMock.campaignDeal.findMany.mockResolvedValue([
      target,
      { ...target, campaign: { ...target.campaign, id: "campaign-2" } },
    ]);
    upsertDailyMock.mockRejectedValueOnce(new Error("snapshot write failed"));

    const response = await GET(new Request("http://localhost/api/cron/price-monitoring"));
    const body = await response.json();

    expect(body).toMatchObject({ success: false, failed: true });
    expect(body.summary).toMatchObject({ total: 2, failed: 1, unprocessed: 0 });
    expect(body.summary.OK + body.summary.NO_DATA).toBe(1);
  });

  describe("네이버 조회 실패", () => {
    const at = "2026-11-13T04:00:00.000Z";
    const fetched = (naver: "ok" | "empty" | "error" | "disabled") => ({
      allItems: [],
      minItem: null,
      errors: { naver: naver === "error" ? "Apify 요청 시간 제한" : null, coupang: null, kakao: null },
      sources: {
        naver: { status: naver, checkedAt: at, itemCount: 0 },
        coupang: { status: "disabled", checkedAt: at, itemCount: 0 },
        kakao: { status: "ok", checkedAt: at, itemCount: 3 },
      },
    });
    const judged = (verdict: string) => ({ verdict, ourUnitPrice: 10000, minValidItem: null, validCount: 1, allScored: [] });
    const row = (naver: "ok" | "empty" | "error" | "disabled", verdict: string, snapshotDate = "2026-11-12", dealId = "deal-1") => {
      const { errors, sources } = fetched(naver);
      return { id: `${dealId}-${snapshotDate}`, dealId, snapshotDate, verdict, evidence: { sourceErrors: errors, sourceStates: sources } };
    };
    const callGet = async () => (await GET(new Request("http://localhost/api/cron/price-monitoring"))).json();
    const manyTargets = async (count: number) => {
      const [base] = await prismaMock.campaignDeal.findMany();
      prismaMock.campaignDeal.findMany.mockResolvedValue(
        Array.from({ length: count }, (_, i) => ({ ...base, deal: { ...base.deal, id: `deal-${i + 1}`, dealName: `딜 ${i + 1}` } })),
      );
      resolveMonitorFieldsMock.mockImplementation((deal: { dealName: string }) => ({ ...RESOLVED_FIELDS, searchKeyword: deal.dealName }));
      buildSearchQueryMock.mockImplementation(({ searchKeyword }: { searchKeyword: string }) => searchKeyword);
    };

    it.each(["NO_DATA", "OK", "TIE", "REVIEW"])("네이버만 실패한 %s 는 최근 확정 판정을 덮지 않는다", async (verdict) => {
      fetchAllMarketPricesMock.mockResolvedValue(fetched("error"));
      evaluateMarketPriceMock.mockReturnValue(judged(verdict));
      prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue([row("ok", "VIOLATED")]);
      const body = await callGet();
      expect(upsertDailyMock).not.toHaveBeenCalled();
      expect(body.summary).toMatchObject({ unprocessed: 0, keptPrevious: 1 });
      // 판정은 그대로 두고 오늘 시도와 네이버 실패만 지킨 행에 남긴다.
      const [id, evidence] = updateEvidenceMock.mock.calls[0];
      expect(id).toBe("deal-1-2026-11-12");
      expect(evidence).toMatchObject({
        sourceStates: { naver: { status: "ok" } },
        lastCheck: { date: body.snapshotDate, naverTriedOn: body.snapshotDate, sourceStates: { naver: { status: "error" } } },
      });
    });

    it("최신 행이 이미 네이버를 못 본 행이면 더 오래된 확정 판정이 있어도 오늘 행을 쓴다", async () => {
      fetchAllMarketPricesMock.mockResolvedValue(fetched("error"));
      prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue([row("ok", "OK", "2026-11-10"), row("error", "OK", "2026-11-12")]);
      await callGet();
      expect(upsertDailyMock).toHaveBeenCalledWith(expect.objectContaining({ verdict: "NO_DATA" }));
    });

    it("앞 캠페인에서 저장한 검토 판정을 뒤 캠페인의 예산 만료가 덮지 않는다", async () => {
      const [base] = await prismaMock.campaignDeal.findMany();
      prismaMock.campaignDeal.findMany.mockResolvedValue([base, { ...base, campaign: { ...base.campaign, id: "campaign-2" } }]);
      fetchAllMarketPricesMock.mockResolvedValue(fetched("error"));
      evaluateMarketPriceMock.mockReturnValueOnce(judged("REVIEW"));
      const start = Date.now();
      let now = start;
      const spy = vi.spyOn(Date, "now").mockImplementation(() => now);
      upsertDailyMock.mockImplementation(async () => { now = start + 240_001; return { id: "saved-row" }; });
      try {
        await callGet();
        expect(upsertDailyMock).toHaveBeenCalledTimes(1);
        expect(upsertDailyMock).toHaveBeenCalledWith(expect.objectContaining({ verdict: "REVIEW" }));
      } finally {
        spy.mockRestore();
      }
    });

    it("대상이 정확히 세 건이고 모두 실패해도 회차는 실패로 보고한다", async () => {
      await manyTargets(3);
      fetchAllMarketPricesMock.mockResolvedValue(fetched("error"));
      expect(await callGet()).toMatchObject({ success: false, summary: { naverFailed: 3, naverSkipped: 0 } });
    });

    it.each([[["deal-1", "deal-2", "deal-3"]], [["deal-4", "deal-5", "deal-6"]]])(
      "늘 실패하는 %s 가 있어도 나머지 딜은 이틀 연속 밀리지 않는다",
      async (broken) => {
        await manyTargets(6);
        const rows = new Map<string, { id: string; dealId: string; snapshotDate: string; verdict: string; evidence: unknown }>();
        const nameToId = (query: string) => query.replace("딜 ", "deal-");
        const calls: string[] = [];
        let day = 0;
        fetchAllMarketPricesMock.mockImplementation(async (query: string, options: { skipNaverReason?: string }) => {
          if (options.skipNaverReason) {
            const result = fetched("error");
            return { ...result, errors: { ...result.errors, naver: options.skipNaverReason } };
          }
          calls.push(nameToId(query));
          return fetched(day > 0 && broken.includes(nameToId(query)) ? "error" : "ok");
        });
        evaluateMarketPriceMock.mockReturnValue(judged("OK"));
        upsertDailyMock.mockImplementation(async (input: { dealId: string; snapshotDate: string; verdict: string; evidence: unknown }) => {
          const saved = { ...input, id: `${input.dealId}:${input.snapshotDate}` };
          rows.set(saved.id, saved);
          return saved;
        });
        updateEvidenceMock.mockImplementation(async (id: string, evidence: unknown) => { rows.set(id, { ...rows.get(id)!, evidence }); });
        prismaMock.priceMonitorSnapshot.findMany.mockImplementation(async ({ where }: { where: { snapshotDate: { gte: string } } }) =>
          [...rows.values()].filter((saved) => saved.snapshotDate >= where.snapshotDate.gte),
        );
        vi.useFakeTimers({ toFake: ["Date"] });
        const missedDays: number[] = [];
        try {
          for (day = 0; day < 12; day += 1) {
            vi.setSystemTime(new Date(Date.UTC(2026, 10, 13 + day, 4)));
            calls.length = 0;
            await callGet();
            const healthy = [1, 2, 3, 4, 5, 6].map((n) => `deal-${n}`).filter((id) => !broken.includes(id));
            if (!healthy.every((id) => calls.includes(id))) missedDays.push(day);
          }
          // 실패가 처음 난 날과 7일 보관이 끝난 날은 지난 실패를 모르므로 하루 밀릴 수 있다.
          expect(missedDays.length).toBeLessThanOrEqual(2);
          expect(missedDays.some((missed, i) => i > 0 && missed - missedDays[i - 1] === 1)).toBe(false);
        } finally {
          vi.useRealTimers();
        }
      },
    );

    it("일부 상품만 거부된 네이버 응답은 실패로 보지 않는다", async () => {
      await manyTargets(4);
      const partial = fetched("error");
      partial.sources.naver.itemCount = 9;
      fetchAllMarketPricesMock.mockResolvedValue(partial);
      evaluateMarketPriceMock.mockReturnValue(judged("OK"));
      const body = await callGet();
      expect(upsertDailyMock).toHaveBeenCalledTimes(4);
      expect(upsertDailyMock).toHaveBeenCalledWith(expect.objectContaining({ verdict: "OK" }));
      expect(body).toMatchObject({ success: true, summary: { naverFailed: 0, naverSkipped: 0 } });
    });

    it.each(["OK", "TIE", "NO_DATA"])("네이버 없이 찾은 검토 후보는 이전 %s 판정 뒤에 가리지 않는다", async (previous) => {
      fetchAllMarketPricesMock.mockResolvedValue(fetched("error"));
      evaluateMarketPriceMock.mockReturnValue(judged("REVIEW"));
      prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue([row("ok", previous)]);
      await callGet();
      expect(upsertDailyMock).toHaveBeenCalledWith(expect.objectContaining({ verdict: "REVIEW" }));
    });

    it("건너뛴 대상은 문구가 아니라 표시로 남긴다", async () => {
      await manyTargets(4);
      fetchAllMarketPricesMock.mockResolvedValue(fetched("error"));
      await callGet();
      const flags = upsertDailyMock.mock.calls.map(([saved]) => (saved as { evidence: { naverSkipped?: boolean } }).evidence.naverSkipped);
      expect(flags).toEqual([undefined, undefined, undefined, true]);
    });

    it("네이버가 실패해도 다른 소스에서 찾은 위반은 오늘 행으로 저장한다", async () => {
      fetchAllMarketPricesMock.mockResolvedValue(fetched("error"));
      evaluateMarketPriceMock.mockReturnValue(judged("VIOLATED"));
      prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue([row("ok", "OK")]);
      const body = await callGet();
      expect(upsertDailyMock).toHaveBeenCalledWith(expect.objectContaining({ verdict: "VIOLATED" }));
      expect(body.summary).toMatchObject({ VIOLATED: 1, keptPrevious: 0 });
    });

    it.each([["OK", "NO_DATA"], ["TIE", "NO_DATA"], ["REVIEW", "REVIEW"]])(
      "유지할 판정이 없으면 네이버 없이 나온 %s 를 %s 로 저장한다",
      async (verdict, stored) => {
        fetchAllMarketPricesMock.mockResolvedValue(fetched("error"));
        evaluateMarketPriceMock.mockReturnValue(judged(verdict));
        const body = await callGet();
        const saved = upsertDailyMock.mock.calls[0][0] as { verdict: string; evidence: Record<string, unknown> };
        expect(saved.verdict).toBe(stored);
        expect(saved.evidence.verdictWithoutNaver).toBe(verdict === stored ? undefined : verdict);
        expect(body.summary).toMatchObject({ [stored]: 1, keptPrevious: 0 });
      },
    );

    it.each(["ok", "empty", "disabled"] as const)("네이버 상태가 %s 면 정상 판정을 그대로 저장한다", async (status) => {
      fetchAllMarketPricesMock.mockResolvedValue(fetched(status));
      evaluateMarketPriceMock.mockReturnValue(judged("OK"));
      prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue([row("ok", "VIOLATED")]);
      await callGet();
      expect(upsertDailyMock).toHaveBeenCalledWith(expect.objectContaining({ verdict: "OK" }));
    });

    it.each([["객체", (v: unknown) => v], ["문자열", (v: unknown) => JSON.stringify(v)]])(
      "네이버를 못 본 옛 행은 지킬 판정으로 세지 않는다(evidence %s)",
      async (_label, encode) => {
        fetchAllMarketPricesMock.mockResolvedValue(fetched("error"));
        const blind = row("error", "OK");
        prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue([{ ...blind, evidence: encode(blind.evidence) }]);
        const body = await callGet();
        expect(upsertDailyMock).toHaveBeenCalledTimes(1);
        expect(body.summary).toMatchObject({ keptPrevious: 0 });
      },
    );

    it("세 번 연달아 실패하면 나머지는 네이버를 부르지 않고, 회차는 실패로 보고한다", async () => {
      await manyTargets(5);
      fetchAllMarketPricesMock.mockResolvedValue(fetched("error"));
      const body = await callGet();
      const skipped = fetchAllMarketPricesMock.mock.calls.map(([, options]) => Boolean((options as { skipNaverReason?: string }).skipNaverReason));
      expect(skipped).toEqual([false, false, false, true, true]);
      expect(body).toMatchObject({ success: false, failed: true });
      expect(body.failureReason).toBe("네이버 조회가 연속 실패해 멈췄고, 5건은 네이버 가격을 확인하지 못했습니다.");
      expect(body.summary).toMatchObject({ total: 5, unprocessed: 0, naverSkipped: 2 });
    });

    it("중간에 한 번 성공하면 연속 실패 수를 다시 센다", async () => {
      await manyTargets(6);
      for (const status of ["error", "error", "ok", "error", "error", "ok"] as const) {
        fetchAllMarketPricesMock.mockResolvedValueOnce(fetched(status));
      }
      const body = await callGet();
      expect(body.summary).toMatchObject({ total: 6, naverSkipped: 0 });
      expect(body.success).toBe(true);
    });
  });

  describe("예산 만료 시 이전 판정 유지", () => {
    // 이 묶음은 예산만 본다 — 네이버 실패가 따로 판정을 지키는 동작과 섞이지 않게 네이버는 정상 0건으로 둔다.
    beforeEach(() => {
      const state = (status: string) => ({ status, checkedAt: "2026-11-13T04:00:00.000Z", itemCount: 0 });
      fetchAllMarketPricesMock.mockResolvedValue({
        allItems: [],
        minItem: null,
        errors: { naver: null, coupang: null, kakao: "KakaoGift status 500" },
        sources: { naver: state("empty"), coupang: state("disabled"), kakao: state("error") },
      });
    });
    const mkTarget = (dealId: string, campaignId = "campaign-1") => ({
      campaign: { id: campaignId, shippingFee: null, freeShippingThreshold: null },
      deal: {
        id: dealId,
        dealName: "테스트 딜",
        brandName: "테스트 브랜드",
        unit: null,
        unitQuantity: null,
        sellingPrice: 10000,
        supplementaryInfo: null,
        monitorEnabled: true,
        parentDealId: null,
        parentDeal: null,
      },
    });
    const realRow = (dealId: string, snapshotDate: string) => ({
      dealId,
      snapshotDate,
      verdict: "OK",
      evidence: JSON.stringify({ sourceErrors: { naver: null, coupang: null, kakao: null } }),
    });
    const expiredRow = (dealId: string, snapshotDate: string) => ({
      dealId,
      snapshotDate,
      verdict: "NO_DATA",
      evidence: {
        sourceErrors: {
          naver: "수집 예산이 만료되어 조회하지 못했습니다.",
          coupang: "수집 예산이 만료되어 조회하지 못했습니다.",
          kakao: "수집 예산이 만료되어 조회하지 못했습니다.",
        },
      },
    });
    const callGet = async () => (await GET(new Request("http://localhost/api/cron/price-monitoring"))).json();
    const expireDuringTargetLookup = () => {
      const realNow = Date.now();
      let currentNow = realNow;
      const spy = vi.spyOn(Date, "now").mockImplementation(() => currentNow);
      return { spy, expire: () => { currentNow = realNow + 240_001; } };
    };

    it("만료된 대상에 최근 실수집 행이 있으면 오늘 행을 쓰지 않고 실패는 그대로 선언한다", async () => {
      const { spy, expire } = expireDuringTargetLookup();
      prismaMock.campaignDeal.findMany.mockImplementation(async () => {
        expire();
        return [mkTarget("deal-1")];
      });
      prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue([realRow("deal-1", "2026-11-10")]);
      try {
        const body = await callGet();
        expect(fetchAllMarketPricesMock).not.toHaveBeenCalled();
        expect(upsertDailyMock).not.toHaveBeenCalled();
        expect(body).toMatchObject({ success: false, failed: true });
        expect(body.summary).toMatchObject({ unprocessed: 1, keptPrevious: 1 });
      } finally {
        spy.mockRestore();
      }
    });

    it("이력이 만료 행뿐이면 실수집 이력이 없는 것으로 보아 실패 증거 행을 쓴다", async () => {
      const { spy, expire } = expireDuringTargetLookup();
      prismaMock.campaignDeal.findMany.mockImplementation(async () => {
        expire();
        return [mkTarget("deal-1")];
      });
      prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue([expiredRow("deal-1", "2026-11-12")]);
      try {
        const body = await callGet();
        expect(upsertDailyMock).toHaveBeenCalledTimes(1);
        expect(body.summary).toMatchObject({ unprocessed: 1, keptPrevious: 0 });
      } finally {
        spy.mockRestore();
      }
    });

    it("수집 중 만료로 NO_DATA 가 되어도 최근 실수집 행이 있으면 유지한다", async () => {
      const { spy, expire } = expireDuringTargetLookup();
      fetchAllMarketPricesMock.mockImplementation(async () => {
        expire();
        return {
          allItems: [],
          minItem: null,
          errors: { naver: "Apify 요청 시간 제한", coupang: null, kakao: null },
          sources: {
            naver: { status: "error", checkedAt: "2026-11-13T04:00:00.000Z", itemCount: 0 },
            coupang: { status: "disabled", checkedAt: "2026-11-13T04:00:00.000Z", itemCount: 0 },
            kakao: { status: "empty", checkedAt: "2026-11-13T04:00:00.000Z", itemCount: 0 },
          },
        };
      });
      prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue([realRow("deal-1", "2026-11-12")]);
      try {
        const body = await callGet();
        expect(upsertDailyMock).not.toHaveBeenCalled();
        expect(body).toMatchObject({ success: false, failed: true });
        expect(body.summary).toMatchObject({ unprocessed: 1, keptPrevious: 1 });
      } finally {
        spy.mockRestore();
      }
    });

    it("예산이 남아 일부 소스만 성공해도 오늘 행을 정상 저장한다", async () => {
      prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue([realRow("deal-1", "2026-11-12")]);
      const body = await callGet();
      expect(upsertDailyMock).toHaveBeenCalledTimes(1);
      expect(body.summary).toMatchObject({ keptPrevious: 0, partial: 1 });
    });

    it("마지막 실수집 날짜 오름차순으로 처리하고 이력 없는 대상이 먼저, 동률은 id 순이다", async () => {
      prismaMock.campaignDeal.findMany.mockResolvedValue([
        mkTarget("deal-d"),
        mkTarget("deal-c"),
        mkTarget("deal-b"),
        mkTarget("deal-a"),
        mkTarget("deal-e"),
      ]);
      prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue([
        realRow("deal-d", "2026-11-12"),
        realRow("deal-c", "2026-11-10"),
        realRow("deal-b", "2026-11-10"),
        expiredRow("deal-a", "2026-11-12"),
        expiredRow("deal-a", "2026-11-11"),
      ]);
      await callGet();
      const order = upsertDailyMock.mock.calls.map(([input]) => (input as { dealId: string }).dealId);
      expect(order).toEqual(["deal-a", "deal-e", "deal-b", "deal-c", "deal-d"]);
    });

    it("같은 딜이 두 캠페인에 걸려 있으면 다른 캠페인 이름으로 남은 이력도 그 딜의 이력이다", async () => {
      const { spy, expire } = expireDuringTargetLookup();
      prismaMock.campaignDeal.findMany.mockImplementation(async () => {
        expire();
        return [mkTarget("deal-1", "campaign-1"), mkTarget("deal-1", "campaign-2")];
      });
      prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue([
        { ...realRow("deal-1", "2026-11-12"), campaignId: "campaign-2" },
      ]);
      try {
        const body = await callGet();
        expect(upsertDailyMock).not.toHaveBeenCalled();
        expect(body.summary).toMatchObject({ unprocessed: 2, keptPrevious: 2 });
      } finally {
        spy.mockRestore();
      }
    });

    it("오늘 앞 캠페인에서 실수집한 판정을 뒤 캠페인의 예산 만료가 덮지 않는다(이전 이력 없음)", async () => {
      const { spy, expire } = expireDuringTargetLookup();
      prismaMock.campaignDeal.findMany.mockResolvedValue([mkTarget("deal-1", "campaign-1"), mkTarget("deal-1", "campaign-2")]);
      evaluateMarketPriceMock.mockReturnValueOnce({
        verdict: "VIOLATED", ourUnitPrice: 10000, minValidItem: { totalPrice: 9000 }, validCount: 1, allScored: [],
      });
      upsertDailyMock.mockImplementation(async () => { expire(); return { id: "saved-row" }; });
      try {
        const body = await callGet();
        expect(upsertDailyMock).toHaveBeenCalledTimes(1);
        expect(upsertDailyMock).toHaveBeenCalledWith(expect.objectContaining({ campaignId: "campaign-1", verdict: "VIOLATED" }));
        expect(body.summary).toMatchObject({ VIOLATED: 1, unprocessed: 1, keptPrevious: 1 });
      } finally {
        spy.mockRestore();
      }
    });

    it("이력은 오늘부터 7일 전까지만 조회한다 — 그보다 오래된 판정은 유지 대상이 아니다", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-13T04:00:00.000Z") });
      try {
        prismaMock.campaignDeal.findMany.mockResolvedValue([mkTarget("deal-1")]);
        await callGet();
        const [query] = prismaMock.priceMonitorSnapshot.findMany.mock.calls[0];
        expect(query.where).toEqual({ snapshotDate: { gte: "2026-11-06" } });
      } finally {
        vi.useRealTimers();
      }
    });

    it("처리 순서가 바뀌어도 시장 조회 횟수와 조회어는 그대로다", async () => {
      const targets = ["deal-c", "deal-a", "deal-b"].map((id) => {
        const target = mkTarget(id);
        return { ...target, deal: { ...target.deal, dealName: `테스트 딜 ${id}` } };
      });
      prismaMock.campaignDeal.findMany.mockResolvedValue([...targets, targets[0]]);
      resolveMonitorFieldsMock.mockImplementation((deal: { dealName: string }) => ({ ...RESOLVED_FIELDS, searchKeyword: deal.dealName }));
      buildSearchQueryMock.mockImplementation(({ searchKeyword }: { searchKeyword: string }) => searchKeyword);
      const queriesWith = async (rows: unknown[]) => {
        fetchAllMarketPricesMock.mockClear();
        prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue(rows);
        await callGet();
        return fetchAllMarketPricesMock.mock.calls.map(([query]) => query as string);
      };
      const without = await queriesWith([]);
      const withHistory = await queriesWith([realRow("deal-a", "2026-11-12"), realRow("deal-b", "2026-11-10")]);
      expect(without).toHaveLength(3);
      expect(withHistory).not.toEqual(without); // 양성 대조: 순서는 실제로 바뀌었다
      expect([...withHistory].sort()).toEqual([...without].sort());
    });

    it.each([["객체", (v: unknown) => v], ["문자열", (v: unknown) => JSON.stringify(v)]])(
      "수집 도중 만료로 저장한 행은 다음 회차에 실수집으로 세지 않는다(evidence %s)",
      async (_label, encode) => {
        const { spy, expire } = expireDuringTargetLookup();
        prismaMock.campaignDeal.findMany.mockResolvedValue([mkTarget("deal-1")]);
        const fetched = await fetchAllMarketPricesMock();
        fetchAllMarketPricesMock.mockImplementation(async () => {
          expire();
          return { ...fetched, errors: { naver: "Apify 요청 시간 제한", coupang: null, kakao: null } };
        });
        try {
          await callGet();
          const saved = upsertDailyMock.mock.calls[0][0] as { verdict: string; evidence: unknown };
          spy.mockRestore();
          upsertDailyMock.mockClear();
          prismaMock.campaignDeal.findMany.mockResolvedValue([mkTarget("deal-0"), mkTarget("deal-1")]);
          prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue([
            realRow("deal-0", "2026-11-11"),
            { dealId: "deal-1", snapshotDate: "2026-11-12", verdict: saved.verdict, evidence: encode(saved.evidence) },
          ]);
          await callGet();
          const order = upsertDailyMock.mock.calls.map(([input]) => (input as { dealId: string }).dealId);
          expect(order).toEqual(["deal-1", "deal-0"]);
        } finally {
          spy.mockRestore();
        }
      },
    );

    it("모든 소스가 답을 준 자료 없음은 마감을 넘겨 끝났어도 오늘 행으로 저장한다", async () => {
      const { spy, expire } = expireDuringTargetLookup();
      const empty = { status: "empty", checkedAt: "2026-11-13T04:00:00.000Z", itemCount: 0 };
      fetchAllMarketPricesMock.mockImplementation(async () => {
        expire();
        return {
          allItems: [],
          minItem: null,
          errors: { naver: null, coupang: null, kakao: null },
          sources: { naver: empty, coupang: empty, kakao: empty },
        };
      });
      prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue([realRow("deal-1", "2026-11-12")]);
      try {
        const body = await callGet();
        expect(upsertDailyMock).toHaveBeenCalledTimes(1);
        expect(body.summary).toMatchObject({ unprocessed: 1, keptPrevious: 0 });
      } finally {
        spy.mockRestore();
      }
    });

    it("수집 도중 만료여도 답한 소스로 판정이 나왔으면 오늘 행으로 저장한다", async () => {
      const { spy, expire } = expireDuringTargetLookup();
      const fetched = await fetchAllMarketPricesMock();
      fetchAllMarketPricesMock.mockImplementation(async () => {
        expire();
        return fetched;
      });
      evaluateMarketPriceMock.mockReturnValue({
        verdict: "OK", ourUnitPrice: 10000, minValidItem: { totalPrice: 11000 }, validCount: 1, allScored: [],
      });
      prismaMock.priceMonitorSnapshot.findMany.mockResolvedValue([realRow("deal-1", "2026-11-12")]);
      try {
        const body = await callGet();
        expect(upsertDailyMock).toHaveBeenCalledWith(expect.objectContaining({ verdict: "OK" }));
        expect(body.summary).toMatchObject({ unprocessed: 1, keptPrevious: 0 });
      } finally {
        spy.mockRestore();
      }
    });
  });
});
