import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireRole, addNew, classify, listYear } = vi.hoisted(() => ({
  requireRole: vi.fn(),
  addNew: vi.fn(),
  classify: vi.fn(),
  listYear: vi.fn(),
}));
vi.mock("@/lib/api-auth", () => ({ requireRole }));
vi.mock("@/repositories/ledgerRepository", () => ({ ledgerRepository: { addNew, classify, listYear } }));

import { PATCH } from "../route";
import { POST } from "../import/route";
import { GET } from "../export/route";

const send = (method: string, body: unknown) =>
  new Request("http://localhost/api/ledger", { method, body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  requireRole.mockResolvedValue({ authenticated: true, context: { email: "owner@example.com" } });
});

describe("비용 장부 API", () => {
  it("관리자가 아니면 아무것도 읽거나 쓰지 않는다", async () => {
    requireRole.mockResolvedValue({ authenticated: false, response: NextResponse.json({}, { status: 403 }) });
    const answers = [
      await PATCH(send("PATCH", { ids: ["1"], category: null, evidence: null })),
      await POST(send("POST", { text: "x" })),
      await GET(new Request("http://localhost/api/ledger/export")),
    ];
    expect(answers.map((answer) => answer.status)).toEqual([403, 403, 403]);
    expect(requireRole.mock.calls).toEqual([["admin"], ["admin"], ["admin"]]);
    for (const call of [addNew, classify, listYear]) expect(call).not.toHaveBeenCalled();
  });

  it("장부에 들어가는 분류는 증빙 없이는 확인되지 않는다", async () => {
    expect((await PATCH(send("PATCH", { ids: ["1"], category: "GOODS", evidence: null }))).status).toBe(400);
    expect(classify).not.toHaveBeenCalled();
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
    expect(await response.json()).toEqual({ added: 1, skipped: 2, tooOld: 0, years: [2026], unreadable: [] });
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
