/**
 * Real-PostgreSQL contract for `recalculateCampaignRounds`.
 *
 * The unit test (campaignService.recalcRounds.test.ts) uses a fake tx, so it cannot see
 * what actually broke in production: the (dealId, sellerId, roundNumber) uniqueness is a
 * plain NON-deferrable unique index, checked per row, not at commit. Only a real index
 * can prove the two-phase renumbering never collides.
 *
 * Opt-in: set CAMPAIGN_ROUNDS_REALPG_ADMIN_URL to a disposable local PostgreSQL URL
 * (throw-away container on a random loopback port). The test works in its OWN schema and
 * drops it in afterAll; it never runs `prisma migrate deploy` and never creates app tables
 * in the public schema (the DB-exposure audit rejects a database that has them).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { assertDisposablePostgresUrl } from "@/lib/agent-worker/__tests__/support/disposable-postgres";
import { recalculateCampaignRounds } from "../campaignRounds";

const adminUrl = process.env.CAMPAIGN_ROUNDS_REALPG_ADMIN_URL ?? "";
const enabled = adminUrl.length > 0;

// The service skips the advisory lock on sqlite; force the Postgres branch.
vi.mock("@/lib/prisma-client", () => ({
  isSqliteDatabaseUrl: () => false,
}));

const DEAL = "deal-1";
const SELLER = "seller-1";

type Row = {
  id: string;
  roundNumber: number | null;
  campaignName: string | null;
  dealName: string;
  alias: string | null;
  name: string;
};

/** Thin tx adapter: same semantics as the Prisma calls the service makes, backed by real SQL. */
function sqlTx(tx: PrismaClient) {
  return {
    $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => tx.$executeRaw(strings, ...values),
    salesCampaign: {
      findMany: async (args: { where: { dealId: string; sellerId: string } }) => {
        const rows = await tx.$queryRawUnsafe<Row[]>(
          `SELECT c."id", c."roundNumber", c."campaignName", d."dealName", s."alias", s."name"
             FROM "SalesCampaign" c
             JOIN "Deal" d ON d."id" = c."dealId"
             JOIN "Seller" s ON s."id" = c."sellerId"
            WHERE c."dealId" = $1 AND c."sellerId" = $2
            ORDER BY c."startDate" ASC, c."createdAt" ASC`,
          args.where.dealId,
          args.where.sellerId,
        );
        return rows.map((r) => ({
          id: r.id,
          roundNumber: r.roundNumber,
          campaignName: r.campaignName,
          deal: { dealName: r.dealName },
          seller: { alias: r.alias, name: r.name },
        }));
      },
      update: async (args: {
        where: { id: string };
        data: { roundNumber?: number | null; campaignName?: string | null };
      }) => {
        const sets: string[] = [];
        const params: unknown[] = [];
        for (const key of ["roundNumber", "campaignName"] as const) {
          if (key in args.data) {
            params.push(args.data[key] ?? null);
            sets.push(`"${key}" = $${params.length}`);
          }
        }
        params.push(args.where.id);
        await tx.$executeRawUnsafe(
          `UPDATE "SalesCampaign" SET ${sets.join(", ")} WHERE "id" = $${params.length}`,
          ...params,
        );
      },
    },
  };
}

