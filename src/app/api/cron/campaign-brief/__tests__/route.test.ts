import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CampaignBriefSummary } from "@/lib/campaign-brief/run";

const runMock = vi.fn();
vi.mock("@/lib/campaign-brief/run", () => ({ runCampaignBrief: () => runMock() }));
vi.mock("@/lib/cron-auth", () => ({ verifyCronAuth: vi.fn() }));
const { wrapped } = vi.hoisted(() => ({ wrapped: [] as string[] }));
vi.mock("@/lib/system-task-status", () => ({
  withSystemTaskStatus: (jobKey: string, fn: (request: Request) => Promise<Response>) => {
    wrapped.push(jobKey);
    return fn;
  },
}));

import { GET } from "../route";
import { verifyCronAuth } from "@/lib/cron-auth";

const summary = (over: Partial<CampaignBriefSummary> = {}): CampaignBriefSummary => ({
  busy: false, briefSent: 0, retroSent: 0, errors: 0, droppedByCap: 0, markFailed: false, lastError: null, ...over,
});
const call = async () => (await GET(new Request("http://t/api/cron/campaign-brief"))).json();

beforeEach(() => {
  runMock.mockReset();
  vi.mocked(verifyCronAuth).mockReset().mockReturnValue(true);
});

describe("campaign-brief 크론", () => {
  it("상태판에 기록되고, 인증이 없으면 돌지 않는다", async () => {
    expect(wrapped).toEqual(["campaign-brief"]);
    vi.mocked(verifyCronAuth).mockReturnValue(false);
    expect((await GET(new Request("http://t/x"))).status).toBe(401);
    expect(runMock).not.toHaveBeenCalled();
  });

  it("보낼 것이 없던 회차는 조용히 끝낸다", async () => {
    runMock.mockResolvedValue(summary());
    expect(await call()).toMatchObject({ quiet: true });
  });

  it("한 통도 못 보냈을 때만 실패로 선언한다", async () => {
    runMock.mockResolvedValue(summary({ errors: 2, lastError: "not_configured" }));
    expect(await call()).toMatchObject({ failed: true, quiet: false });
    runMock.mockResolvedValue(summary({ briefSent: 1, errors: 1, lastError: "http_500" }));
    expect(await call()).not.toHaveProperty("failed");
    // 보냈어도 표시 저장이 실패하면 다음 회차가 다시 보내므로 실패다.
    runMock.mockResolvedValue(summary({ briefSent: 1, errors: 1, markFailed: true, lastError: "mark_failed" }));
    expect(await call()).toMatchObject({ failed: true });
  });
});
