/**
 * 봇 캠페인 브리핑·회고 조회(`get_campaign_brief`) — 실행기 배선. 글은 CRM 앱 창구가 만들므로 창구 클라이언트와
 * DB 클라이언트만 가짜로 둔다. 고정하는 것: 창구 글이 그대로 봇 답이 된다 · READ 기록의 제목과 내용 · 실패 전달.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentJobRecord } from "@/repositories/agentJobRepository";
import type { AgentJobPayload } from "../contracts";

const callMock = vi.fn();
// READ 기록은 진짜 `recordReadResult` 가 쓴다 — 가짜는 DB 클라이언트(행 생성)뿐.
const { proposalCreate, eventCreate, fakeClient } = vi.hoisted(() => {
  const proposalCreate = vi.fn(async () => ({ id: "read-record-1" }));
  const eventCreate = vi.fn(async () => ({}));
  const fakeClient = {
    actionProposal: { create: proposalCreate },
    actionProposalEvent: { create: eventCreate },
  };
  return { proposalCreate, eventCreate, fakeClient };
});
vi.mock("../internal-api-client", () => ({ callAgentInternalApi: (...args: unknown[]) => callMock(...args) }));
vi.mock("@/lib/prisma", () => ({
  getPrisma: () => ({ ...fakeClient, $transaction: (callback: (tx: unknown) => Promise<unknown>) => callback(fakeClient) }),
}));
vi.mock("@/lib/prisma-client", () => ({ isSqliteDatabaseUrl: () => false }));

const { executeAgentJob } = await import("../executor");

function job(input: AgentJobPayload["input"]): AgentJobRecord {
  return {
    id: "job-1",
    idempotencyKey: "key-1",
    payload: {
      schemaVersion: 1,
      taskType: "deterministic",
      skill: "none",
      operation: "get_campaign_brief",
      input,
      origin: { source: "hermes_slack", correlationId: "c-1", requesterDigest: "r", threadDigest: "t" },
    },
    status: "RUNNING",
    workerId: "worker-1",
    leaseExpiresAt: new Date("2026-11-23T00:02:00.000Z"),
    heartbeatAt: new Date("2026-11-23T00:00:00.000Z"),
    attempt: 0,
    result: null,
    failureCode: null,
    createdAt: new Date("2026-11-23T00:00:00.000Z"),
    updatedAt: new Date("2026-11-23T00:00:00.000Z"),
  };
}

const deps = {
  decideRoute: vi.fn(async () => ({ status: "ACCEPTED" as const, route: "python" as const, model: "python", reason: "deterministic" })),
  now: () => new Date("2026-11-23T00:00:00.000Z"),
};

const data = { campaignId: "sc-1", kind: "brief" as const, text: "새 캠페인 등록: 셀러A × 무선 청소기\n\n• 비교할 기록 없음" };

beforeEach(() => {
  callMock.mockReset();
  proposalCreate.mockClear();
  eventCreate.mockClear();
});

describe("get_campaign_brief through the executor", () => {
  it.each([
    ["brief" as const, "캠페인 브리핑 조회"],
    ["retro" as const, "캠페인 회고 조회"],
  ])("창구 글을 그대로 답하고 READ 기록을 남긴다 (%s)", async (kind, title) => {
    callMock.mockResolvedValue({ ok: true, body: { ok: true, data: { ...data, kind } } });
    const outcome = await executeAgentJob(job({ campaignId: "sc-1" }), deps);
    if (outcome.kind !== "terminal") throw new Error("expected terminal");
    expect(outcome.toStatus).toBe("SUCCEEDED");
    expect(outcome.result.resultSummary).toBe(data.text);
    expect(outcome.result.evidenceRefs).toEqual(["sc-1"]);
    expect(callMock.mock.calls[0].slice(0, 2)).toEqual(["/api/internal/agent/campaign-brief", { campaignId: "sc-1" }]);
    const created = (proposalCreate.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(created).toMatchObject({
      kind: "READ",
      status: "EXECUTED",
      title,
      resultSummary: data.text,
      structuredResult: { operation: "get_campaign_brief", query: { campaignId: "sc-1" }, data: { ...data, kind } },
    });
    expect(eventCreate).toHaveBeenCalledTimes(1);
  });

  it("창구가 거절하면 그 코드와 문구를 옮기고 기록을 남기지 않는다", async () => {
    callMock.mockResolvedValue({ ok: true, body: { ok: false, code: "CAMPAIGN_NOT_FOUND", message: "판매캠페인을 찾지 못했습니다." } });
    const outcome = await executeAgentJob(job({ campaignId: "sc-1" }), deps);
    if (outcome.kind !== "terminal") throw new Error("expected terminal");
    expect(outcome.toStatus).toBe("FAILED_FINAL");
    expect(outcome.result.resultSummary).toBe("get_campaign_brief failed: CAMPAIGN_NOT_FOUND (판매캠페인을 찾지 못했습니다.)");
    expect(proposalCreate).not.toHaveBeenCalled();
  });

  it("창구를 부르지 못하면 실패로 끝나고 기록을 남기지 않는다", async () => {
    callMock.mockResolvedValue({ ok: false, errorClass: "APP_UNREACHABLE", detail: "연결하지 못했습니다." });
    const outcome = await executeAgentJob(job({ campaignId: "sc-1" }), deps);
    if (outcome.kind !== "terminal") throw new Error("expected terminal");
    expect(outcome.toStatus).toBe("FAILED_FINAL");
    expect(outcome.result.resultSummary).toContain("APP_UNREACHABLE");
    expect(proposalCreate).not.toHaveBeenCalled();
  });
});
