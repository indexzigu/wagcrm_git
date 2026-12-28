import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const workRecord = { findMany: vi.fn(), findFirst: vi.fn(), groupBy: vi.fn() };
const mappings = vi.fn();
const requireAuth = vi.fn();
vi.mock("@/lib/prisma", () => ({
  getPrisma: () => ({
    workRecord,
    chatRoomMapping: { findMany: mappings },
    partner: { findMany: vi.fn().mockResolvedValue([]) },
    seller: { findMany: vi.fn().mockResolvedValue([]) },
  }),
}));
vi.mock("@/lib/api-auth", () => ({ requireAuth }));

const { listArchiveAttachments, listArchiveFiles, listArchiveRooms, readArchiveMonth, searchArchive } = await import("../archive-data");
const { GET } = await import("@/app/api/kakao-archive/search/route");

const room = { source: "KAKAO", roomKey: "r1" };
const record = (id: string, sentAt: string, rawText: string) => ({ ...room, id, sentAt: new Date(sentAt), sender: "가나상사", rawText });

beforeEach(() => {
  vi.clearAllMocks();
  workRecord.findMany.mockResolvedValue([]);
  workRecord.findFirst.mockResolvedValue(null);
  workRecord.groupBy.mockResolvedValue([]);
  mappings.mockResolvedValue([]);
  requireAuth.mockResolvedValue({ authenticated: true });
});

const everyWhere = () => Object.values(workRecord).flatMap((mock) => mock.mock.calls.map(([args]) => JSON.stringify(args.where)));

async function readAll() {
  await listArchiveRooms();
  await readArchiveMonth(room, {});
  await listArchiveAttachments(room);
  await listArchiveFiles();
  await searchArchive({ query: "단가", kind: "talk", period: "all", offset: 0 });
}

it("「정지」한 방은 지난 대화를 그대로 보여 주고 정지로 표시한다", async () => {
  const hit = record("a", "2026-12-01T00:00:00Z", "단가");
  workRecord.groupBy.mockResolvedValue([{ ...room, _count: { _all: 1 }, _max: { sentAt: hit.sentAt } }]);
  mappings.mockResolvedValue([{ ...room, excluded: true, excludedBy: "ENDED" }]);
  expect(await listArchiveRooms()).toMatchObject([{ roomKey: "r1", ended: true }]);
  mappings.mockResolvedValue([{ source: "KAKAO", roomKey: "ended-room", excluded: true, excludedBy: "ENDED" }]);
  await readAll();
  for (const where of everyWhere()) expect(where).not.toContain("ended-room");
});

it("「제외」한 방은 어느 조회에도 나오지 않는다", async () => {
  const hit = record("a", "2026-12-01T00:00:00Z", "단가");
  workRecord.groupBy.mockResolvedValue([{ ...room, _count: { _all: 1 }, _max: { sentAt: hit.sentAt } }]);
  workRecord.findMany.mockResolvedValue([hit]);
  mappings.mockResolvedValue([{ source: "KAKAO", roomKey: "excluded-room", excluded: true, excludedBy: "MANUAL" }]);
  await readAll();
  expect(everyWhere().length).toBeGreaterThan(6);
  for (const where of everyWhere()) expect(where).toContain("excluded-room");
});

it("어느 조회도 입장·삭제 알림과 통화 기록을 대화로 치지 않는다", async () => {
  const hit = record("a", "2026-12-01T00:00:00Z", "단가");
  workRecord.groupBy.mockResolvedValue([{ ...room, _count: { _all: 1 }, _max: { sentAt: hit.sentAt } }]);
  workRecord.findMany.mockResolvedValue([hit]);
  await readAll();
  expect(everyWhere().length).toBeGreaterThan(6);
  for (const where of everyWhere()) expect(where).toContain("feedType");
});

describe("readArchiveMonth", () => {
  it("짚은 기록이 있는 달을 한국 시간으로 고른다", async () => {
    const rows = [record("b", "2026-12-05T00:00:00Z", "나"), record("a", "2026-10-31T15:30:00Z", "[PHONE_MASKED]")];
    workRecord.findMany.mockResolvedValueOnce(rows).mockResolvedValueOnce([rows[1]]);
    const result = await readArchiveMonth(room, { recordId: "a", month: "2026-12" });
    expect(result).toMatchObject({ month: "2026-11", months: ["2026-12", "2026-11"] });
    expect(result?.messages[0].text).toBe("[PHONE_MASKED]");
  });
  it("대화가 없는 방은 null", async () => expect(await readArchiveMonth(room, {})).toBeNull());
});

it("파일은 글이 아니라 이름에 찾는 말이 있어야 센다", async () => {
  const rows = [record("a", "2026-12-02T00:00:00Z", "단가표.xlsx"), record("b", "2026-12-01T00:00:00Z", "단가 회신\n시안.pdf")];
  workRecord.findMany.mockResolvedValueOnce(rows).mockResolvedValueOnce([]);
  const result = await searchArchive({ query: "단가", kind: "file", period: "all", offset: 0 });
  expect(result).toMatchObject({ counts: { file: 1, link: 0 }, roomCounts: { "KAKAO/r1": 1 }, nextOffset: null });
  expect(result.hits.map((hit) => hit.text)).toEqual(["단가표.xlsx"]);
});

describe("GET /api/kakao-archive/search", () => {
  const call = (query: string) => GET(new Request(`http://localhost/api/kakao-archive/search?${query}`));
  it("로그인하지 않으면 조회하지 않는다", async () => {
    requireAuth.mockResolvedValue({ authenticated: false, response: NextResponse.json({}, { status: 401 }) });
    expect((await call("query=단가&kind=talk&period=all")).status).toBe(401);
    expect(workRecord.groupBy).not.toHaveBeenCalled();
  });
  it("한 글자는 찾지 않는다", async () => expect((await call("query=단&kind=talk&period=all")).status).toBe(400));
  it("찾은 결과를 저장하지 못하게 한다", async () => {
    const response = await call("query=단가&kind=talk&period=all");
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });
});

it("모든 방의 파일은 한 글에 여럿이면 나눠 내고, 직접 올린 대화는 보낸 사람을 비운다", async () => {
  workRecord.findMany.mockResolvedValueOnce([
    record("a", "2026-12-02T00:00:00Z", "단가표.xlsx\n시안.pdf"),
    { ...record("b", "2026-12-01T00:00:00Z", "[14:05] 나: 견적.pdf"), source: "KAKAO_TXT" },
    record("c", "2026-12-01T00:00:00Z", "파일은 내일 보낼게요"),
  ]);
  const { files, more } = await listArchiveFiles();
  expect(files.map(({ name, sender }) => [name, sender])).toEqual([["단가표.xlsx", "가나상사"], ["시안.pdf", "가나상사"], ["견적.pdf", null]]);
  expect(more).toBe(false);
});
