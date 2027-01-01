/**
 * 홈 「오늘 처리할 일」 — 행 빌더 계약.
 *
 * 주문(발주 대기·송장·배송 지연·반품·교환) · 영업 팔로업 · 정산 지연 · 승인대기 · 데이터 점검을
 * 한 목록으로 모은다. 0건 행은 빠지고, 순서는 고정이며, 색(tone)은 종전 두 카드의 규칙을 승계한다.
 */
import { describe, expect, it } from "vitest";
import { buildTodayWorkRows, markUnverifiedOrderRows, type TodayWorkInput } from "../today-work";
import type { OrderWorkSummary } from "../order-converter/order-work";
import type { AutomationIncident } from "../automation-incidents";
import { KNOWN_JOBS } from "../cron-jobs";

function orders(overrides: Partial<OrderWorkSummary> = {}): OrderWorkSummary {
  return {
    awaitingPo: { lines: 0, campaigns: 0, delayedLines: 0 },
    delayed: { lines: 0, campaigns: 0, invoiceLines: 0, shippingLines: 0 },
    openClaims: { lines: 0, campaigns: 0, unmatchedLines: 0 },
    total: 0,
    lastSyncAt: "2026-10-18T00:00:00.000Z",
    activeCampaignCount: 3,
    hasSnapshot: true,
    ...overrides,
  };
}

function input(overrides: Partial<TodayWorkInput> = {}): TodayWorkInput {
  return {
    orders: orders(),
    agenda: { tasks: 0, settlements: 0 },
    approvalsPending: 0,
    dataCheck: 0,
    ...overrides,
  };
}

const busy = (): TodayWorkInput =>
  input({
    orders: orders({
      awaitingPo: { lines: 12, campaigns: 3, delayedLines: 0 },
      delayed: { lines: 4, campaigns: 2, invoiceLines: 3, shippingLines: 1 },
      openClaims: { lines: 2, campaigns: 1, unmatchedLines: 0 },
      total: 18,
    }),
    agenda: { tasks: 5, settlements: 2, overdueSettlementIds: ["c-1", "c-2"] },
    approvalsPending: 3,
    dataCheck: 7,
  });

