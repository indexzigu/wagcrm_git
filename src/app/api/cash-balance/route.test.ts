import { beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api-auth", () => ({ requireRole: (role: string) => auth(role) }));
vi.mock("@/repositories/cashBalanceRepository", () => ({ cashBalanceRepository: { create } }));

import { POST } from "./route";

const post = (body: unknown) => POST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }));

describe("통장 잔액 저장", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.mockResolvedValue({ authenticated: true, context: { email: "owner@example.com" } });
  });

  it("로그인하지 않으면 막는다", async () => {
    auth.mockResolvedValue({ authenticated: false, response: new Response(null, { status: 401 }) });
    expect((await post({ amount: 1 })).status).toBe(401);
    expect(create).not.toHaveBeenCalled();
  });

  it("숫자가 아니면 저장하지 않는다", async () => {
    for (const amount of ["1000", null, 1.5, 1e15]) expect((await post({ amount })).status).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });

  it("마이너스 잔액도 저장한다", async () => {
    expect((await post({ amount: -5000 })).status).toBe(200);
    expect(create).toHaveBeenCalledWith(-5000, "owner@example.com");
  });
});
