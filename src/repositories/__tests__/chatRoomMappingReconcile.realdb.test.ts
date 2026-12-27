/**
 * 카톡 폴더 → 화이트리스트 정합(reconcileFolderRooms) 실 SQLite 회귀.
 * "폴더 = 수집 스위치" 정책(설계: kakao_folder_autoregister_design_20260708)의 핵심 케이스:
 *  신규 등록 · pause · resume · 수동방 불가침 · TXT_UPLOAD 존중 · entity 보존.
 * 격리 임시 DB 패턴은 actionProposal.transition.realdb.test.ts와 동일(공유 dev.db 미접촉).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pushSqliteTestSchema } from "@/test/sqlite-test-db";

const REPO_ROOT = process.cwd();
let tmpDir: string;
let dbPath: string;
let realPrisma: any;

vi.mock("@/lib/prisma", () => ({ getPrisma: () => realPrisma }));
vi.mock("@/lib/prisma-client", () => ({ isSqliteDatabaseUrl: () => true }));

const FOLDER = "folder-gonggu";

async function get(roomKey: string) {
  return realPrisma.chatRoomMapping.findUnique({
    where: { source_roomKey: { source: "KAKAO", roomKey } },
  });
}

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), "wag-crm-folder-reconcile-"));
  dbPath = join(tmpDir, "test.db");
  pushSqliteTestSchema(dbPath, REPO_ROOT);
  const generatedClientPath = join(REPO_ROOT, "prisma", "generated", "prisma-sqlite", "index.js");
  const { PrismaClient } = await import(/* @vite-ignore */ generatedClientPath);
  realPrisma = new PrismaClient({ datasources: { db: { url: `file:${dbPath}` } } });
}, 30000);

afterAll(async () => {
  await realPrisma?.$disconnect();
  rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await realPrisma.chatRoomMapping.deleteMany({});
});

