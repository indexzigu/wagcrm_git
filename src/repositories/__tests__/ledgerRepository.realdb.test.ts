/** 비용 장부 저장소 실 SQLite 회귀 — 한국 시간 연도 경계 · 다시 넣기 · 확인과 되돌리기. 공유 dev.db 는 건드리지 않는다. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { parseBankPaste } from "@/lib/ledger-book";
import { pushSqliteTestSchema } from "@/test/sqlite-test-db";

let tmpDir: string;
let prisma: PrismaClient;
vi.mock("@/lib/prisma", () => ({ getPrisma: () => prisma }));

import { ledgerRepository } from "../ledgerRepository";

const paste = (...lines: string[]) => parseBankPaste(lines.join("\n")).rows;
const LAST = "2026-12-31\t23:59:59\t1000\t0\t9000\t가\t체크\t\t가";
const FIRST = "2027-01-01\t00:00:00\t2000\t0\t7000\t나\t체크\t\t나";

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), "wag-crm-ledger-"));
  const dbPath = join(tmpDir, "test.db");
  pushSqliteTestSchema(dbPath, process.cwd());
  const client = await import(/* @vite-ignore */ join(process.cwd(), "prisma", "generated", "prisma-sqlite", "index.js"));
  prisma = new client.PrismaClient({ datasources: { db: { url: `file:${dbPath}` } } });
}, 30000);

afterAll(async () => {
  await prisma?.$disconnect();
  rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await prisma.ledgerEntry.deleteMany({});
});

describe("ledgerRepository (실 SQLite)", () => {
  it("한국 시간으로 해를 나눈다", async () => {
    await ledgerRepository.addNew(paste(LAST, FIRST), "owner@example.com");
    expect((await ledgerRepository.listYear(2026)).map((row) => [row.date, row.amount])).toEqual([["2026-12-31", -1000]]);
    expect((await ledgerRepository.listYear(2027)).map((row) => [row.date, row.amount])).toEqual([["2027-01-01", -2000]]);
  });

  it("다시 넣으면 새 거래만 들어가고 확인한 분류는 그대로다", async () => {
    expect(await ledgerRepository.addNew(paste(LAST), "owner@example.com")).toBe(1);
    const [{ id }] = await ledgerRepository.listYear(2026);
    await ledgerRepository.classify([id], "SUPPLIES", "CARD");
    expect(await ledgerRepository.addNew(paste(LAST, FIRST), "owner@example.com")).toBe(1);
    expect(await ledgerRepository.listYear(2026)).toMatchObject([{ id, category: "SUPPLIES", evidence: "CARD" }]);
  });

  it("확인한 때를 남기고 되돌리면 지운다", async () => {
    await ledgerRepository.addNew(paste(LAST), "owner@example.com");
    const [{ id }] = await ledgerRepository.listYear(2026);
    await ledgerRepository.classify([id], "SUPPLIES", "CARD");
    expect((await prisma.ledgerEntry.findUniqueOrThrow({ where: { id } })).confirmedAt).toBeInstanceOf(Date);
    await ledgerRepository.classify([id], null, null);
    expect(await prisma.ledgerEntry.findUniqueOrThrow({ where: { id } })).toMatchObject({ category: null, evidence: null, confirmedAt: null });
  });
});
