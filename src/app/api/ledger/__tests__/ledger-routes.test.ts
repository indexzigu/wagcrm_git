import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireRole, addNew, classify, link, listYear, findUnique, confirm, followChoice, setSpender, autoClassifyLedger } = vi.hoisted(() => ({
  requireRole: vi.fn(),
  addNew: vi.fn(),
  classify: vi.fn(),
  link: vi.fn(),
  findUnique: vi.fn(),
  listYear: vi.fn(),
  confirm: vi.fn(),
  followChoice: vi.fn(),
  setSpender: vi.fn(),
  autoClassifyLedger: vi.fn(),
}));
const { recordSystemTaskRun } = vi.hoisted(() => ({ recordSystemTaskRun: vi.fn() }));
vi.mock("@/lib/system-task-status", () => ({ recordSystemTaskRun }));
vi.mock("@/lib/api-auth", () => ({ requireRole }));
vi.mock("@/repositories/ledgerRepository", () => ({ ledgerRepository: { addNew, sourceEdges: async () => ({ firstBankDay: null, lastSheetDay: null }), classify, link, listYear, confirm, followChoice, setSpender } }));
vi.mock("@/services/ledgerAutoClassifyService", () => ({ autoClassifyLedger }));
vi.mock("@/lib/prisma", () => ({ getPrisma: () => ({ salesCampaign: { findUnique } }) }));

import { PATCH } from "../route";
import { PATCH as CONFIRM } from "../confirm/route";
import { PATCH as LINK } from "../link/route";
import { PATCH as SPENDER } from "../spender/route";
import { POST } from "../import/route";
import { GET } from "../export/route";

const send = (method: string, body: unknown) =>
  new Request("http://localhost/api/ledger", { method, body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  autoClassifyLedger.mockResolvedValue({ classified: 0, aiFailed: false });
  requireRole.mockResolvedValue({ authenticated: true, context: { email: "owner@example.com" } });
});

