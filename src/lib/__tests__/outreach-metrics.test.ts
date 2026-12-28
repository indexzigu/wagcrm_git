import { describe, expect, it } from "vitest";
import { computeOutreachMetrics, splitRanking, type OutreachMetricsTask } from "@/lib/outreach-metrics";

const NOW = new Date("2026-06-30T00:00:00.000Z");
const RECENT = "2026-06-10T00:00:00.000Z";
const OLD = "2026-03-01T00:00:00.000Z";

function task(status: string, over: Partial<OutreachMetricsTask> = {}): OutreachMetricsTask {
  return {
    status,
    dealId: "deal-1",
    dealName: "샘플 앰플",
    sellerId: "seller-1",
    sellerName: "가상 셀러",
    proposedAt: OLD,
    acceptedAt: null,
    ...over,
  };
}

/** 한 판매 조건에 전환 n건 · 드랍 m건. */
function deal(id: string, converted: number, dropped: number): OutreachMetricsTask[] {
  const over = { dealId: id, dealName: `조건 ${id}`, sellerId: `s-${id}`, sellerName: `셀러 ${id}` };
  return [
    ...Array.from({ length: converted }, () => task("CONVERTED", over)),
    ...Array.from({ length: dropped }, () => task("DROPPED", over)),
  ];
}

describe("전체·최근 30일 전환율과 평균 일수 — 종전 식 그대로", () => {
  it("끝난 건만 분모로 세고, 최근 30일은 제안한 날로 가른다", () => {
    const metrics = computeOutreachMetrics(
      [
        task("CONVERTED", { proposedAt: OLD, acceptedAt: "2026-03-11T00:00:00.000Z" }), // 10일
        task("CONVERTED", { proposedAt: RECENT, acceptedAt: "2026-06-14T00:00:00.000Z" }), // 4일
        task("DROPPED", { proposedAt: RECENT }),
        task("DROPPED", { proposedAt: OLD }),
        task("DROPPED", { proposedAt: OLD }),
        task("PROPOSED", { proposedAt: RECENT }),
        task("PENDING_APPROVAL", { proposedAt: RECENT }),
      ],
      NOW,
    );
    expect(metrics.overall).toEqual({ converted: 2, finished: 5 });
    expect(metrics.recent).toEqual({ converted: 1, finished: 2 });
    expect(metrics.overallDays).toBe(7);
    expect(metrics.recentDays).toBe(4);
  });

  it("30일 경계는 포함하고 1ms 라도 앞서면 뺀다", () => {
    const edge = NOW.getTime() - 30 * 24 * 3600 * 1000;
    const at = (ms: number) => task("DROPPED", { proposedAt: new Date(ms).toISOString() });
    expect(computeOutreachMetrics([at(edge), at(edge - 1)], NOW).recent.finished).toBe(1);
  });

  it("제안일이 없거나 수락일이 제안일보다 이르면 평균 일수에서 뺀다(전환율에는 센다)", () => {
    const metrics = computeOutreachMetrics(
      [
        task("CONVERTED", { proposedAt: null, acceptedAt: RECENT }),
        task("CONVERTED", { proposedAt: RECENT, acceptedAt: OLD }),
        task("CONVERTED", { proposedAt: RECENT, acceptedAt: null }),
        task("CONVERTED", { proposedAt: RECENT, acceptedAt: RECENT }),
      ],
      NOW,
    );
    expect(metrics.overall).toEqual({ converted: 4, finished: 4 });
    expect(metrics.recent).toEqual({ converted: 3, finished: 3 });
    expect(metrics.overallDays).toBe(0);
  });

  it("자료가 없으면 건수 0, 평균은 null, 순위는 빈 목록이다", () => {
    expect(computeOutreachMetrics([], NOW)).toEqual({
      overall: { converted: 0, finished: 0 },
      recent: { converted: 0, finished: 0 },
      overallDays: null,
      recentDays: null,
      deals: [],
      sellers: [],
    });
  });
});

