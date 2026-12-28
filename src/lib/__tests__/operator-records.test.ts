import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as listActivity, POST as addMemo } from "@/app/api/activity-log/route";
import { POST as addNote } from "@/app/api/campaigns/[id]/notes/route";
import { encrypt } from "@/lib/encryption";
import { buildResidentNumberAuditEntry } from "@/lib/resident-number-audit";

/** 기록을 읽고 쓰는 두 길 — operator 에게 신원 기록을 주지 않고, 작성자는 로그인한 계정으로 적는다. */
const { getAuthContext, getCrmUsers, findMany, createNote, createLog } = vi.hoisted(() => ({
  getAuthContext: vi.fn(),
  getCrmUsers: vi.fn(),
  findMany: vi.fn(),
  createNote: vi.fn(),
  createLog: vi.fn(),
}));

vi.mock("@/lib/auth-context", () => ({ getAuthContext }));
vi.mock("@/lib/user-registry", () => ({ getCrmUsers }));
vi.mock("@/lib/prisma", () => ({
  getPrisma: () => ({
    activityLog: { findMany, count: async () => 0, create: createLog },
    campaignNote: { create: createNote },
  }),
}));

const staff = { userId: "u2", email: "staff@example.com", role: "operator" };
const post = (body: unknown) =>
  new Request("http://localhost/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) as never;
const params = { params: Promise.resolve({ id: "c1" }) };

beforeEach(() => {
  vi.clearAllMocks();
  getAuthContext.mockResolvedValue(staff);
  getCrmUsers.mockResolvedValue([{ id: "u2", email: staff.email, displayName: "직원 가" }]);
  findMany.mockResolvedValue([]);
  createNote.mockImplementation(async ({ data }: { data: object }) => ({ id: "n1", createdAt: new Date(0), ...data }));
  createLog.mockImplementation(async ({ data }: { data: object }) => data);
});

describe("셀러 변경 기록", () => {
  const read = async () => {
    await listActivity({ url: "http://localhost/api/activity-log?entityType=SELLER&entityId=s1" } as never);
    return findMany.mock.calls[0][0].where;
  };
  const recordedNames = () => [
    buildResidentNumberAuditEntry(null, "평문-자리표시자"),
    buildResidentNumberAuditEntry(encrypt("이전-자리표시자"), "평문-자리표시자"),
    buildResidentNumberAuditEntry("열리지-않는-값", null),
  ].map((entry) => entry?.fieldLabel);

  it("operator 조회는 실제로 적히는 신원 항목 이름을 전부 뺀다", async () => {
    vi.stubEnv("ENCRYPTION_KEY", "test-only-key-000000000000000000");
    const names = recordedNames();
    vi.unstubAllEnvs();
    const hidden = (await read()).OR[1].fieldName.notIn;
    expect(names).not.toContain(undefined);
    expect(hidden).toEqual(expect.arrayContaining([...names, "실명", "realName", "residentNumber"]));
  });

  it("admin 은 거르지 않는다", async () => {
    getAuthContext.mockResolvedValue({ ...staff, role: "admin" });
    expect((await read()).OR).toBeUndefined();
  });
});

describe("메모 작성자", () => {
  it("캠페인 메모는 본문이 뭐라 하든 로그인한 계정으로 적는다", async () => {
    const response = await addNote(post({ content: "메모", actor: "boss@example.com", actorName: "대표" }), params);
    expect(response.status).toBe(200);
    expect(createNote.mock.calls[0][0].data).toMatchObject({ content: "메모", actor: staff.email, actorName: "직원 가" });
  });

  it("작성자를 보내지 않아도 저장되고, 이름을 못 읽으면 이메일 앞부분을 쓴다", async () => {
    getCrmUsers.mockRejectedValue(new Error("down"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await addNote(post({ content: "메모" }), params)).status).toBe(200);
    expect(createNote.mock.calls[0][0].data.actorName).toBe("staff");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("표시 이름이 비어 있으면 이메일 앞부분을 쓴다", async () => {
    getCrmUsers.mockResolvedValue([{ id: "u2", email: staff.email, displayName: " " }]);
    await addNote(post({ content: "메모" }), params);
    expect(createNote.mock.calls[0][0].data.actorName).toBe("staff");
  });

  it("이름 조회가 끝나지 않아도 메모는 저장된다", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      getCrmUsers.mockReturnValue(new Promise(() => {}));
      const pending = addNote(post({ content: "메모" }), params);
      await vi.advanceTimersByTimeAsync(2000);
      expect((await pending).status).toBe(200);
      expect(createNote.mock.calls[0][0].data.actorName).toBe("staff");
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });

  it("활동 기록 메모도 로그인한 계정으로 적는다", async () => {
    const response = await addMemo(post({ entityType: "SELLER", entityId: "s1", content: "메모", actor: "SYSTEM" }));
    expect(response.status).toBe(201);
    expect(createLog.mock.calls[0][0].data.actor).toBe(staff.email);
  });

  it("로그인하지 않으면 둘 다 막는다", async () => {
    getAuthContext.mockResolvedValue(null);
    expect((await addNote(post({ content: "메모" }), params)).status).toBe(401);
    expect((await addMemo(post({ entityType: "SELLER", entityId: "s1", content: "메모" }))).status).toBe(401);
    expect(createNote).not.toHaveBeenCalled();
    expect(createLog).not.toHaveBeenCalled();
  });
});
