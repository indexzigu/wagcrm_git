/** 통장 거래 저장소 실 SQLite 회귀 — 한국 시간 연도 경계 · 다시 넣기 · 확인과 되돌리기. 공유 dev.db 는 건드리지 않는다. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { parseBankPaste, parseSheetPaste } from "@/lib/ledger-book";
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

  it("고른 때를 남기고, 지운 거래는 자동 분류가 다시 채우지 않는다", async () => {
    await ledgerRepository.addNew(paste(LAST), "owner@example.com");
    const [{ id }] = await ledgerRepository.listYear(2026);
    await ledgerRepository.classify([id], "SUPPLIES", "CARD");
    expect((await prisma.ledgerEntry.findUniqueOrThrow({ where: { id } })).confirmedAt).toBeInstanceOf(Date);
    await ledgerRepository.classify([id], null, null);
    expect(await prisma.ledgerEntry.findUniqueOrThrow({ where: { id } })).toMatchObject({ category: null, evidence: null });
    expect(await ledgerRepository.listUnconfirmed()).toEqual([]);
  });

  it("기간은 끝 날을 빼고 오래된 것부터 읽고, 그 앞 잔액을 찾는다", async () => {
    await ledgerRepository.addNew(paste(LAST, FIRST), "owner@example.com");
    const newYear = new Date("2027-01-01T00:00:00+09:00");
    expect((await ledgerRepository.listRange(new Date("2026-12-01T00:00:00+09:00"), newYear)).map((row) => row.balance)).toEqual([9000]);
    expect(await ledgerRepository.balanceBefore(newYear)).toBe(9000);
    expect(await ledgerRepository.balanceBefore(new Date("2026-01-01T00:00:00+09:00"))).toBeNull();
  });

  it("거래처마다 가장 최근에 고른 분류를 배운다", async () => {
    await ledgerRepository.addNew(paste(LAST, FIRST.replaceAll("나", "가")), "owner@example.com");
    const [older] = await ledgerRepository.listYear(2026);
    const [newer] = await ledgerRepository.listYear(2027);
    await ledgerRepository.classify([older.id], "SUPPLIES", "CARD");
    await ledgerRepository.classify([newer.id], "SHIPPING", "TAX_INVOICE");
    expect(await ledgerRepository.learnedCategories()).toEqual([
      { counterparty: "가", deposit: false, category: "SHIPPING", evidence: "TAX_INVOICE", method: "체크" },
    ]);
  });

  it("자동 분류는 확인하기 전까지 배우지 않고, 오너가 고른 거래를 덮지 않는다", async () => {
    await ledgerRepository.addNew(paste(LAST, FIRST), "owner@example.com");
    const [mine] = await ledgerRepository.listYear(2026);
    const [auto] = await ledgerRepository.listYear(2027);
    await ledgerRepository.classify([mine.id], "SUPPLIES", "CARD");
    expect(await ledgerRepository.classifyAuto([mine.id, auto.id], { category: "AD", evidence: "CARD" }, null)).toBe(1);
    expect(await ledgerRepository.listYear(2026)).toMatchObject([{ category: "SUPPLIES", confirmed: true }]);
    expect(await ledgerRepository.listUnconfirmed()).toMatchObject([{ id: auto.id, category: "AD", confirmed: false }]);
    expect((await ledgerRepository.learnedCategories()).map((item) => item.counterparty)).toEqual(["가"]);

    expect(await ledgerRepository.classifyAuto([auto.id], { category: "TRAVEL", evidence: "CARD" }, null)).toBe(0);

    const seen = { category: "AD", evidence: "CARD" } as const;
    expect(await ledgerRepository.confirm([{ id: auto.id, category: "TRAVEL", evidence: "CARD" }])).toBe(0);
    expect(await ledgerRepository.confirm([{ id: mine.id, ...seen }, { id: auto.id, ...seen }])).toBe(1);
    expect(await ledgerRepository.listUnconfirmed()).toEqual([]);
    expect((await ledgerRepository.learnedCategories()).map((item) => item.counterparty)).toEqual(["나", "가"]);
  });

  it("증빙을 적지 않은 카드 거래는 카드 증빙으로 읽고, 확인하면 그대로 저장한다", async () => {
    await ledgerRepository.addNew(paste(LAST), "owner@example.com");
    const [{ id, evidence }] = await ledgerRepository.listYear(2026);
    expect(evidence).toBe("CARD");
    await ledgerRepository.classifyAuto([id], { category: "AD", evidence: null }, null);
    expect(await ledgerRepository.confirm([{ id, category: "AD", evidence: "CARD" }])).toBe(1);
    expect(await prisma.ledgerEntry.findUniqueOrThrow({ where: { id } })).toMatchObject({ evidence: "CARD" });
  });

  it("쓴 사람을 적고 지운다. 자동 분류와 확인은 건드리지 않는다", async () => {
    await ledgerRepository.addNew(paste(LAST), "owner@example.com");
    const read = async () => (await ledgerRepository.listRange(new Date("2026-12-01T00:00:00+09:00"), new Date("2027-01-01T00:00:00+09:00")))[0];
    const { id, spentBy } = await read();
    expect(spentBy).toBeNull();
    expect(await ledgerRepository.setSpender(id, "STAFF")).toBe(1);
    await ledgerRepository.classifyAuto([id], { category: "AD", evidence: "CARD" }, null);
    expect(await read()).toMatchObject({ spentBy: "STAFF", category: "AD", confirmed: false });
    await ledgerRepository.setSpender(id, null);
    expect((await read()).spentBy).toBeNull();
  });

  it("고른 분류는 같은 거래처의 손대지 않은 거래만 따라가고, 나중에 고른 것을 배운다", async () => {
    const other = "2026-12-30\t10:00:00\t3000\t0\t10000\t가\t체크\t\t가";
    const refund = "2026-12-29\t10:00:00\t0\t500\t13000\t가\t체크\t\t가";
    await ledgerRepository.addNew(paste(LAST, other, refund, FIRST), "owner@example.com");
    const [, older, newer] = await ledgerRepository.listYear(2026);
    await ledgerRepository.classify([newer.id], "AD", "CARD");
    // 두 번을 같은 밀리초에 고르면 순서를 알 수 없다.
    await prisma.ledgerEntry.update({ where: { id: newer.id }, data: { confirmedAt: new Date(Date.now() - 1000) } });
    await ledgerRepository.classify([older.id], "SUPPLIES", "CARD");
    expect(await ledgerRepository.learnedCategories()).toMatchObject([{ category: "SUPPLIES" }]);

    await prisma.ledgerEntry.update({ where: { id: newer.id }, data: { confirmedAt: null } });
    expect(await ledgerRepository.followChoice([older.id], { category: "SUPPLIES", evidence: "CARD" })).toBe(1);
    expect((await ledgerRepository.listYear(2026)).map((row) => row.category)).toEqual([null, "SUPPLIES", "SUPPLIES"]);
  });

  it("시트에서 옮긴 옛 거래는 잔액을 모르고, 앞 잔액을 찾을 때 쓰지 않는다", async () => {
    const sheet = ["출금\t가\t\t\t\t\t\t26-12-30\t500", "출금\t나\t\t\t\t\t\t25-12-30\t700"].join("\n");
    await ledgerRepository.addNew([...paste(LAST), ...parseSheetPaste(sheet).rows], "owner@example.com");
    const at = (ymd: string) => new Date(`${ymd}T00:00:00+09:00`);
    expect((await ledgerRepository.listRange(at("2025-12-01"), at("2027-01-01"))).map((row) => [row.amount, row.balance])).toEqual([[-700, null], [-500, null], [-1000, 9000]]);
    expect(await ledgerRepository.balanceBefore(at("2026-12-31"))).toBeNull();
    expect(await ledgerRepository.balanceBefore(at("2027-01-01"))).toBe(9000);
    expect(await ledgerRepository.sourceEdges()).toEqual({ firstBankDay: "2026-12-31", lastSheetDay: "2026-12-30" });
    // 장부를 만들지 않는 해의 거래는 자동 분류에 넘기지 않는다.
    expect((await ledgerRepository.listUnconfirmed()).map((row) => row.amount)).toEqual([-500, -1000]);
  });
});