describe("ChatRoomMappingRepository.reconcileFolderRooms — 폴더=수집 스위치 (실 SQLite)", () => {
  it("신규 폴더 방을 KATOK_AUTO·excluded=false·sourceFolderId로 등록한다", async () => {
    const { ChatRoomMappingRepository } = await import("../workRecordRepository");
    const res = await ChatRoomMappingRepository.reconcileFolderRooms({
      folderId: FOLDER,
      rooms: [{ roomKey: "r1", roomName: "방1", roomType: "GROUP" }],
    });
    expect(res.added).toBe(1);
    const row = await get("r1");
    expect(row.collectorType).toBe("KATOK_AUTO");
    expect(row.excluded).toBe(false);
    expect(row.sourceFolderId).toBe(FOLDER);
    expect(row.roomName).toBe("방1");
    expect(row.roomType).toBe("GROUP");
  });

  it("폴더에서 빠진 관리방은 pause(excluded=true)하되 행·데이터는 보존한다", async () => {
    const { ChatRoomMappingRepository } = await import("../workRecordRepository");
    await ChatRoomMappingRepository.reconcileFolderRooms({
      folderId: FOLDER,
      rooms: [{ roomKey: "r1" }, { roomKey: "r2" }],
    });
    const res = await ChatRoomMappingRepository.reconcileFolderRooms({
      folderId: FOLDER,
      rooms: [{ roomKey: "r1" }],
    });
    expect(res.paused).toBe(1);
    expect((await get("r2")).excluded).toBe(true);
    expect(await get("r2")).not.toBeNull(); // 데이터 보존(삭제 아님)
    expect((await get("r1")).excluded).toBe(false);
  });

  it("pause된 방이 폴더에 다시 들어오면 resume(excluded=false)한다", async () => {
    const { ChatRoomMappingRepository } = await import("../workRecordRepository");
    await ChatRoomMappingRepository.reconcileFolderRooms({ folderId: FOLDER, rooms: [{ roomKey: "r1" }] });
    await ChatRoomMappingRepository.reconcileFolderRooms({ folderId: FOLDER, rooms: [] });
    expect((await get("r1")).excluded).toBe(true);
    const res = await ChatRoomMappingRepository.reconcileFolderRooms({ folderId: FOLDER, rooms: [{ roomKey: "r1" }] });
    expect(res.resumed).toBe(1);
    expect((await get("r1")).excluded).toBe(false);
  });

  it("폴더 pause는 제외 출처를 FOLDER로 남기고, resume하면 출처를 지운다", async () => {
    const { ChatRoomMappingRepository } = await import("../workRecordRepository");
    await ChatRoomMappingRepository.reconcileFolderRooms({ folderId: FOLDER, rooms: [{ roomKey: "r1" }] });
    await ChatRoomMappingRepository.reconcileFolderRooms({ folderId: FOLDER, rooms: [] });
    expect((await get("r1")).excludedBy).toBe("FOLDER");
    await ChatRoomMappingRepository.reconcileFolderRooms({ folderId: FOLDER, rooms: [{ roomKey: "r1" }] });
    const row = await get("r1");
    expect(row.excluded).toBe(false);
    expect(row.excludedBy).toBeNull();
  });

  it("방 관리에서 직접 제외한 방은 폴더에 있어도 다시 켜지 않는다(이름 갱신은 계속)", async () => {
    const { ChatRoomMappingRepository } = await import("../workRecordRepository");
    await ChatRoomMappingRepository.reconcileFolderRooms({
      folderId: FOLDER,
      rooms: [{ roomKey: "r1", roomName: "방1" }],
    });
    await ChatRoomMappingRepository.upsert({ source: "KAKAO", roomKey: "r1", status: "EXCLUDED" });
    expect((await get("r1")).excludedBy).toBe("MANUAL");

    const res = await ChatRoomMappingRepository.reconcileFolderRooms({
      folderId: FOLDER,
      rooms: [{ roomKey: "r1", roomName: "방1-갱신" }],
    });
    expect(res.resumed).toBe(0);
    expect(res.keptManualExcluded).toBe(1);
    const row = await get("r1");
    expect(row.excluded).toBe(true);
    expect(row.excludedBy).toBe("MANUAL");
    expect(row.roomName).toBe("방1-갱신");
    expect(row.sourceFolderId).toBe(FOLDER);
  });

  it("정지한 방은 폴더에 있든 빠지든 정지로 남고 수집 대상에서 빠진다", async () => {
    const { ChatRoomMappingRepository } = await import("../workRecordRepository");
    const rooms = [{ roomKey: "r1" }];
    await ChatRoomMappingRepository.reconcileFolderRooms({ folderId: FOLDER, rooms });
    await ChatRoomMappingRepository.upsert({ source: "KAKAO", roomKey: "r1", status: "ENDED" });
    for (const present of [rooms, []]) {
      await ChatRoomMappingRepository.reconcileFolderRooms({ folderId: FOLDER, rooms: present });
      expect(await get("r1")).toMatchObject({ excluded: true, excludedBy: "ENDED" });
      expect(await ChatRoomMappingRepository.listWithCursors()).toEqual([]);
    }
  });

  it("직접 제외한 방이 폴더에서 빠져도 FOLDER로 덮어쓰지 않는다", async () => {
    const { ChatRoomMappingRepository } = await import("../workRecordRepository");
    await ChatRoomMappingRepository.reconcileFolderRooms({ folderId: FOLDER, rooms: [{ roomKey: "r1" }] });
    await ChatRoomMappingRepository.upsert({ source: "KAKAO", roomKey: "r1", status: "EXCLUDED" });
    const res = await ChatRoomMappingRepository.reconcileFolderRooms({ folderId: FOLDER, rooms: [] });
    expect(res.paused).toBe(0);
    const row = await get("r1");
    expect(row.excluded).toBe(true);
    expect(row.excludedBy).toBe("MANUAL");
  });

  it("출처 없는 옛 제외(excludedBy=null)는 종전대로 resume한다", async () => {
    const { ChatRoomMappingRepository } = await import("../workRecordRepository");
    await realPrisma.chatRoomMapping.create({
      data: { source: "KAKAO", roomKey: "legacy", collectorType: "KATOK_AUTO", excluded: true, sourceFolderId: FOLDER },
    });
    const res = await ChatRoomMappingRepository.reconcileFolderRooms({
      folderId: FOLDER,
      rooms: [{ roomKey: "legacy" }],
    });
    expect(res.resumed).toBe(1);
    expect((await get("legacy")).excluded).toBe(false);
  });

  it("직접 제외를 해제하면 출처가 지워지고 다음 정합에서 수집 대상으로 남는다", async () => {
    const { ChatRoomMappingRepository } = await import("../workRecordRepository");
    await ChatRoomMappingRepository.reconcileFolderRooms({ folderId: FOLDER, rooms: [{ roomKey: "r1" }] });
    await ChatRoomMappingRepository.upsert({ source: "KAKAO", roomKey: "r1", status: "EXCLUDED" });
    await ChatRoomMappingRepository.upsert({ source: "KAKAO", roomKey: "r1", status: "ACTIVE" });
    expect((await get("r1")).excludedBy).toBeNull();
    await ChatRoomMappingRepository.reconcileFolderRooms({ folderId: FOLDER, rooms: [{ roomKey: "r1" }] });
    expect((await get("r1")).excluded).toBe(false);
  });

  it("상태를 지정하지 않은 upsert(러너 등록·매핑 변경)는 제외 출처를 건드리지 않는다", async () => {
    const { ChatRoomMappingRepository } = await import("../workRecordRepository");
    await ChatRoomMappingRepository.upsert({ source: "KAKAO", roomKey: "r1", status: "EXCLUDED" });
    await ChatRoomMappingRepository.upsert({
      source: "KAKAO",
      roomKey: "r1",
      entityType: "SELLER",
      entityId: "seller-1",
    });
    const row = await get("r1");
    expect(row.excluded).toBe(true);
    expect(row.excludedBy).toBe("MANUAL");
  });

  it("수동 등록방(sourceFolderId=null)은 폴더에 없어도 pause하지 않는다", async () => {
    const { ChatRoomMappingRepository } = await import("../workRecordRepository");
    await realPrisma.chatRoomMapping.create({
      data: { source: "KAKAO", roomKey: "manual", collectorType: "KATOK_AUTO", excluded: false },
    });
    await ChatRoomMappingRepository.reconcileFolderRooms({ folderId: FOLDER, rooms: [{ roomKey: "r1" }] });
    const row = await get("manual");
    expect(row.excluded).toBe(false);
    expect(row.sourceFolderId).toBeNull();
  });

  it("TXT_UPLOAD 방은 폴더에 있어도 자동 승격하지 않고 skip한다", async () => {
    const { ChatRoomMappingRepository } = await import("../workRecordRepository");
    await realPrisma.chatRoomMapping.create({
      data: { source: "KAKAO", roomKey: "txt", collectorType: "TXT_UPLOAD", excluded: false },
    });
    const res = await ChatRoomMappingRepository.reconcileFolderRooms({
      folderId: FOLDER,
      rooms: [{ roomKey: "txt" }],
    });
    expect(res.skippedTxt).toBe(1);
    const row = await get("txt");
    expect(row.collectorType).toBe("TXT_UPLOAD");
    expect(row.sourceFolderId).toBeNull();
  });

  it("기존 entity 매핑(entityType/entityId)은 재정합 시 보존하고 roomName만 갱신한다", async () => {
    const { ChatRoomMappingRepository } = await import("../workRecordRepository");
    await ChatRoomMappingRepository.reconcileFolderRooms({
      folderId: FOLDER,
      rooms: [{ roomKey: "r1", roomName: "방1" }],
    });
    await realPrisma.chatRoomMapping.update({
      where: { source_roomKey: { source: "KAKAO", roomKey: "r1" } },
      data: { entityType: "SELLER", entityId: "seller-1" },
    });
    await ChatRoomMappingRepository.reconcileFolderRooms({
      folderId: FOLDER,
      rooms: [{ roomKey: "r1", roomName: "방1-갱신" }],
    });
    const row = await get("r1");
    expect(row.entityType).toBe("SELLER");
    expect(row.entityId).toBe("seller-1");
    expect(row.roomName).toBe("방1-갱신");
  });
});