describe("buildTodayWorkRows", () => {
  it("전부 0 이면 빈 배열이다", () => {
    expect(buildTodayWorkRows(input())).toEqual([]);
  });

  it("주문 요약이 아직 없으면(로딩·실패) 주문 행은 만들지 않는다", () => {
    const rows = buildTodayWorkRows(input({ orders: undefined, approvalsPending: 1 }));
    expect(rows.map((r) => r.key)).toEqual(["approvals-pending"]);
  });

  it("0건 행은 빠진다", () => {
    const rows = buildTodayWorkRows(input({ agenda: { tasks: 2, settlements: 0 }, dataCheck: 1 }));
    expect(rows.map((r) => r.key)).toEqual(["outreach-followup", "data-check"]);
  });

  it("순서는 주문 → 영업 → 정산 → 결재 → 점검으로 고정이고, 라벨은 종전 화면 낱말 그대로다", () => {
    const rows = buildTodayWorkRows(busy());
    expect(rows.map((r) => r.key)).toEqual([
      "orders-pending",
      "orders-delayed",
      "orders-returns",
      "outreach-followup",
      "settlement-delayed",
      "approvals-pending",
      "data-check",
    ]);
    expect(rows.map((r) => r.label)).toEqual([
      "발주 대기",
      "송장·배송 지연",
      "반품·교환",
      "영업 팔로업",
      "정산 지연",
      "승인대기",
      "데이터 점검",
    ]);
    expect(rows.map((r) => r.count)).toEqual([12, 4, 2, 5, 2, 3, 7]);
  });

  it("발주 대기는 평상시 무채색, 결제 후 2일 이상 건이 있을 때만 주의색이다(buildOrderWorkBuckets 승계)", () => {
    const calm = buildTodayWorkRows(busy())[0];
    expect(calm.tone).toBe("neutral");
    expect(calm.detail ?? null).toBeNull();

    const late = buildTodayWorkRows(
      input({ orders: orders({ awaitingPo: { lines: 12, campaigns: 3, delayedLines: 5 }, total: 12 }) }),
    )[0];
    expect(late.tone).toBe("caution");
    expect(late.detail).toBe("결제 후 2일 이상 5건");
  });

  it("색은 종전 규칙을 승계한다 — 지연·반품/교환·정산 지연 = 위험, 팔로업 = 정보, 점검 = 주의", () => {
    const tone = Object.fromEntries(buildTodayWorkRows(busy()).map((r) => [r.key, r.tone]));
    expect(tone).toMatchObject({
      "orders-delayed": "urgent",
      "orders-returns": "urgent",
      "outreach-followup": "info",
      "settlement-delayed": "urgent",
      "data-check": "caution",
    });
  });

  it("송장·배송 지연의 세부 줄은 주문 관리 화면과 같은 말로 나눠 말한다", () => {
    const delayed = buildTodayWorkRows(busy()).find((r) => r.key === "orders-delayed")!;
    expect(delayed.detail).toBe("송장 지연 3건 · 배송 지연 1건");
  });

  it("행마다 그 일을 처리하는 화면으로 간다", () => {
    const href = Object.fromEntries(buildTodayWorkRows(busy()).map((r) => [r.key, r.href]));
    expect(href).toEqual({
      "orders-pending": "/order-converter",
      "orders-delayed": "/order-converter",
      "orders-returns": "/order-converter",
      "outreach-followup": "/outreach",
      "settlement-delayed": "/settlement?campaign=c-1",
      "approvals-pending": "/approvals",
      "data-check": "/#data-check",
    });
  });

  it("지연된 정산이 한 건이면 그 캠페인 상세를 연 채로 정산 관리로 간다", () => {
    const row = buildTodayWorkRows(
      input({ agenda: { tasks: 0, settlements: 1, overdueSettlementIds: ["camp/1"] } }),
    )[0];
    expect(row.key).toBe("settlement-delayed");
    expect(row.href).toBe("/settlement?campaign=camp%2F1");
  });

  it("지연된 정산이 여러 건이면 가장 오래 지연된 캠페인(목록 첫 항목) 상세로 간다", () => {
    // `/api/agenda` 의 settlements 는 지연 기준일 오름차순(`buildOverdueSettlementItems`) — 첫 항목이 가장 오래됐다.
    const row = buildTodayWorkRows(
      input({ agenda: { tasks: 0, settlements: 3, overdueSettlementIds: ["old", "mid", "new"] } }),
    )[0];
    expect(row.count).toBe(3);
    expect(row.href).toBe("/settlement?campaign=old");
  });

  it("캠페인 번호를 모르면 정산 관리 첫 화면으로 간다", () => {
    const row = buildTodayWorkRows(input({ agenda: { tasks: 0, settlements: 1 } }))[0];
    expect(row.href).toBe("/settlement");
  });
});

describe("buildTodayWorkRows — 자동화 작업 조치대기", () => {
  const [jobA, jobB] = KNOWN_JOBS;
  const waiting = (id: string, jobKey: string, firstSeenAt: string): AutomationIncident => ({
    id,
    jobKey,
    kind: "A",
    errorKind: "auth",
    status: "waiting_owner",
    ownerAction: null,
    firstSeenAt,
    normalizedAt: null,
    occurrences: 1,
    cause: null,
    causeConfidence: null,
  });

  it("조치대기가 0건이거나 아직 모르면(로딩·실패) 줄이 없다", () => {
    expect(buildTodayWorkRows(input({ automationWaiting: [] }))).toEqual([]);
    expect(buildTodayWorkRows(input({ automationWaiting: undefined }))).toEqual([]);
  });

  it("작업 2개·사고 3건 → 건수는 작업 수 2, 세부는 「가장 오래된 작업 외 1건」, 자동화 작업 상태로 간다", () => {
    const rows = buildTodayWorkRows(
      input({
        automationWaiting: [
          waiting("a1", jobA.key, "2026-10-17T05:00:00.000Z"),
          waiting("b1", jobB.key, "2026-10-16T05:00:00.000Z"),
          waiting("a2", jobA.key, "2026-10-18T05:00:00.000Z"),
        ],
      }),
    );
    expect(rows).toEqual([
      {
        key: "automation-waiting",
        label: "자동화 작업 조치대기",
        count: 2,
        tone: "caution",
        href: "/settings/integrations#automation-status",
        detail: `${jobB.name} 외 1건`,
      },
    ]);
  });

  it("작업 1개면 세부는 「작업 이름 · 원인」", () => {
    const [row] = buildTodayWorkRows(input({ automationWaiting: [waiting("a1", jobA.key, "2026-10-17T05:00:00.000Z")] }));
    expect(row.detail).toBe(`${jobA.name} · 인증 실패`);
  });

  it("순서는 승인대기 다음, 데이터 점검 앞이다", () => {
    const rows = buildTodayWorkRows({
      ...busy(),
      automationWaiting: [waiting("a1", jobA.key, "2026-10-17T05:00:00.000Z")],
    });
    const keys = rows.map((r) => r.key);
    expect(keys.slice(-3)).toEqual(["approvals-pending", "automation-waiting", "data-check"]);
  });
});

