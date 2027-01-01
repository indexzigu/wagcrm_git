import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireRole, findStatus, findLog } = vi.hoisted(() => ({ requireRole: vi.fn(), findStatus: vi.fn(), findLog: vi.fn() }));
vi.mock("@/lib/api-auth", () => ({ requireRole }));
vi.mock("@/lib/prisma", () => ({
  getPrisma: () => ({ systemTaskStatus: { findUnique: findStatus }, systemTaskLog: { findFirst: findLog } }),
}));

import { GET } from "../sheet-feed/route";

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

describe("GET /api/ledger/sheet-feed", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireRole.mockResolvedValue({ authenticated: true });
    findStatus.mockResolvedValue({ lastRunAt: new Date() });
  });

  it.each([
    ["객체(Postgres)", (value: object) => value],
    ["문자열(SQLite)", (value: object) => JSON.stringify(value)],
  ])("details 가 %s 모양이어도 거래 멈춤을 판정한다", async (_label, shape) => {
    const latestOccurredAt = daysAgo(10);
    findLog.mockResolvedValue({ details: shape({ latestOccurredAt }) });

    expect(await (await GET()).json()).toEqual({ stall: { kind: "stale-data", at: latestOccurredAt } });
  });

  it("관리자가 아니면 조회하지 않고 인증 응답을 그대로 돌려준다", async () => {
    requireRole.mockResolvedValue({ authenticated: false, response: new NextResponse(null, { status: 403 }) });

    expect((await GET()).status).toBe(403);
    expect(findStatus).not.toHaveBeenCalled();
  });

  it("조회가 실패하면 「끊김 없음」이 아니라 500 을 낸다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    findStatus.mockRejectedValue(new Error("db down"));
    findLog.mockResolvedValue(null);

    expect((await GET()).status).toBe(500);
  });
});