describe("통장 거래 API", () => {
  it("관리자가 아니면 아무것도 읽거나 쓰지 않는다", async () => {
    requireRole.mockResolvedValue({ authenticated: false, response: NextResponse.json({}, { status: 403 }) });
    const answers = [
      await PATCH(send("PATCH", { ids: ["1"], category: null, evidence: null })),
      await LINK(send("PATCH", { id: "1", campaignId: "c1", slot: "payout" })),
      await CONFIRM(send("PATCH", { items: [{ id: "1", category: "AD", evidence: null }] })),
      await SPENDER(send("PATCH", { id: "1", spentBy: "STAFF" })),
      await POST(send("POST", { text: "x" })),
      await GET(new Request("http://localhost/api/ledger/export")),
    ];
    expect(answers.map((answer) => answer.status)).toEqual([403, 403, 403, 403, 403, 403]);
    expect(requireRole.mock.calls).toEqual([["admin"], ["admin"], ["admin"], ["admin"], ["admin"], ["admin"]]);
    for (const call of [addNew, classify, link, listYear, confirm, followChoice, setSpender, autoClassifyLedger]) expect(call).not.toHaveBeenCalled();
  });

  it("쓴 사람은 나와 직원만 받고, 지울 수 있다", async () => {
    setSpender.mockResolvedValue(1);
    const statusOf = async (spentBy: string | null) => (await SPENDER(send("PATCH", { id: "1", spentBy }))).status;
    expect([await statusOf("STAFF"), await statusOf(null), await statusOf("홍길동")]).toEqual([200, 200, 400]);
    expect(setSpender.mock.calls).toEqual([["1", "STAFF"], ["1", null]]);
    setSpender.mockResolvedValue(0);
    expect(await statusOf("OWNER")).toBe(404);
  });

  it("분류를 먼저 적고 증빙은 나중에 골라도 된다", async () => {
    classify.mockResolvedValue(1);
    expect((await PATCH(send("PATCH", { ids: ["1"], category: "GOODS", evidence: null }))).status).toBe(200);
    expect(classify).toHaveBeenCalledWith(["1"], "GOODS", null);
  });

  it("분류를 고르면 같은 거래처가 따라가고, 지울 때는 따라가지 않는다", async () => {
    classify.mockResolvedValue(1);
    followChoice.mockResolvedValue(3);
    const picked = await PATCH(send("PATCH", { ids: ["1"], category: "GOODS", evidence: null }));
    expect(await picked.json()).toEqual({ updated: 1, followed: 3 });
    await PATCH(send("PATCH", { ids: ["1"], category: null, evidence: null }));
    expect(followChoice.mock.calls).toEqual([[["1"], { category: "GOODS", evidence: null }]]);
  });

  it("자동 분류가 실패해도 통장 거래는 들어간다", async () => {
    addNew.mockResolvedValue(1);
    autoClassifyLedger.mockRejectedValue(new Error("down"));
    const response = await POST(send("POST", { text: "2026-12-01\t09:00:00\t2000\t0\t8000\t가\t체크\t\t가" }));
    expect(await response.json()).toMatchObject({ added: 1, classified: 0, aiFailed: true });
  });

  it("붙여넣기 창의 넣기는 시트 도착 상태를 건드리지 않는다", async () => {
    addNew.mockResolvedValue(1);
    expect((await POST(send("POST", { text: "2026-12-01\t09:00:00\t2000\t0\t8000\t가\t체크\t\t가" }))).status).toBe(200);
    expect(recordSystemTaskRun).not.toHaveBeenCalled();
  });

  it("거래를 있는 캠페인에만 잇고, 연결을 지우면 칸도 비운다", async () => {
    link.mockResolvedValue(1);
    findUnique.mockResolvedValueOnce(null);
    expect((await LINK(send("PATCH", { id: "1", campaignId: "없음", slot: "payout" }))).status).toBe(404);
    expect((await LINK(send("PATCH", { id: "1", campaignId: "c1", slot: "모름" }))).status).toBe(400);
    expect(link).not.toHaveBeenCalled();

    findUnique.mockResolvedValue({ id: "c1" });
    await LINK(send("PATCH", { id: "1", campaignId: "c1", slot: "payout" }));
    await LINK(send("PATCH", { id: "1", campaignId: null, slot: "payout" }));
    expect(link.mock.calls).toEqual([["1", "c1", "payout"], ["1", null, null]]);
  });

  it("장부에서 빼는 분류와 되돌리기는 증빙을 비운다", async () => {
    classify.mockResolvedValue(1);
    await PATCH(send("PATCH", { ids: ["1"], category: "PERSONAL", evidence: "CARD" }));
    await PATCH(send("PATCH", { ids: ["1"], category: null, evidence: "CARD" }));
    expect(classify.mock.calls).toEqual([[["1"], "PERSONAL", null], [["1"], null, null]]);
  });

  it("이미 있던 거래와 겹친 줄을 건너뛴 수로 알려 준다", async () => {
    addNew.mockResolvedValue(1);
    const one = "2026-12-01\t09:00:00\t2000\t0\t8000\t가\t체크\t\t가";
    const two = "2026-12-01\t09:00:00\t2000\t0\t6000\t가\t체크\t\t가";
    const response = await POST(send("POST", { text: [one, two, one].join("\n") }));
    expect(await response.json()).toEqual({ added: 1, classified: 0, aiFailed: false, latestOccurredAt: expect.any(String), skipped: 2, overlapped: 0, tooOld: 0, years: [2026], unreadable: [] });
  });

  it("장부를 시작하기 전 해의 거래는 넣지 않고 알려 준다", async () => {
    addNew.mockResolvedValue(1);
    const old = "2025-12-31\t23:59:59\t2000\t0\t8000\t가\t체크\t\t가";
    const first = "2026-01-01\t00:00:00\t2000\t0\t6000\t가\t체크\t\t가";
    const response = await POST(send("POST", { text: [old, first].join("\n") }));
    expect(await response.json()).toMatchObject({ added: 1, skipped: 0, tooOld: 1 });
    expect(addNew.mock.calls[0][0]).toHaveLength(1);
  });

  it("통장 내역이 아니면 거절한다", async () => {
    expect((await POST(send("POST", { text: "안녕하세요" }))).status).toBe(400);
    expect(addNew).not.toHaveBeenCalled();
  });

  it("엑셀 파일로 내려준다", async () => {
    listYear.mockResolvedValue([]);
    const response = await GET(new Request("http://localhost/api/ledger/export?year=2026"));
    expect(listYear).toHaveBeenCalledWith(2026);
    expect(response.headers.get("content-disposition")).toContain("ledger-2026.xlsx");
    expect(new Uint8Array(await response.arrayBuffer()).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]));
  });
});
