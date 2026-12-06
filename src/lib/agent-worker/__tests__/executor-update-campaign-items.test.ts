/**
 * 판매캠페인 품목 수정 기안(`update_campaign_items`, 2026-12-06) — 실행기 배선. 고정하는 것:
 *  ① 봇 입력에서 메모를 뺀 것만 앱 내부 창구에 보내고, 창구 초안 + 메모가 그대로 저장 args 가 된다(대상 = 판매캠페인)
 *  ② 창구 실패(판매대행비 수동값 결정 필요 등)는 기안을 만들지 않고 실패 코드·문구로 돌아간다(봇이 오너에게 묻는다)
 *  ③ 창구 초안이 저장 스키마에 안 맞으면 기안을 만들지 않는다
 *  ④ 봇에게 돌아가는 요약에 요율·원가가 실리지 않는다(봇 DB 역할이 그 칸을 못 읽게 막아 둔 이유와 같다)
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentJobRecord } from "@/repositories/agentJobRepository";
import type { AgentJobPayload } from "../contracts";

const callMock = vi.fn();
const insertMock = vi.fn();
vi.mock("../internal-api-client", () => ({ callAgentInternalApi: (...args: unknown[]) => callMock(...args) }));
vi.mock("@/lib/prisma", () => ({
  getPrisma: () => ({
    $transaction: async (cb: (tx: unknown) => unknown) =>
      cb({ salesCampaign: { findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id }) } }),
  }),
}));
vi.mock("@/lib/prisma-client", () => ({ isSqliteDatabaseUrl: () => false }));
vi.mock("@/lib/agent/agent-worker-proposal", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agent/agent-worker-proposal")>()),
  insertAgentWorkerProposal: (...args: unknown[]) => insertMock(...args),
}));

const { executeAgentJob } = await import("../executor");

function job(input: AgentJobPayload["input"]): AgentJobRecord {
  return {
    id: "job-1",
    idempotencyKey: "key-1",
    payload: {
      schemaVersion: 1,
      taskType: "deterministic",
      skill: "wag-crm-settlement-sheet",
      operation: "create_action_proposal",
      input,
      origin: { source: "hermes_slack", correlationId: "c-1", requesterDigest: "r", threadDigest: "t" },
    },
    status: "RUNNING",
    workerId: "worker-1",
    leaseExpiresAt: new Date("2026-12-06T00:02:00.000Z"),
    heartbeatAt: new Date("2026-12-06T00:00:00.000Z"),
    attempt: 0,
    result: null,
    failureCode: null,
    createdAt: new Date("2026-12-06T00:00:00.000Z"),
    updatedAt: new Date("2026-12-06T00:00:00.000Z"),
  };
}

const deps = {
  decideRoute: vi.fn(async () => ({ status: "ACCEPTED" as const, route: "python" as const, model: "python", reason: "deterministic" })),
  now: () => new Date("2026-12-06T00:00:00.000Z"),
};

const draft = {
  campaignId: "camp-1",
  items: [
    {
      dealId: "deal-a",
      quantity: 3,
      commissionPerUnit: 7_000,
      dealName: "샘플 상품 - 1개",
      sellingPrice: 10_000,
      expected: { quantity: 0, actualSales: 0, feeRate: 20, sellerMarginRate: 10, costPrice: 8_000 },
      next: { quantity: 3, actualSales: 30_000, feeRate: 30, sellerMarginRate: 10, costPrice: 7_000 },
    },
  ],
  expectedCampaign: {
    itemCount: 2,
    quantity: 2,
    actualSales: 20_000,
    isManualSellerExpense: false,
    isManualSettlementSales: false,
    hasSellerFeeBasisOverride: false,
  },
  nextCampaign: { quantity: 5, actualSales: 50_000 },
};

const input = {
  action: "update_campaign_items",
  campaignId: "camp-1",
  items: [{ dealId: "deal-a", quantity: 3, commissionPerUnit: 7_000 }],
  memo: "정산서 반영",
};

beforeEach(() => {
  callMock.mockReset();
  insertMock.mockReset();
  insertMock.mockImplementation(async (_tx: unknown, i: { intent: { summary: string } }) => ({ proposalId: "prop-1", summary: i.intent.summary }));
});

describe("create_action_proposal — update_campaign_items", () => {
  it("창구 초안 + 메모를 저장 args 로, 판매캠페인을 대상으로 기안을 만든다(메모는 창구에 보내지 않는다)", async () => {
    callMock.mockResolvedValue({ ok: true, body: { ok: true, data: draft } });
    const outcome = await executeAgentJob(job(input), deps);
    if (outcome.kind !== "terminal") throw new Error("expected terminal");
    expect(outcome.toStatus).toBe("NEEDS_APPROVAL");
    expect(callMock.mock.calls[0][0]).toBe("/api/internal/agent/campaign-items-update-draft");
    expect(callMock.mock.calls[0][1]).toEqual({ campaignId: "camp-1", items: [{ dealId: "deal-a", quantity: 3, commissionPerUnit: 7_000 }] });
    const inserted = insertMock.mock.calls[0][1] as {
      intent: { action: string; summary: string; targetEntityType: string; targetEntityId: string };
      storedArgs: unknown;
    };
    expect(inserted.storedArgs).toEqual({ ...draft, memo: "정산서 반영" });
    expect(inserted.intent).toMatchObject({ action: "update_campaign_items", targetEntityType: "CAMPAIGN", targetEntityId: "camp-1" });
    expect(inserted.intent.summary).toContain("「샘플 상품 - 1개」 3개");
    expect(inserted.intent.summary).toContain("합계 수량 2→5개");
    // ④ 요율·원가 숫자가 요약(= 봇 결과)에 실리지 않는다.
    expect(outcome.result.resultSummary).not.toMatch(/30%|7,000|8,000|%/);
  });

  it("판매대행비 수동값 결정이 필요하면 기안 없이 실패 코드·문구를 돌려준다", async () => {
    callMock.mockResolvedValue({
      ok: true,
      body: { ok: false, code: "SELLER_EXPENSE_DECISION_REQUIRED", message: "수동값을 유지(KEEP)할지 해제(RELEASE)할지 오너에게 물어 보내세요." },
    });
    const outcome = await executeAgentJob(job(input), deps);
    if (outcome.kind !== "terminal") throw new Error("expected terminal");
    expect(outcome.toStatus).toBe("FAILED_FINAL");
    expect(outcome.result.resultSummary).toContain("SELLER_EXPENSE_DECISION_REQUIRED");
    expect(outcome.result.resultSummary).toContain("KEEP");
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("창구 초안이 저장 스키마에 안 맞으면(수동값 켜짐인데 결정 없음) 기안을 만들지 않는다", async () => {
    callMock.mockResolvedValue({
      ok: true,
      body: { ok: true, data: { ...draft, expectedCampaign: { ...draft.expectedCampaign, isManualSellerExpense: true } } },
    });
    const outcome = await executeAgentJob(job(input), deps);
    if (outcome.kind !== "terminal") throw new Error("expected terminal");
    expect(outcome.toStatus).toBe("FAILED_FINAL");
    expect(outcome.result.resultSummary).toContain("INTERNAL_API_BAD_RESPONSE");
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("봇 입력이 틀리면(공급가·수수료율 둘 다) 창구를 부르지 않는다", async () => {
    const outcome = await executeAgentJob(
      job({ ...input, items: [{ dealId: "deal-a", quantity: 3, commissionPerUnit: 7_000, feeRate: 30 }] }),
      deps,
    );
    if (outcome.kind !== "terminal") throw new Error("expected terminal");
    expect(outcome.toStatus).toBe("FAILED_FINAL");
    expect(callMock).not.toHaveBeenCalled();
  });
});