describe.skipIf(!enabled)("recalculateCampaignRounds against a real unique index", () => {
  const schema = `rc_realpg_${randomBytes(6).toString("hex")}`;
  let admin: PrismaClient;
  let db: PrismaClient;
  let created = false;

  beforeAll(async () => {
    await assertDisposablePostgresUrl(adminUrl);
    admin = new PrismaClient({ datasourceUrl: adminUrl });
    await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    created = true;

    const url = new URL(adminUrl);
    url.searchParams.set("schema", schema);
    db = new PrismaClient({ datasourceUrl: url.toString() });

    await db.$executeRawUnsafe(`CREATE TABLE "Deal" ("id" TEXT PRIMARY KEY, "dealName" TEXT NOT NULL)`);
    await db.$executeRawUnsafe(`CREATE TABLE "Seller" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL, "alias" TEXT)`);
    await db.$executeRawUnsafe(
      `CREATE TABLE "SalesCampaign" (
         "id" TEXT PRIMARY KEY,
         "dealId" TEXT NOT NULL,
         "sellerId" TEXT NOT NULL,
         "startDate" TIMESTAMP(3) NOT NULL,
         "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
         "roundNumber" INTEGER,
         "campaignName" TEXT
       )`,
    );
    // Verbatim from prisma/migrations/00000000000000_init/migration.sql (schema comes from search_path).
    await db.$executeRawUnsafe(
      `CREATE UNIQUE INDEX "SalesCampaign_dealId_sellerId_roundNumber_key" ON "SalesCampaign"("dealId", "sellerId", "roundNumber")`,
    );
    await db.$executeRawUnsafe(`INSERT INTO "Deal" ("id","dealName") VALUES ('${DEAL}','synthetic deal')`);
    await db.$executeRawUnsafe(
      `INSERT INTO "Seller" ("id","name","alias") VALUES ('${SELLER}','synthetic seller',NULL)`,
    );
  }, 60_000);

  afterAll(async () => {
    await db?.$disconnect();
    try {
      if (created) await admin.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
    } catch (error) {
      throw new Error(
        `failed to drop schema ${schema} this test created — drop it by hand: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      await admin?.$disconnect();
    }
  });

  beforeEach(async () => {
    await db.$executeRawUnsafe(`DELETE FROM "SalesCampaign"`);
  });

  let seq = 0;
  async function insert(id: string, day: number, roundNumber: number | null, exec: PrismaClient = db) {
    seq += 1;
    await exec.$executeRawUnsafe(
      `INSERT INTO "SalesCampaign" ("id","dealId","sellerId","startDate","createdAt","roundNumber")
       VALUES ($1,$2,$3, TIMESTAMP '2030-01-01' + ($4 || ' days')::interval, TIMESTAMP '2030-01-01' + ($5 || ' seconds')::interval, $6)`,
      id,
      DEAL,
      SELLER,
      String(day),
      String(seq),
      roundNumber,
    );
  }

  async function recalcInTx(mutate?: (tx: PrismaClient) => Promise<void>) {
    await db.$transaction(async (tx) => {
      if (mutate) await mutate(tx as PrismaClient);
      await recalculateCampaignRounds(DEAL, SELLER, sqlTx(tx as PrismaClient));
    });
  }

  async function snapshot() {
    return db.$queryRawUnsafe<Array<{ id: string; roundNumber: number | null }>>(
      `SELECT "id","roundNumber" FROM "SalesCampaign" WHERE "dealId"=$1 AND "sellerId"=$2 ORDER BY "startDate" ASC, "createdAt" ASC`,
      DEAL,
      SELLER,
    );
  }

  it("uses a plain, non-deferrable unique index (premise of the two-phase update)", async () => {
    const rows = await db.$queryRawUnsafe<Array<{ indexdef: string }>>(
      `SELECT indexdef FROM pg_indexes WHERE schemaname = $1 AND indexname = 'SalesCampaign_dealId_sellerId_roundNumber_key'`,
      schema,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].indexdef).toMatch(/CREATE UNIQUE INDEX/);
    const constraints = await db.$queryRawUnsafe<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = $1 AND c.contype = 'u'`,
      schema,
    );
    expect(constraints[0].n).toBe(0);
  });

  it("(a) inserts a new campaign between rounds 1 and 2", async () => {
    await insert("c1", 1, 1);
    await insert("c2", 10, 2);
    await recalcInTx((tx) => insert("mid", 5, null, tx));
    expect(await snapshot()).toEqual([
      { id: "c1", roundNumber: 1 },
      { id: "mid", roundNumber: 2 },
      { id: "c2", roundNumber: 3 },
    ]);
  });

  it("(b) inserts a campaign at the very front", async () => {
    await insert("c1", 5, 1);
    await insert("c2", 10, 2);
    await insert("c3", 15, 3);
    await recalcInTx((tx) => insert("front", 1, null, tx));
    expect(await snapshot()).toEqual([
      { id: "front", roundNumber: 1 },
      { id: "c1", roundNumber: 2 },
      { id: "c2", roundNumber: 3 },
      { id: "c3", roundNumber: 4 },
    ]);
  });

  it("(c) moves the last round's startDate to the front", async () => {
    await insert("c1", 5, 1);
    await insert("c2", 10, 2);
    await insert("c3", 15, 3);
    await recalcInTx(async (tx) => {
      await tx.$executeRawUnsafe(`UPDATE "SalesCampaign" SET "startDate" = TIMESTAMP '2029-12-01' WHERE "id" = 'c3'`);
    });
    expect(await snapshot()).toEqual([
      { id: "c3", roundNumber: 1 },
      { id: "c1", roundNumber: 2 },
      { id: "c2", roundNumber: 3 },
    ]);
  });

  it("(d) closes the gap after deleting a middle round", async () => {
    await insert("c1", 5, 1);
    await insert("c2", 10, 2);
    await insert("c3", 15, 3);
    await recalcInTx(async (tx) => {
      await tx.$executeRawUnsafe(`DELETE FROM "SalesCampaign" WHERE "id" = 'c2'`);
    });
    expect(await snapshot()).toEqual([
      { id: "c1", roundNumber: 1 },
      { id: "c3", roundNumber: 2 },
    ]);
  });
});