describe("markUnverifiedOrderRows", () => {
  const rows = () =>
    buildTodayWorkRows(
      input({
        orders: orders({
          awaitingPo: { lines: 12, campaigns: 3, delayedLines: 5 },
          delayed: { lines: 4, campaigns: 2, invoiceLines: 3, shippingLines: 1 },
          openClaims: { lines: 2, campaigns: 1, unmatchedLines: 0 },
          total: 18,
        }),
        agenda: { tasks: 1, settlements: 1, overdueSettlementIds: ["c-1"] },
      }),
    );

  it("동기화가 신선하면(또는 아직 모르면) 그대로 돌려준다", () => {
    const base = rows();
    expect(markUnverifiedOrderRows(base, { kind: "fresh", label: "10분 전" })).toBe(base);
    expect(markUnverifiedOrderRows(base, null)).toBe(base);
    expect(markUnverifiedOrderRows(base, { kind: "loading" })).toBe(base);
  });

  it("낡았으면 주문 행만 무채색 + 「N일 전 기준」 접두 — 세부가 없던 행은 접두만", () => {
    const out = markUnverifiedOrderRows(rows(), { kind: "stale", daysAgo: 4 });
    const by = Object.fromEntries(out.map((r) => [r.key, r]));
    expect(by["orders-pending"]).toMatchObject({ tone: "neutral", detail: "4일 전 기준 · 결제 후 2일 이상 5건" });
    expect(by["orders-delayed"]).toMatchObject({ tone: "neutral", detail: "4일 전 기준 · 송장 지연 3건 · 배송 지연 1건" });
    expect(by["orders-returns"]).toMatchObject({ tone: "neutral", detail: "4일 전 기준" });
    // 건수는 바꾸지 않는다(무엇이 남아 있었는지는 그대로 보여 준다).
    expect(by["orders-pending"].count).toBe(12);
    expect(by["outreach-followup"].tone).toBe("info");
    expect(by["settlement-delayed"].tone).toBe("urgent");
  });

  it("스냅샷이 없으면(동기화대기) 색만 거둔다 — 경과일이 없어 접두를 짓지 않는다", () => {
    const out = markUnverifiedOrderRows(rows(), { kind: "waiting" });
    const pending = out.find((r) => r.key === "orders-pending")!;
    expect(pending).toMatchObject({ tone: "neutral", detail: "결제 후 2일 이상 5건" });
  });
});

describe("시트 연동 끊김 줄", () => {
  const row = (ledgerFeedStall: TodayWorkInput["ledgerFeedStall"]) =>
    buildTodayWorkRows(input({ ledgerFeedStall })).find((r) => r.key === "ledger-feed-stall");

  it("끊김이 없거나 아직 모르면(없음·로딩·실패) 줄을 만들지 않는다", () => {
    expect(row(null)).toBeUndefined();
    expect(row(undefined)).toBeUndefined();
  });

  it("도착이 끊기면 마지막 도착일(KST)을 넣은 안내 문구를 낸다", () => {
    expect(row({ kind: "no-arrival", at: "2026-12-17T16:30:00.000Z" })).toMatchObject({
      count: 1,
      tone: "caution",
      href: "/cash-flow?tab=transactions",
      detail: "통장 거래가 12-\u206018 이후 시트에서 오지 않았어요. 시트 스크립트의 매일 예약이 살아 있는지 확인해 주세요",
    });
  });

  it("거래가 멈추면 최신 거래일을 넣은 안내 문구를 낸다", () => {
    expect(row({ kind: "stale-data", at: "2026-12-10T01:00:00.000Z" })?.detail).toBe(
      "시트는 매일 오지만 최신 거래가 12-\u206010에 멈춰 있어요. 은행DB 탭이 채워지고 있는지 확인해 주세요",
    );
  });
});

