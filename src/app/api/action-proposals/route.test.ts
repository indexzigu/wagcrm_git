/**
 * GET /api/action-proposals — 승인 대기함 목록 (청사진 §2).
 * requireAuth, status 필터(기본 PENDING_APPROVAL), 최신순, take 제한, 각 항목
 * targetEntity명 서버 해석(§0-6)을 검증한다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requireAuthMock = vi.fn();
const findManyMock = vi.fn();
const countMock = vi.fn();
const resolveEntityLabelMock = vi.fn();
const findFailedClosedIdsMock = vi.fn();

vi.mock("@/lib/api-auth", () => ({
  requireAuth: () => requireAuthMock(),
}));

vi.mock("@/repositories/actionProposalRepository", () => ({
  ActionProposalRepository: {
    findMany: (...args: unknown[]) => findManyMock(...args),
    count: (...args: unknown[]) => countMock(...args),
  },
  // 라우트가 payload 역직렬화에 사용 — 문자열이면 파싱, 객체면 그대로(실제 구현과 동일).
  deserializeJsonField: (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v),
  findFailedClosedIds: (...args: unknown[]) => findFailedClosedIdsMock(...args),
}));

const detectAlreadyAppliedMock = vi.fn();
vi.mock("@/lib/agent/already-applied", () => ({
  detectAlreadyApplied: (...args: unknown[]) => detectAlreadyAppliedMock(...args),
}));
vi.mock("@/lib/prisma", () => ({ getPrisma: () => ({ fake: "prisma" }) }));

const resolveArgLabelsMock = vi.fn();
vi.mock("@/lib/agent/resolve-entity-label", () => ({
  resolveEntityLabel: (...args: unknown[]) => resolveEntityLabelMock(...args),
  resolveProposalArgLabels: (...args: unknown[]) => resolveArgLabelsMock(...args),
}));

const { GET } = await import("./route");

function makeRequest(query = "") {
  return new NextRequest(`http://localhost/api/action-proposals${query}`);
}

describe("GET /api/action-proposals", () => {
  beforeEach(() => {
    requireAuthMock.mockReset();
    findManyMock.mockReset();
    countMock.mockReset();
    resolveEntityLabelMock.mockReset();
    resolveArgLabelsMock.mockReset().mockResolvedValue(null);
    requireAuthMock.mockResolvedValue({ authenticated: true, context: { userId: "u1", role: "admin" } });
    resolveEntityLabelMock.mockResolvedValue("락토핏 골드");
    countMock.mockResolvedValue(0);
    findFailedClosedIdsMock.mockReset().mockResolvedValue(new Set());
    detectAlreadyAppliedMock.mockReset().mockResolvedValue(false);
  });

  it("비인증 시 401을 반환한다", async () => {
    requireAuthMock.mockResolvedValue({
      authenticated: false,
      response: new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
    });

    const res = await GET(makeRequest());
    expect(res.status).toBe(401);
    expect(findManyMock).not.toHaveBeenCalled();
  });

  it("기본 status 필터는 PENDING_APPROVAL이고 최신순 정렬이다", async () => {
    findManyMock.mockResolvedValue([]);
    await GET(makeRequest());

    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: "PENDING_APPROVAL" }),
        orderBy: expect.objectContaining({ createdAt: "desc" }),
      })
    );
  });

  it("status 쿼리 파라미터로 다른 상태를 필터링할 수 있다", async () => {
    findManyMock.mockResolvedValue([]);
    await GET(makeRequest("?status=EXECUTED"));

    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ status: "EXECUTED" }) })
    );
  });

  it("m2: 유효한 ActionProposalStatus enum 값 전부를 필터로 허용한다", async () => {
    findManyMock.mockResolvedValue([]);
    for (const status of ["DRAFT", "PENDING_APPROVAL", "APPROVED", "EXECUTED", "REJECTED", "FAILED"]) {
      findManyMock.mockClear();
      await GET(makeRequest(`?status=${status}`));
      expect(findManyMock).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ status }) })
      );
    }
  });

  it("m2 [Minor, 보안]: 화이트리스트 밖의 임의 문자열은 기본값(PENDING_APPROVAL)으로 좁혀진다", async () => {
    findManyMock.mockResolvedValue([]);
    await GET(makeRequest("?status=' OR 1=1--"));

    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ status: "PENDING_APPROVAL" }) })
    );
  });

  it("m2: 소문자/공백 등 대소문자가 다른 값도 화이트리스트를 통과하지 못하면 기본값으로 좁혀진다", async () => {
    findManyMock.mockResolvedValue([]);
    await GET(makeRequest("?status=executed"));

    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ status: "PENDING_APPROVAL" }) })
    );
  });

  it("각 항목에 서버에서 해석한 targetEntityName이 포함된다", async () => {
    findManyMock.mockResolvedValue([
      {
        id: "proposal-1",
        title: "메모 기안",
        status: "PENDING_APPROVAL",
        kind: "WRITE",
        targetEntityType: "DEAL",
        targetEntityId: "deal-1",
        payload: { action: "add_entity_memo", args: { content: "메모" } },
        createdBy: "user-1",
        createdAt: new Date("2026-07-06T00:00:00Z"),
      },
    ]);

    const res = await GET(makeRequest());
    const body = await res.json();

    expect(resolveEntityLabelMock).toHaveBeenCalledWith("DEAL", "deal-1");
    expect(body.items[0].targetEntityName).toBe("락토핏 골드");
  });

  it("[캘린더수집] sourceRef 를 역직렬화하고(sqlite 문자열) 새 회차 기안의 셀러·판매 조건 이름을 붙인다", async () => {
    const sourceRef = { calendarInbound: { inboundId: "in-1", summary: "샘플 테스트브랜드" } };
    const payload = { action: "create_campaign_round", args: { dealId: "d1", sellerId: "s1" } };
    findManyMock.mockResolvedValue([
      {
        id: "proposal-cal",
        title: "새 회차 생성",
        status: "PENDING_APPROVAL",
        kind: "WRITE",
        targetEntityType: "CAMPAIGN",
        targetEntityId: null,
        payload: JSON.stringify(payload),
        sourceRef: JSON.stringify(sourceRef),
        createdBy: "SYSTEM_CALENDAR_INBOUND",
        createdAt: new Date("2026-10-21T00:00:00Z"),
      },
    ]);
    resolveArgLabelsMock.mockResolvedValue({ seller: "샘플", deal: "테스트브랜드 봄딜" });

    const body = await (await GET(makeRequest())).json();

    expect(body.items[0].sourceRef).toEqual(sourceRef);
    expect(resolveArgLabelsMock).toHaveBeenCalledWith(payload);
    expect(body.items[0].argLabels).toEqual({ seller: "샘플", deal: "테스트브랜드 봄딜" });
  });

  it("take 제한이 걸려 있다 (무한정 조회 방지)", async () => {
    findManyMock.mockResolvedValue([]);
    await GET(makeRequest());

    const args = findManyMock.mock.calls[0][0];
    expect(typeof args.take).toBe("number");
    expect(args.take).toBeGreaterThan(0);
    expect(args.take).toBeLessThanOrEqual(200);
  });
});

describe("kind·before·count (결재함 §3-B)", () => {
  it("kind 기본값은 WRITE 다 — 완료 탭이 READ 산출물을 삼키지 않는다", async () => {
    findManyMock.mockResolvedValue([]);
    await GET(makeRequest("?status=EXECUTED"));
    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ status: "EXECUTED", kind: "WRITE" }) })
    );
  });

  it("kind=READ 를 화이트리스트로 받는다", async () => {
    findManyMock.mockResolvedValue([]);
    await GET(makeRequest("?status=EXECUTED&kind=READ"));
    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ kind: "READ" }) })
    );
  });

  it("화이트리스트 밖 kind 는 기본값 WRITE 로 좁혀진다", async () => {
    findManyMock.mockResolvedValue([]);
    await GET(makeRequest("?kind=ALL"));
    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ kind: "WRITE" }) })
    );
  });

  it("count 는 items.length 가 아니라 repository.count 로 센다", async () => {
    findManyMock.mockResolvedValue([]);
    countMock.mockResolvedValue(137);
    const res = await GET(makeRequest("?status=EXECUTED&kind=READ"));
    const body = await res.json();
    expect(countMock).toHaveBeenCalledWith({ status: "EXECUTED", kind: "READ" });
    expect(body.count).toBe(137);
    expect(body.items).toEqual([]);
  });

  it("before 커서를 createdAt < before 로 적용하고, 페이지가 꽉 차면 nextBefore 를 돌려준다", async () => {
    const rows = Array.from({ length: 51 }, (_, i) => ({
      id: `p-${i}`,
      title: "t",
      status: "EXECUTED",
      kind: "READ",
      targetEntityType: null,
      targetEntityId: null,
      payload: null,
      createdBy: "AGENT_WORKER",
      createdAt: new Date(Date.UTC(2026, 8, 22, 0, 0, 59 - i)),
    }));
    findManyMock.mockResolvedValue(rows);
    const res = await GET(makeRequest("?status=EXECUTED&kind=READ&before=2026-09-22T01:00:00.000Z"));
    const body = await res.json();
    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ createdAt: { lt: new Date("2026-09-22T01:00:00.000Z") } }),
        take: 51,
      })
    );
    expect(body.items).toHaveLength(50);
    expect(body.nextBefore).toBe(rows[49].createdAt.toISOString());
  });

  it("잘못된 before 는 무시한다(커서 없음)", async () => {
    findManyMock.mockResolvedValue([]);
    await GET(makeRequest("?before=not-a-date"));
    const call = findManyMock.mock.calls[0][0] as { where: Record<string, unknown> };
    expect(call.where.createdAt).toBeUndefined();
  });
});

describe("기안 제목의 내부 캠페인 id", () => {
  beforeEach(() => {
    requireAuthMock.mockResolvedValue({ authenticated: true, context: { userId: "u1", role: "admin" } });
    resolveArgLabelsMock.mockResolvedValue(null);
    countMock.mockResolvedValue(1);
    findFailedClosedIdsMock.mockReset().mockResolvedValue(new Set());
    detectAlreadyAppliedMock.mockReset().mockResolvedValue(false);
  });

  it("옛 기안 제목의 「캠페인(id)」를 대상 캠페인 이름으로 바꿔 내려준다", async () => {
    resolveEntityLabelMock.mockResolvedValue("콜라겐 - 셀러A 2차");
    findManyMock.mockResolvedValue([
      {
        id: "p1",
        title: "캠페인(cmfaketestcampaign000001) 정산 지급완료 처리",
        targetEntityType: "CAMPAIGN",
        targetEntityId: "cmfaketestcampaign000001",
        payload: { action: "confirm_settlement", args: {} },
        sourceRef: null,
        createdAt: new Date("2026-11-27T06:20:00Z"),
      },
    ]);
    const res = await GET(makeRequest("?status=FAILED"));
    const body = await res.json();
    expect(body.items[0].title).toBe("캠페인 「콜라겐 - 셀러A 2차」 정산 지급완료 처리");
  });
});

describe("실패 기안 종결 표시", () => {
  beforeEach(() => {
    requireAuthMock.mockResolvedValue({ authenticated: true, context: { userId: "u1", role: "admin" } });
    resolveEntityLabelMock.mockResolvedValue(null);
    resolveArgLabelsMock.mockResolvedValue(null);
    countMock.mockResolvedValue(2);
    findFailedClosedIdsMock.mockReset().mockResolvedValue(new Set());
    detectAlreadyAppliedMock.mockReset().mockResolvedValue(false);
  });

  const rows = [
    { id: "p1", payload: { action: "confirm_settlement", args: { campaignId: "c1", target: "payout" } }, sourceRef: null, createdAt: new Date("2026-11-27T06:20:00Z") },
    { id: "p2", payload: { action: "add_entity_memo", args: {} }, sourceRef: null, createdAt: new Date("2026-11-27T06:19:00Z") },
  ];

  it("실패 탭은 항목마다 이미 반영됐는지 판정해 alreadyApplied 로 싣는다", async () => {
    findManyMock.mockResolvedValue(rows);
    detectAlreadyAppliedMock.mockImplementation(async (payload: { action: string }) => payload.action === "confirm_settlement");
    const res = await GET(makeRequest("?status=FAILED"));
    const body = await res.json();
    expect(body.items.map((i: { id: string; alreadyApplied: boolean }) => [i.id, i.alreadyApplied])).toEqual([
      ["p1", true],
      ["p2", false],
    ]);
    expect(findFailedClosedIdsMock).not.toHaveBeenCalled();
  });

  it("반려 탭은 실패에서 종결한 기안을 closedFromFailure 로 가린다(판정은 하지 않는다)", async () => {
    findManyMock.mockResolvedValue(rows);
    findFailedClosedIdsMock.mockResolvedValue(new Set(["p2"]));
    const res = await GET(makeRequest("?status=REJECTED"));
    const body = await res.json();
    expect(findFailedClosedIdsMock).toHaveBeenCalledWith(["p1", "p2"]);
    expect(body.items.map((i: { id: string; closedFromFailure: boolean }) => [i.id, i.closedFromFailure])).toEqual([
      ["p1", false],
      ["p2", true],
    ]);
    expect(detectAlreadyAppliedMock).not.toHaveBeenCalled();
  });

  it("다른 탭에는 두 칸 모두 싣지 않는다", async () => {
    findManyMock.mockResolvedValue(rows);
    const res = await GET(makeRequest("?status=PENDING_APPROVAL"));
    const body = await res.json();
    expect(body.items[0]).not.toHaveProperty("alreadyApplied");
    expect(body.items[0]).not.toHaveProperty("closedFromFailure");
    expect(detectAlreadyAppliedMock).not.toHaveBeenCalled();
    expect(findFailedClosedIdsMock).not.toHaveBeenCalled();
  });
});
