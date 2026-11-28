/**
 * GET /api/action-proposals/[id] — 상세(events 포함, entity명 해석) (청사진 §2).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requireAuthMock = vi.fn();
const findByIdMock = vi.fn();
const resolveEntityLabelMock = vi.fn();

vi.mock("@/lib/api-auth", () => ({
  requireAuth: () => requireAuthMock(),
}));

vi.mock("@/repositories/actionProposalRepository", () => ({
  ActionProposalRepository: {
    findById: (...args: unknown[]) => findByIdMock(...args),
  },
  // 라우트가 payload/executionResult 역직렬화에 사용 — 문자열이면 파싱, 객체면 그대로(실제 구현과 동일).
  deserializeJsonField: (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v),
  isFailedCloseEvent: (e: { fromStatus: string | null; toStatus: string; note: string | null }) =>
    e.fromStatus === "FAILED" && e.toStatus === "REJECTED" && e.note === "실패 기안 종결(오너)",
}));

const resolveArgLabelsMock = vi.fn();
vi.mock("@/lib/agent/resolve-entity-label", () => ({
  resolveEntityLabel: (...args: unknown[]) => resolveEntityLabelMock(...args),
  resolveProposalArgLabels: (...args: unknown[]) => resolveArgLabelsMock(...args),
}));

const detectAlreadyAppliedMock = vi.fn();
vi.mock("@/lib/agent/already-applied", () => ({
  detectAlreadyApplied: (...args: unknown[]) => detectAlreadyAppliedMock(...args),
}));
vi.mock("@/lib/prisma", () => ({ getPrisma: () => ({ fake: "prisma" }) }));

const { GET } = await import("./route");

function makeParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

function makeRequest(id: string) {
  return new NextRequest(`http://localhost/api/action-proposals/${id}`);
}

describe("GET /api/action-proposals/[id]", () => {
  beforeEach(() => {
    requireAuthMock.mockReset();
    findByIdMock.mockReset();
    resolveEntityLabelMock.mockReset();
    resolveArgLabelsMock.mockReset().mockResolvedValue(null);
    requireAuthMock.mockResolvedValue({ authenticated: true, context: { userId: "u1", role: "admin" } });
  });

  it("비인증 시 401을 반환한다", async () => {
    requireAuthMock.mockResolvedValue({
      authenticated: false,
      response: new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
    });

    const res = await GET(makeRequest("proposal-1"), makeParams("proposal-1"));
    expect(res.status).toBe(401);
  });

  it("존재하지 않으면 404를 반환한다", async () => {
    findByIdMock.mockResolvedValue(null);
    const res = await GET(makeRequest("proposal-x"), makeParams("proposal-x"));
    expect(res.status).toBe(404);
  });

  it("events를 포함해 조회하고 targetEntityName을 해석해 붙인다", async () => {
    findByIdMock.mockResolvedValue({
      id: "proposal-1",
      title: "메모 기안",
      status: "PENDING_APPROVAL",
      targetEntityType: "CAMPAIGN",
      targetEntityId: "camp-1",
      payload: { action: "add_entity_memo", args: { content: "메모" } },
      events: [{ id: "ev1", fromStatus: null, toStatus: "PENDING_APPROVAL" }],
    });
    resolveEntityLabelMock.mockResolvedValue("여름 프로모션");

    const res = await GET(makeRequest("proposal-1"), makeParams("proposal-1"));
    const body = await res.json();

    expect(findByIdMock).toHaveBeenCalledWith(
      "proposal-1",
      expect.objectContaining({ events: expect.anything() })
    );
    expect(body.targetEntityName).toBe("여름 프로모션");
    expect(body.events).toHaveLength(1);
  });

  it("SQLite처럼 payload가 문자열로 저장된 경우 역직렬화해 객체로 반환한다(카드 라벨 dev:local 버그 방지)", async () => {
    requireAuthMock.mockResolvedValue({ authenticated: true, context: { userId: "u1", role: "admin" } });
    findByIdMock.mockResolvedValue({
      id: "proposal-2",
      title: "정산 기안",
      status: "PENDING_APPROVAL",
      targetEntityType: "CAMPAIGN",
      targetEntityId: "camp-2",
      // SQLite 저장 형태: JSON 문자열
      payload: JSON.stringify({ action: "confirm_settlement", args: { campaignId: "camp-2", target: "payout" } }),
      executionResult: null,
      events: [],
    });
    resolveEntityLabelMock.mockResolvedValue("정산 캠페인");

    const res = await GET(makeRequest("proposal-2"), makeParams("proposal-2"));
    const body = await res.json();

    // 문자열이 아니라 객체로 와야 UI가 payload.action을 읽을 수 있다.
    expect(typeof body.payload).toBe("object");
    expect(body.payload.action).toBe("confirm_settlement");
  });

  it("옛 기안 제목·요약문의 「캠페인(내부 id)」를 캠페인 이름으로 바꿔 돌려준다", async () => {
    requireAuthMock.mockResolvedValue({ authenticated: true, context: { userId: "u1", role: "admin" } });
    findByIdMock.mockResolvedValue({
      id: "proposal-3",
      title: "캠페인(camp-3) 정산 지급완료 처리",
      resultSummary: "캠페인(camp-3) 정산 지급완료 처리",
      status: "FAILED",
      targetEntityType: "CAMPAIGN",
      targetEntityId: "camp-3",
      payload: { action: "confirm_settlement", args: { campaignId: "camp-3", target: "payout" } },
      executionResult: null,
      events: [],
    });
    resolveEntityLabelMock.mockResolvedValue("정산 캠페인");

    const body = await (await GET(makeRequest("proposal-3"), makeParams("proposal-3"))).json();

    expect(body.title).toBe("캠페인 「정산 캠페인」 정산 지급완료 처리");
    expect(body.resultSummary).toBe("캠페인 「정산 캠페인」 정산 지급완료 처리");
  });

  it("structuredResult·dataSources·evidence 를 역직렬화해 돌려준다(sqlite 문자열 저장 대응)", async () => {
    findByIdMock.mockResolvedValue({
      id: "read-1",
      status: "EXECUTED",
      kind: "READ",
      title: "딜 검색 1건",
      payload: null,
      executionResult: null,
      structuredResult: JSON.stringify({
        operation: "search_deals",
        jobId: "job-1",
        query: {},
        truncated: false,
        data: { items: [], rowLimitReached: false },
      }),
      dataSources: JSON.stringify(["Deal"]),
      evidence: null,
      targetEntityType: null,
      targetEntityId: null,
      createdBy: "AGENT_WORKER",
      createdAt: new Date(),
      events: [],
    });
    resolveEntityLabelMock.mockResolvedValue(null);

    const res = await GET(makeRequest("read-1"), makeParams("read-1"));
    const body = await res.json();

    expect(body.structuredResult).toEqual(
      expect.objectContaining({ operation: "search_deals", jobId: "job-1" })
    );
    expect(body.dataSources).toEqual(["Deal"]);
    expect(body.evidence).toBeNull();
  });

  it("[캘린더수집] sourceRef 를 역직렬화하고 새 회차 기안의 이름을 붙인다", async () => {
    const sourceRef = { calendarInbound: { inboundId: "in-1" } };
    const payload = { action: "create_campaign_round", args: { dealId: "d1", sellerId: "s1" } };
    findByIdMock.mockResolvedValue({
      id: "p-cal",
      title: "새 회차 생성",
      status: "PENDING_APPROVAL",
      payload: JSON.stringify(payload),
      sourceRef: JSON.stringify(sourceRef),
      executionResult: null,
      structuredResult: null,
      dataSources: null,
      evidence: null,
      targetEntityType: "CAMPAIGN",
      targetEntityId: null,
      createdBy: "SYSTEM_CALENDAR_INBOUND",
      createdAt: new Date(),
      events: [],
    });
    resolveEntityLabelMock.mockResolvedValue(null);
    resolveArgLabelsMock.mockResolvedValue({ seller: "샘플", deal: "테스트브랜드 봄딜" });

    const body = await (await GET(makeRequest("p-cal"), makeParams("p-cal"))).json();

    expect(body.sourceRef).toEqual(sourceRef);
    expect(resolveArgLabelsMock).toHaveBeenCalledWith(payload);
    expect(body.argLabels).toEqual({ seller: "샘플", deal: "테스트브랜드 봄딜" });
  });
});

describe("실패 기안의 이미 반영됨 판정", () => {
  beforeEach(() => {
    requireAuthMock.mockResolvedValue({ authenticated: true, context: { userId: "u1", role: "admin" } });
    resolveEntityLabelMock.mockResolvedValue(null);
    resolveArgLabelsMock.mockResolvedValue(null);
    detectAlreadyAppliedMock.mockReset().mockResolvedValue(true);
  });

  it("실패 기안이면 alreadyApplied 를 싣는다", async () => {
    findByIdMock.mockResolvedValue({ id: "p1", status: "FAILED", payload: { action: "confirm_settlement", args: {} }, sourceRef: null });
    const body = await (await GET(makeRequest("p1"), makeParams("p1"))).json();
    expect(body.alreadyApplied).toBe(true);
  });

  it("실패가 아니면 판정하지 않고 칸도 없다", async () => {
    findByIdMock.mockResolvedValue({ id: "p1", status: "PENDING_APPROVAL", payload: null, sourceRef: null });
    const body = await (await GET(makeRequest("p1"), makeParams("p1"))).json();
    expect(body).not.toHaveProperty("alreadyApplied");
    expect(detectAlreadyAppliedMock).not.toHaveBeenCalled();
  });
});

describe("실패에서 종결한 반려 기안", () => {
  beforeEach(() => {
    requireAuthMock.mockResolvedValue({ authenticated: true, context: { userId: "u1", role: "admin" } });
    resolveEntityLabelMock.mockResolvedValue(null);
    resolveArgLabelsMock.mockResolvedValue(null);
  });

  it("종결 이벤트가 있으면 closedFromFailure=true, 일반 반려면 false", async () => {
    findByIdMock.mockResolvedValue({
      id: "p1", status: "REJECTED", payload: null, sourceRef: null,
      events: [{ fromStatus: "FAILED", toStatus: "REJECTED", note: "실패 기안 종결(오너)" }],
    });
    expect((await (await GET(makeRequest("p1"), makeParams("p1"))).json()).closedFromFailure).toBe(true);

    findByIdMock.mockResolvedValue({
      id: "p1", status: "REJECTED", payload: null, sourceRef: null,
      events: [{ fromStatus: "PENDING_APPROVAL", toStatus: "REJECTED", note: "관리자 반려" }],
    });
    expect((await (await GET(makeRequest("p1"), makeParams("p1"))).json()).closedFromFailure).toBe(false);
  });
});
