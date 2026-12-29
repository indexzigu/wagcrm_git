import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrationNeedsOwner, sqlNeedsOwner } from "../../infra/selfhost/expansion-sql-gate.mjs";

const NEW_TABLE = `-- CreateTable
CREATE TABLE "Memo" (
    "id" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT 'a;b -- not a comment',
    CONSTRAINT "Memo_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Memo_dealId_uq" ON "Memo"("dealId");
ALTER TABLE "Memo" ADD CONSTRAINT "Memo_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- 정책 0개
ALTER TABLE "Memo" ENABLE ROW LEVEL SECURITY;
`;

describe("sqlNeedsOwner — statements that pass without asking", () => {
  it.each([
    ["new table with its own unique index, FK and RLS", NEW_TABLE],
    ["schema-qualified new table", 'CREATE TABLE "public"."Memo" ("id" TEXT); CREATE UNIQUE INDEX "k" ON "Memo"("id");'],
    ["enum type", `CREATE TYPE "Mood" AS ENUM ('GOOD', 'BAD');`],
    ["nullable column", 'ALTER TABLE "Deal" ADD COLUMN     "memo" TEXT;'],
    ["NOT NULL column with a default", 'ALTER TABLE "Deal" ADD COLUMN "n" INTEGER NOT NULL DEFAULT 0;'],
    ["several added columns", `ALTER TABLE "Deal" ADD COLUMN "a" DECIMAL(14,2),\nADD COLUMN "b" TEXT NOT NULL DEFAULT 'x, y';`],
    ["array default", `ALTER TABLE "Deal" ADD COLUMN "a" TEXT[] DEFAULT ARRAY['a','b']::TEXT[];`],
    ["harmless default functions and casts", `ALTER TABLE "Deal" ADD COLUMN "a" TIMESTAMP(3) NOT NULL DEFAULT now(), ADD COLUMN "b" UUID DEFAULT gen_random_uuid(), ADD COLUMN "c" DECIMAL(10,2) DEFAULT '0'::DECIMAL(10,2), ADD COLUMN "d" "Mood" DEFAULT 'GOOD'::"public"."Mood";`],
    ["plain index on an existing table", 'CREATE INDEX "i" ON "Deal"("a", "b" DESC);'],
    ["block comment, nested", '/* a /* DROP TABLE "Deal"; */ b */ CREATE INDEX "i" ON "Deal"("a");'],
  ])("%s", (_n, sql) => expect(sqlNeedsOwner(sql)).toBeNull());
});

