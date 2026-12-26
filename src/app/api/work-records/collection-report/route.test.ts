import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { postSlackNotification } = vi.hoisted(() => ({ postSlackNotification: vi.fn() }));
vi.mock("@/lib/slack-notify", () => ({ postSlackNotification }));

import { POST } from "./route";

const call = (body: unknown, token = "test-ingest-token") =>
  POST(
    new Request("https://example.test/api/work-records/collection-report", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

describe("POST /api/work-records/collection-report", () => {
  beforeEach(() => {
    vi.stubEnv("INGEST_TOKEN", "test-ingest-token");
    postSlackNotification.mockReset().mockResolvedValue({ sent: true });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("토큰이 틀리면 401 이고 아무것도 보내지 않는다", async () => {
    expect((await call({ syncOk: false, latestMessageAt: null }, "wrong")).status).toBe(401);
    expect(postSlackNotification).not.toHaveBeenCalled();
  });

  it("형식이 틀리면 400", async () => {
    expect((await call({ syncOk: "yes" })).status).toBe(400);
  });

  it("새 대화가 이어지고 있으면 보내지 않는다", async () => {
    const res = await call({ syncOk: true, latestMessageAt: hoursAgo(5) });
    expect(await res.json()).toMatchObject({ stalled: false, notified: false });
    expect(postSlackNotification).not.toHaveBeenCalled();
  });

  it("끊겼으면 한 통 보내고, 슬랙이 실패하면 사유를 돌려준다", async () => {
    expect(await (await call({ syncOk: true, latestMessageAt: hoursAgo(30) })).json()).toMatchObject({ stalled: true, notified: true });
    expect(postSlackNotification).toHaveBeenCalledTimes(1);

    postSlackNotification.mockResolvedValue({ sent: false, reason: "not_configured" });
    expect(await (await call({ syncOk: true, latestMessageAt: hoursAgo(30) })).json()).toMatchObject({ notified: false, reason: "not_configured" });
  });
});