describe("판매 조건별·셀러별 전환율", () => {
  it("진행 중인 건은 분모에 넣지 않는다", () => {
    const metrics = computeOutreachMetrics(
      [
        task("CONVERTED"),
        task("DROPPED"),
        task("PROPOSED"),
        task("NEGOTIATION"),
        task("TESTING"),
        task("PENDING_APPROVAL"),
      ],
      NOW,
    );
    expect(metrics.deals).toEqual([
      { key: "deal-1", name: "샘플 앰플", converted: 1, finished: 2, rate: 0.5 },
    ]);
    expect(metrics.sellers).toEqual([
      { key: "seller-1", name: "가상 셀러", converted: 1, finished: 2, rate: 0.5 },
    ]);
  });

  it("2건 문턱은 끝난 건으로 센다 — 진행 중 건이 많아도 끝난 건이 1건이면 빠진다", () => {
    const metrics = computeOutreachMetrics([task("CONVERTED"), task("PROPOSED"), task("PROPOSED")], NOW);
    expect(metrics.deals).toEqual([]);
    expect(metrics.sellers).toEqual([]);
  });

  it("이름이 같아도 id 가 다르면 따로 세고, id 가 없으면 이름으로 묶는다", () => {
    const metrics = computeOutreachMetrics(
      [
        task("CONVERTED", { dealId: "a", dealName: "같은 이름" }),
        task("CONVERTED", { dealId: "a", dealName: "같은 이름" }),
        task("DROPPED", { dealId: "b", dealName: "같은 이름" }),
        task("DROPPED", { dealId: "b", dealName: "같은 이름" }),
        task("DROPPED", { dealId: null, dealName: null }),
        task("DROPPED", { dealId: null, dealName: null }),
      ],
      NOW,
    );
    expect(metrics.deals.map((d) => [d.key, d.name, d.converted, d.finished])).toEqual([
      ["a", "같은 이름", 2, 2],
      ["b", "같은 이름", 0, 2],
      ["미연결", "미연결", 0, 2],
    ]);
  });

  it("전환율 높은 순이고, 같은 율이면 끝난 건이 많은 쪽이 자기 쪽 끝에 온다", () => {
    const metrics = computeOutreachMetrics(
      [...deal("lowMany", 0, 9), ...deal("highFew", 2, 0), ...deal("lowFew", 0, 2), ...deal("mid", 1, 1), ...deal("highMany", 5, 0)],
      NOW,
    );
    expect(metrics.deals.map((d) => d.key)).toEqual(["highMany", "highFew", "mid", "lowFew", "lowMany"]);
  });

  it("율과 건수가 모두 같으면 이름순이라 입력 순서에 흔들리지 않는다", () => {
    const tasks = [...deal("다", 1, 1), ...deal("가", 1, 1), ...deal("나", 1, 1)];
    const order = (input: OutreachMetricsTask[]) => computeOutreachMetrics(input, NOW).deals.map((d) => d.key);
    expect(order(tasks)).toEqual(["가", "나", "다"]);
    expect(order([...tasks].reverse())).toEqual(["가", "나", "다"]);
  });
});

describe("splitRanking — 같은 항목이 양 끝에 함께 나오지 않는다", () => {
  it.each([0, 1, 2, 3, 4, 5, 6])("%i개는 전부 한 번씩 보인다", (n) => {
    const items = Array.from({ length: n }, (_, i) => i);
    expect(splitRanking(items)).toEqual({ head: items, omitted: 0, tail: [] });
  });

  it.each([7, 8, 20])("%i개는 위 3 · 아래 3 만 남기고 생략 수를 센다", (n) => {
    const items = Array.from({ length: n }, (_, i) => i);
    const { head, omitted, tail } = splitRanking(items);
    expect(head).toEqual([0, 1, 2]);
    expect(tail).toEqual([n - 3, n - 2, n - 1]);
    expect(omitted).toBe(n - 6);
    expect(new Set([...head, ...tail]).size).toBe(6);
  });
});