describe("sqlNeedsOwner — statements that need the owner", () => {
  it.each([
    ["drop table", 'DROP TABLE "Deal";'],
    ["drop column", 'ALTER TABLE "Deal" DROP COLUMN "memo";'],
    ["drop hidden behind an added column", 'ALTER TABLE "Deal" ADD COLUMN "a" TEXT, DROP COLUMN "memo";'],
    ["type change", 'ALTER TABLE "Deal" ALTER COLUMN "n" SET DATA TYPE TEXT;'],
    ["rename", 'ALTER TABLE "Deal" RENAME COLUMN "a" TO "b";'],
    ["update", `UPDATE "Deal" SET "a" = 'x';`],
    ["delete", 'DELETE FROM "Deal";'],
    ["truncate", 'TRUNCATE "Deal";'],
    ["insert", `INSERT INTO "Deal" VALUES ('x');`],
    ["data-changing CTE", 'WITH d AS (DELETE FROM "Deal" RETURNING *) SELECT 1;'],
    ["function call in a default (runs during the ALTER)", 'ALTER TABLE "Deal" ADD COLUMN "a" BOOLEAN DEFAULT lo_unlink(16384);'],
    ["schema-qualified function in a default", 'ALTER TABLE "Deal" ADD COLUMN "a" INT DEFAULT public.now();'],
    ["quoted function in a default", 'ALTER TABLE "Deal" ADD COLUMN "a" INT DEFAULT "wipe"();'],
    ["function call nested in a default", 'ALTER TABLE "Deal" ADD COLUMN "a" INT DEFAULT (1 + wipe());'],
    ["ON ONLY is a keyword, not a table called only", 'CREATE TABLE "only" ("id" TEXT); CREATE UNIQUE INDEX "i" ON ONLY "Deal"("id");'],
    ["three-part name", 'CREATE TABLE "a"."b" ("id" TEXT); CREATE UNIQUE INDEX "i" ON "a"."b"."c"("id");'],
    ["backslash in an ordinary string", `ALTER TABLE "Deal" ADD COLUMN "a" TEXT DEFAULT '\\''; DROP TABLE "Deal"; --';`],
    ["name longer than PostgreSQL allows", `ALTER TABLE "Deal" ADD COLUMN "a" INT DEFAULT ${"a".repeat(200)}now();`],
    ["DO block", 'DO $$ BEGIN DELETE FROM "Deal"; END $$;'],
    ["escape string that would hide a statement", `ALTER TABLE "Deal" ADD COLUMN "a" TEXT DEFAULT E'\\''; DROP TABLE "Deal"; --';`],
    ["NOT NULL column without a default", 'ALTER TABLE "Deal" ADD COLUMN "n" INTEGER NOT NULL;'],
    ["DEFAULT only as a quoted name", 'ALTER TABLE "Deal" ADD COLUMN "DEFAULT" INTEGER NOT NULL;'],
    ["unique column on an existing table", 'ALTER TABLE "Deal" ADD COLUMN "n" INTEGER UNIQUE;'],
    ["FK column on an existing table", 'ALTER TABLE "Deal" ADD COLUMN "n" TEXT REFERENCES "Seller"("id");'],
    ["unique index on an existing table", 'CREATE UNIQUE INDEX "i" ON "Deal"("a");'],
    ["constraint on an existing table", 'ALTER TABLE "Deal" ADD CONSTRAINT "c" CHECK ("a" > 0);'],
    ["RLS off on a new table", 'CREATE TABLE "M" ("id" TEXT); ALTER TABLE "M" DISABLE ROW LEVEL SECURITY;'],
    ["IF NOT EXISTS does not prove the table is new", 'CREATE TABLE IF NOT EXISTS "Deal" ("id" TEXT); CREATE UNIQUE INDEX "i" ON "Deal"("id");'],
    ["same name in another schema is not the new table", 'CREATE TABLE "x"."Deal" ("id" TEXT); CREATE UNIQUE INDEX "i" ON "Deal"("id");'],
    ["unquoted name folds to lower case, not to the quoted one", 'CREATE TABLE Deal (id TEXT); CREATE UNIQUE INDEX "i" ON "Deal"("id");'],
    ["create table as select", 'CREATE TABLE "M" AS SELECT * FROM "Deal";'],
    ["inheriting table", 'CREATE TABLE "M" ("id" TEXT) INHERITS ("Deal");'],
    ["enum change", `ALTER TYPE "Mood" ADD VALUE 'OK';`],
    ["function", "CREATE FUNCTION f() RETURNS void LANGUAGE sql AS 'DELETE FROM x';"],
    ["grant", 'GRANT ALL ON "Deal" TO anon;'],
    ["comment ends at a carriage return", '-- x\rDROP TABLE "Deal";\nCREATE INDEX "i" ON "Deal"("a");'],
    ["unterminated string", `ALTER TABLE "Deal" ADD COLUMN "a" TEXT DEFAULT 'x;`],
    ["unterminated comment", 'CREATE INDEX "i" ON "Deal"("a"); /* x'],
    ["comments only", "-- nothing here\n"],
    ["empty file", ""],
  ])("%s", (_n, sql) => expect(sqlNeedsOwner(sql)).toEqual(expect.any(String)));

  it("quotes the offending statement, one line, capped", () => {
    expect(sqlNeedsOwner(`${NEW_TABLE}\nALTER TABLE "Deal"\n  DROP COLUMN "memo";`)).toBe('ALTER TABLE "Deal" DROP COLUMN "memo"');
    expect(sqlNeedsOwner(`DELETE FROM "Deal" WHERE "a" IN (${"1,".repeat(200)}1);`)!.length).toBeLessThanOrEqual(121);
  });
});

describe("migrationNeedsOwner — which files pass at all", () => {
  const p = "prisma/migrations/20270101000000_memo/migration.sql";
  it("only an added migration.sql with passing SQL", () => {
    const of = (status: string, path = p, mode = "100644", sql = NEW_TABLE) => migrationNeedsOwner({ status, path, mode, sql });
    expect(of("A")).toBeNull();
    expect(of("M")).toMatch(/수정/);
    expect(of("D", p, "000000", "")).toMatch(/삭제/);
    expect(of("T")).toEqual(expect.any(String));
    expect(of("A", p, "120000")).toEqual(expect.any(String)); // symlink: git shows the link text, prisma reads the target
    expect(of("A", p, "160000")).toEqual(expect.any(String)); // submodule
    for (const other of ["prisma/migrations/migration_lock.toml", "Prisma/migrations/x/migration.sql", "prisma/migrations/x/Migration.sql", "prisma/migrations/x/y/migration.sql"])
      expect(of("A", other)).toEqual(expect.any(String));
  });
});

// Control on real files: the gate is only useful if ordinary past migrations pass and destructive ones do not.
describe("every migration in the repo", () => {
  const dir = join(process.cwd(), "prisma/migrations");
  const files = readdirSync(dir).filter((d) => existsSync(join(dir, d, "migration.sql")));
  const read = (d: string) => readFileSync(join(dir, d, "migration.sql"), "utf8");
  // Deliberately crude and independent of the gate: comment lines removed, then keyword search.
  const crude = (sql: string) =>
    /\b(DROP|TRUNCATE|UPDATE\s+"|DELETE\s+FROM|INSERT|RENAME|ALTER\s+COLUMN|DO\s+\$)/i.test(sql.replace(/--.*$/gm, ""));
  it("none with a destructive keyword passes, and some of both kinds exist", () => {
    const risky = files.filter((d) => crude(read(d)));
    expect(risky.length).toBeGreaterThan(0);
    expect(risky.filter((d) => sqlNeedsOwner(read(d)) === null)).toEqual([]);
    expect(files.filter((d) => sqlNeedsOwner(read(d)) === null).length).toBeGreaterThan(0);
  });
  it.each([
    "20261224120000_channel_price_record",
    "20261226120000_cash_balance_entry",
    "20261226140000_ledger_entry",
    "20261227150000_ledger_entry_spent_by",
  ])("%s passes", (d) => expect(sqlNeedsOwner(read(d))).toBeNull());
});
