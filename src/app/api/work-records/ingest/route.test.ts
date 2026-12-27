import { expect, it, vi } from "vitest";

const findByRoomKey = vi.fn();
const upsertByHash = vi.fn().mockResolvedValue({ id: "w1" });
const touchSync = vi.fn();
vi.mock("@/repositories/workRecordRepository", () => ({
  ChatRoomMappingRepository: { findByRoomKey, touchSync },
  WorkRecordRepository: { upsertByHash },
  computeSourceHash: () => "h",
}));
vi.mock("@/lib/kakao/queue-reference-urls", () => ({ queueKakaoReferenceUrls: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ getPrisma: () => ({}) }));
vi.mock("@/lib/kakao/ingest-auth", () => ({ verifyIngestAuth: () => true }));
vi.mock("@/lib/kakao/ingest-lane", () => ({ ingestLaneGuard: () => ({ rejection: null, envelope: {} }) }));

const { POST } = await import("./route");

it("정지하거나 제외한 방의 글은 저장하지 않고 커서도 그대로 둔다", async () => {
  findByRoomKey.mockImplementation(async (_source: string, roomKey: string) => ({ excluded: roomKey === "stopped" }));
  const record = (roomKey: string) => ({
    chunkId: roomKey, roomKey, sender: "가나상사", sentAt: "2026-12-01T00:00:00.000Z", rawText: "안녕하세요", isMasked: true, sourceHash: "h",
  });
  const response = await POST(
    new Request("http://localhost/api/work-records/ingest", { method: "POST", body: JSON.stringify({ source: "KAKAO", records: [record("open"), record("stopped")] }) }),
  );
  expect(await response.json()).toMatchObject({ upserted: 1, skipped: 1, failed: 0, roomCursors: { open: "2026-12-01T00:00:00.000Z" } });
  expect(upsertByHash).toHaveBeenCalledTimes(1);
  expect(touchSync.mock.calls.map(([, roomKey]) => roomKey)).toEqual(["open"]);
});
