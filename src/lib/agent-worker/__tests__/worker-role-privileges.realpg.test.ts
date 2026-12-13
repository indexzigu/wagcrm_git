/**
 * Ephemeral PostgreSQL privilege check for the `wag_agent_worker` role (plan contract 5)
 * plus an end-to-end run of the executor operations AS the worker role.
 *
 * Opt-in: set AGENT_WORKER_PRIVILEGE_TEST_ADMIN_URL to a superuser URL of a
 * disposable local PostgreSQL (for example a throw-away `postgres:17` container on a
 * random loopback port). The test creates the worker role, applies every Prisma
 * migration (so the grant block of the AgentJob migration runs for real), then probes
 * the role.
 *
 * Two rules keep this off any database that matters. A role left behind here does not
 * stay inert: the AgentJob migration's `IF EXISTS` grant block hands any surviving
 * `wag_agent_worker` real privileges the next time it runs.
 *   1. `assertDisposablePostgresUrl` refuses production endpoints. It reads the
 *      repository `.env` to learn which host:port is off-limits — never to connect,
 *      and never echoing the value.
 *   2. The role must not already exist. This test creates it and drops exactly what
 *      it created. It never adopts, alters or drops a pre-existing role: on the
 *      self-hosted stack that role is the live worker's login, so taking it over
 *      would rotate the running worker's password.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { assertDisposablePostgresUrl } from "./support/disposable-postgres";
import type { AgentJobRecord } from "@/repositories/agentJobRepository";
import type { AgentJobPayload } from "@/lib/agent-worker/contracts";

const adminUrl = process.env.AGENT_WORKER_PRIVILEGE_TEST_ADMIN_URL ?? "";
const enabled = adminUrl.length > 0;

// The executor and every repository it reuses resolve their client through
// getPrisma(); here that client connects as the worker role.
let worker: PrismaClient | undefined;
vi.mock("@/lib/prisma", () => ({
  getPrisma: () => {
    if (!worker) throw new Error("worker client not initialized");
    return worker;
  },
}));
vi.mock("@/lib/prisma-client", () => ({
  isSqliteDatabaseUrl: () => false,
}));

function workerUrlFrom(url: string, password: string): string {
  const parsed = new URL(url);
  parsed.username = "wag_agent_worker";
  parsed.password = password;
  return parsed.toString();
}

async function expectDenied(promise: Promise<unknown>, label: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error, `${label} must be denied`).not.toBeNull();
  const message = error instanceof Error ? error.message : String(error);
  expect(message, label).toMatch(/permission denied|must be owner|42501/i);
}

function jobFor(operation: AgentJobPayload["operation"], input: AgentJobPayload["input"]): AgentJobRecord {
  return {
    id: `priv-exec-${operation}`,
    idempotencyKey: `priv-exec-${operation}`,
    payload: {
      schemaVersion: 1,
      taskType: "deterministic",
      skill: "none",
      operation,
      input,
      origin: { source: "hermes_slack", correlationId: "c", requesterDigest: "r", threadDigest: "t" },
    },
    status: "RUNNING",
    workerId: "priv-worker",
    leaseExpiresAt: new Date(Date.now() + 120_000),
    heartbeatAt: new Date(),
    attempt: 0,
    result: null,
    failureCode: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

const python = { decideRoute: async () => ({ status: "ACCEPTED", route: "python", model: "python", reason: "deterministic" }) as const };

describe.skipIf(!enabled)("wag_agent_worker least-privilege (ephemeral PostgreSQL)", () => {
  // base64url, so the literal below carries no quote to escape.
  const password = randomBytes(18).toString("base64url");
  let admin: PrismaClient;
  let createdRole = false;

  beforeAll(async () => {
    await assertDisposablePostgresUrl(adminUrl);
    admin = new PrismaClient({ datasourceUrl: adminUrl });

    // A pre-existing role is refused rather than adopted: the test cannot tell a
    // crashed earlier run from a database whose `wag_agent_worker` is somebody's live
    // login, and the difference decides whether dropping it in afterAll is cleanup or
    // an outage. Refusing keeps "drop only what this run created" structural.
    const existing = await admin.$queryRawUnsafe<Array<{ present: number }>>(
      `SELECT 1 AS present FROM pg_roles WHERE rolname = 'wag_agent_worker'`,
    );
    if (existing.length > 0) {
      throw new Error(
        "privilege test refuses a database that already has a wag_agent_worker role — " +
          "use a fresh throw-away container, or drop the leftover role there by hand",
      );
    }
    await admin.$executeRawUnsafe(`CREATE ROLE wag_agent_worker LOGIN PASSWORD '${password}'`);
    createdRole = true;

    execFileSync("./node_modules/.bin/prisma", ["migrate", "deploy", "--schema", "prisma/schema.prisma"], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: adminUrl, DIRECT_URL: adminUrl },
      stdio: "pipe",
    });
    // The AgentJob migration grants this role its privileges from an `IF EXISTS` block,
    // so the grants only land when that migration runs while the role exists. On a
    // database whose migrations were already applied, `migrate deploy` is a no-op and
    // the freshly created role ends up with nothing — every probe below would then
    // fail as "permission denied" and read like a privilege regression. Say so here
    // instead.
    const [{ granted }] = await admin.$queryRawUnsafe<Array<{ granted: boolean }>>(
      `SELECT has_table_privilege('wag_agent_worker', '"AgentJob"', 'SELECT') AS granted`,
    );
    if (!granted) {
      throw new Error(
        "the AgentJob migration's grant block did not run for the freshly created role — " +
          "this database already had the migrations applied; use a fresh throw-away container",
      );
    }

    worker = new PrismaClient({ datasourceUrl: workerUrlFrom(adminUrl, password) });

    // Seed (admin) one partner/seller/deal/campaign for the executor run.
    await admin.$executeRawUnsafe(
      `INSERT INTO "Partner" ("id","name","type","businessNumber","createdAt","updatedAt") VALUES ('priv-partner-1','privilege partner','BRAND','123-45-67890',now(),now()) ON CONFLICT DO NOTHING`,
    );
    await admin.$executeRawUnsafe(
      `INSERT INTO "Seller" ("id","name","snsType","snsHandle","agencyId","updatedAt") VALUES ('priv-seller-1','privilege seller','instagram','priv_handle','priv-partner-1',now()) ON CONFLICT DO NOTHING`,
    );
    await admin.$executeRawUnsafe(
      `INSERT INTO "Deal" ("id","dealName","baseMarginPolicy","partnerId","updatedAt") VALUES ('priv-deal-1','privilege deal','FIXED','priv-partner-1',now()) ON CONFLICT DO NOTHING`,
    );
    await admin.$executeRawUnsafe(
      `INSERT INTO "SalesCampaign" ("id","dealId","sellerId","status","startDate","endDate","salesChannel","baseNaverLink","generatedTrackingLink","actualSales","totalMarginRate","sellerMarginRate","updatedAt") VALUES ('priv-camp-1','priv-deal-1','priv-seller-1','SETTLEMENT_IN_PROGRESS',now() - interval '3 days',now() + interval '7 days','naver','https://example.invalid/base','https://example.invalid/track',1000000,30,10,now()) ON CONFLICT DO NOTHING`,
    );
  }, 180_000);

  afterAll(async () => {
    await worker?.$disconnect();
    worker = undefined;
    try {
      if (!createdRole) return;
      // `prisma migrate deploy` granted this role privileges, and PostgreSQL refuses
      // to DROP a role while grants still reference it. DROP OWNED BY revokes them
      // within this database; the role owns no objects, so nothing else is destroyed.
      await admin.$executeRawUnsafe(`DROP OWNED BY wag_agent_worker`);
      await admin.$executeRawUnsafe(`DROP ROLE wag_agent_worker`);
      createdRole = false;
    } catch (error) {
      throw new Error(
        `failed to drop the wag_agent_worker role this test created — it is still on the target database, ` +
          `drop it by hand (DROP OWNED BY wag_agent_worker; DROP ROLE wag_agent_worker): ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      await admin?.$disconnect();
    }
  });

  it("can SELECT the granted read scope and sees rows the app wrote (positive control)", async () => {
    await admin.$executeRawUnsafe(
      `INSERT INTO "AgentJob" ("id","idempotencyKey","payload","status","attempt","createdAt","updatedAt") VALUES ('priv-job-1','priv-key-1','{}'::jsonb,'FAILED_FINAL',0,now(),now()) ON CONFLICT DO NOTHING`,
    );
    const jobs = await worker!.$queryRawUnsafe<Array<{ count: bigint }>>(`SELECT count(*)::bigint AS count FROM "AgentJob" WHERE "id" = 'priv-job-1'`);
    expect(Number(jobs[0].count)).toBe(1);

    for (const table of ["Deal", "Partner", "SalesCampaign", "Seller", "NaverOrderSnapshot", "CampaignGroup", "ActionProposal", "ActionProposalEvent", "AgentJobEvent"]) {
      await expect(worker!.$queryRawUnsafe(`SELECT count(*) FROM "${table}"`), table).resolves.toBeDefined();
    }
  });

  it("can INSERT and UPDATE AgentJob rows and INSERT proposal rows", async () => {
    await expect(
      worker!.$executeRawUnsafe(
        `INSERT INTO "AgentJob" ("id","idempotencyKey","payload","status","attempt","createdAt","updatedAt") VALUES ('priv-job-2','priv-key-2','{}'::jsonb,'FAILED_FINAL',0,now(),now())`,
      ),
    ).resolves.toBe(1);
    await expect(worker!.$executeRawUnsafe(`UPDATE "AgentJob" SET "workerId" = 'priv-worker' WHERE "id" = 'priv-job-2'`)).resolves.toBe(1);
    await expect(
      worker!.$executeRawUnsafe(`INSERT INTO "AgentJobEvent" ("id","jobId","fromStatus","toStatus","actor","eventCode") VALUES ('priv-evt-1','priv-job-2','QUEUED','CLAIMED','priv-worker','CLAIMED')`),
    ).resolves.toBe(1);
    await expect(
      worker!.$executeRawUnsafe(
        `INSERT INTO "ActionProposal" ("id","requestType","kind","status","title","reviewRequired","createdBy","createdAt","updatedAt") VALUES ('priv-prop-1','crm_mutation','WRITE','PENDING_APPROVAL','privilege probe',true,'AGENT_WORKER',now(),now())`,
      ),
    ).resolves.toBe(1);
    await expect(
      worker!.$executeRawUnsafe(`INSERT INTO "ActionProposalEvent" ("id","proposalId","fromStatus","toStatus","actor") VALUES ('priv-pevt-1','priv-prop-1','DRAFT','PENDING_APPROVAL','AGENT_WORKER')`),
    ).resolves.toBe(1);
  });

  it("cannot UPDATE or DELETE proposals, nor approve through the database", async () => {
    await expectDenied(worker!.$executeRawUnsafe(`UPDATE "ActionProposal" SET "status" = 'APPROVED' WHERE "id" = 'priv-prop-1'`), "UPDATE ActionProposal");
    await expectDenied(worker!.$executeRawUnsafe(`DELETE FROM "ActionProposal" WHERE "id" = 'priv-prop-1'`), "DELETE ActionProposal");
    await expectDenied(worker!.$executeRawUnsafe(`DELETE FROM "AgentJob" WHERE "id" = 'priv-job-2'`), "DELETE AgentJob");
  });

  it("cannot UPDATE or DELETE domain tables", async () => {
    await expectDenied(worker!.$executeRawUnsafe(`UPDATE "Deal" SET "dealName" = 'x' WHERE false`), "UPDATE Deal");
    await expectDenied(worker!.$executeRawUnsafe(`DELETE FROM "Deal" WHERE false`), "DELETE Deal");
    await expectDenied(worker!.$executeRawUnsafe(`UPDATE "SalesCampaign" SET "status" = 'ACTIVE' WHERE false`), "UPDATE SalesCampaign");
    await expectDenied(worker!.$executeRawUnsafe(`DELETE FROM "SalesCampaign" WHERE false`), "DELETE SalesCampaign");
    await expectDenied(worker!.$executeRawUnsafe(`INSERT INTO "Deal" ("id","dealName","createdAt","updatedAt") VALUES ('priv-deal','x',now(),now())`), "INSERT Deal");
    await expectDenied(worker!.$executeRawUnsafe(`TRUNCATE "AgentJobEvent"`), "TRUNCATE AgentJobEvent");
  });

  it("cannot read tables outside the granted scope", async () => {
    await expectDenied(worker!.$queryRawUnsafe(`SELECT count(*) FROM "_prisma_migrations"`), "SELECT _prisma_migrations");
    for (const table of ["CampaignChecklistItem", "CampaignNote", "CampaignActivity", "SellersHistory"]) {
      await expectDenied(worker!.$queryRawUnsafe(`SELECT count(*) FROM "${table}"`), `SELECT ${table}`);
    }
  });

  // CampaignDeal is opened column by column (migration 20261027120000): id · campaignId · dealId only.
  // count(*) is NOT a useful probe here — PostgreSQL allows it with any column-level SELECT — so the
  // closed money/quantity columns are probed one by one instead.
  it("reads CampaignDeal only through the granted columns", async () => {
    await expect(worker!.$queryRawUnsafe(`SELECT "id","campaignId","dealId" FROM "CampaignDeal"`)).resolves.toBeDefined();
    for (const column of ["orderCount", "actualSales", "feeRate", "sellerMarginRate", "costPrice", "sellingPrice", "createdAt", "updatedAt"]) {
      await expectDenied(worker!.$queryRawUnsafe(`SELECT "${column}" FROM "CampaignDeal"`), `SELECT CampaignDeal.${column}`);
    }
    await expectDenied(worker!.$queryRawUnsafe(`SELECT * FROM "CampaignDeal"`), "SELECT * CampaignDeal");
  });

  // Phase 3 ⑧(2026-10-09, migration 20261009150000): the two Kakao tables are opened column by
  // column and row by row. A regression here is silent in production — a missing policy returns
  // zero rows, a table-level grant hands out room names — so both edges are probed.
  it("reads the Kakao tables only through the granted columns", async () => {
    await expect(
      worker!.$queryRawUnsafe(`SELECT "roomKey","roomType","entityType","entityId","collectorType","excluded","campaignId","lastSyncedAt" FROM "ChatRoomMapping"`),
    ).resolves.toBeDefined();
    await expect(
      worker!.$queryRawUnsafe(`SELECT "id","sentAt","sender","rawText","isMasked","entityType","entityId","campaignId" FROM "WorkRecord"`),
    ).resolves.toBeDefined();
    await expectDenied(worker!.$queryRawUnsafe(`SELECT "roomName" FROM "ChatRoomMapping"`), "SELECT ChatRoomMapping.roomName");
    await expectDenied(worker!.$queryRawUnsafe(`SELECT "sourceFolderId" FROM "ChatRoomMapping"`), "SELECT ChatRoomMapping.sourceFolderId");
    await expectDenied(worker!.$queryRawUnsafe(`SELECT * FROM "ChatRoomMapping"`), "SELECT * ChatRoomMapping");
    for (const column of ["ingestedBy", "summary", "actionItems", "sourceHash", "attributedBy"]) {
      await expectDenied(worker!.$queryRawUnsafe(`SELECT "${column}" FROM "WorkRecord"`), `SELECT WorkRecord.${column}`);
    }
    await expectDenied(worker!.$queryRawUnsafe(`SELECT * FROM "WorkRecord"`), "SELECT * WorkRecord");
  });

  it("cannot write the Kakao tables", async () => {
    await expectDenied(
      worker!.$executeRawUnsafe(`INSERT INTO "WorkRecord" ("id","source","sourceHash","sentAt","rawText","updatedAt") VALUES ('priv-wr-x','KAKAO','h',now(),'x',now())`),
      "INSERT WorkRecord",
    );
    await expectDenied(worker!.$executeRawUnsafe(`UPDATE "WorkRecord" SET "rawText" = 'x' WHERE false`), "UPDATE WorkRecord");
    await expectDenied(worker!.$executeRawUnsafe(`DELETE FROM "WorkRecord" WHERE false`), "DELETE WorkRecord");
    await expectDenied(worker!.$executeRawUnsafe(`UPDATE "ChatRoomMapping" SET "excluded" = false WHERE false`), "UPDATE ChatRoomMapping");
    await expectDenied(worker!.$executeRawUnsafe(`DELETE FROM "ChatRoomMapping" WHERE false`), "DELETE ChatRoomMapping");
  });

  it("sees only whitelisted rooms and their records (RLS mirrors the runner gate)", async () => {
    await admin.$executeRawUnsafe(
      `INSERT INTO "ChatRoomMapping" ("id","source","roomKey","roomName","collectorType","excluded","updatedAt") VALUES
        ('priv-room-on','KAKAO','priv-1001','probe room','KATOK_AUTO',false,now()),
        ('priv-room-paused','KAKAO','priv-1002','probe room','KATOK_AUTO',true,now()),
        ('priv-room-txt','KAKAO_TXT','priv-1001','probe room','TXT_UPLOAD',false,now())
       ON CONFLICT DO NOTHING`,
    );
    await admin.$executeRawUnsafe(
      `INSERT INTO "WorkRecord" ("id","source","sourceHash","roomKey","sender","sentAt","rawText","isMasked","updatedAt") VALUES
        ('priv-wr-on','KAKAO','priv-h1','priv-1001','probe sender',now() - interval '1 hour','visible probe',true,now()),
        ('priv-wr-paused','KAKAO','priv-h2','priv-1002','probe sender',now() - interval '1 hour','hidden probe',true,now()),
        ('priv-wr-txt','KAKAO_TXT','priv-h3','priv-1001','probe sender',now() - interval '1 hour','hidden txt probe',true,now()),
        ('priv-wr-unmapped','KAKAO','priv-h4','priv-9999','probe sender',now() - interval '1 hour','hidden unmapped probe',true,now())
       ON CONFLICT DO NOTHING`,
    );
    const rooms = await worker!.$queryRawUnsafe<Array<{ roomKey: string }>>(
      `SELECT "roomKey" FROM "ChatRoomMapping" WHERE "roomKey" LIKE 'priv-%' ORDER BY "roomKey"`,
    );
    expect(rooms).toEqual([{ roomKey: "priv-1001" }]);
    const records = await worker!.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT "id" FROM "WorkRecord" WHERE "id" LIKE 'priv-wr-%' ORDER BY "id"`,
    );
    expect(records).toEqual([{ id: "priv-wr-on" }]);
  });

  // get_tax_invoice_status(2026-10-14, migration 20261014120000): two tables opened whole, two log
  // tables opened column by column and row by row (RLS). Both edges are probed for the same reason as
  // the Kakao tables — a missing policy is silent (zero rows), a table-level grant hands out text.
  it("reads the tax-invoice tables only through the granted columns and rows", async () => {
    for (const table of ["CampaignSettlementItem", "CampaignInvoice"]) {
      await expect(worker!.$queryRawUnsafe(`SELECT count(*) FROM "${table}"`), table).resolves.toBeDefined();
    }
    await expect(
      worker!.$queryRawUnsafe(`SELECT "id","entityType","entityId","type","fieldName","newValue","content","createdAt" FROM "ActivityLog"`),
    ).resolves.toBeDefined();
    await expect(worker!.$queryRawUnsafe(`SELECT "id","jobKey","status","details","createdAt" FROM "SystemTaskLog"`)).resolves.toBeDefined();
    for (const column of ["previousValue", "actor"]) {
      await expectDenied(worker!.$queryRawUnsafe(`SELECT "${column}" FROM "ActivityLog"`), `SELECT ActivityLog.${column}`);
    }
    await expectDenied(worker!.$queryRawUnsafe(`SELECT * FROM "ActivityLog"`), "SELECT * ActivityLog");
    await expectDenied(worker!.$queryRawUnsafe(`SELECT "message" FROM "SystemTaskLog"`), "SELECT SystemTaskLog.message");
    await expectDenied(worker!.$queryRawUnsafe(`SELECT * FROM "SystemTaskLog"`), "SELECT * SystemTaskLog");
    await expectDenied(worker!.$queryRawUnsafe(`SELECT count(*) FROM "SystemTaskStatus"`), "SELECT SystemTaskStatus");
    await expectDenied(worker!.$queryRawUnsafe(`SELECT count(*) FROM "TaxFilingLog"`), "SELECT TaxFilingLog");

    await admin.$executeRawUnsafe(
      `INSERT INTO "ActivityLog" ("id","entityType","entityId","type","fieldName","newValue","content","actor","createdAt") VALUES
        ('priv-al-auto','CAMPAIGN','priv-camp-1','TAX_INVOICE_AUTO_CONFIRM','sellerInvoiceIssuedAt','2026-10-01','probe op','SYSTEM',now()),
        ('priv-al-like','CAMPAIGN','priv-camp-1','TAXxINVOICE_AUTO_CONFIRM','sellerInvoiceIssuedAt','2026-10-01','probe like','SYSTEM',now()),
        ('priv-al-change','CAMPAIGN','priv-camp-1','CHANGE','status','x','probe change','owner',now()),
        ('priv-al-deal','DEAL','priv-deal-1','TAX_INVOICE_AUTO_CONFIRM','sellerInvoiceIssuedAt','2026-10-01','probe deal','SYSTEM',now())
       ON CONFLICT DO NOTHING`,
    );
    const logs = await worker!.$queryRawUnsafe<Array<{ id: string }>>(`SELECT "id" FROM "ActivityLog" WHERE "id" LIKE 'priv-al-%' ORDER BY "id"`);
    expect(logs).toEqual([{ id: "priv-al-auto" }]);

    await admin.$executeRawUnsafe(
      `INSERT INTO "SystemTaskLog" ("id","jobKey","status","message","details","createdAt") VALUES
        ('priv-stl-issue','tax-invoice-issue-confirm','SUCCESS','정상 완료','{"dryRun":true,"confirmed":1}'::jsonb,now()),
        ('priv-stl-other','enrich-inbox','SUCCESS','정상 완료','{}'::jsonb,now())
       ON CONFLICT DO NOTHING`,
    );
    const runs = await worker!.$queryRawUnsafe<Array<{ id: string }>>(`SELECT "id" FROM "SystemTaskLog" WHERE "id" LIKE 'priv-stl-%' ORDER BY "id"`);
    expect(runs).toEqual([{ id: "priv-stl-issue" }]);
  });

  // 월정산 「확인함」(2026-10-15, migration 20261015120000): the board's monthly progress reads the
  // acknowledgement fingerprint, so the worker gets four columns and a USING (true) policy. Who acknowledged
  // (acknowledgedBy) and when stay closed — the judgement only needs the fingerprint.
  it("reads the review-ack table only through the fingerprint columns", async () => {
    await expect(
      worker!.$queryRawUnsafe(`SELECT "id","campaignId","direction","fingerprint" FROM "CampaignInvoiceReviewAck"`),
    ).resolves.toBeDefined();
    for (const column of ["acknowledgedBy", "acknowledgedAt"]) {
      await expectDenied(
        worker!.$queryRawUnsafe(`SELECT "${column}" FROM "CampaignInvoiceReviewAck"`),
        `SELECT CampaignInvoiceReviewAck.${column}`,
      );
    }
    await expectDenied(
      worker!.$executeRawUnsafe(`DELETE FROM "CampaignInvoiceReviewAck" WHERE false`),
      "DELETE CampaignInvoiceReviewAck",
    );
  });

  it("cannot write the tax-invoice tables", async () => {
    await expectDenied(worker!.$executeRawUnsafe(`UPDATE "CampaignInvoice" SET "status" = 'RECORDED' WHERE false`), "UPDATE CampaignInvoice");
    await expectDenied(worker!.$executeRawUnsafe(`DELETE FROM "CampaignSettlementItem" WHERE false`), "DELETE CampaignSettlementItem");
    await expectDenied(
      worker!.$executeRawUnsafe(`INSERT INTO "ActivityLog" ("id","entityType","entityId","type") VALUES ('priv-al-x','CAMPAIGN','x','TAX_INVOICE_AUTO_CONFIRM')`),
      "INSERT ActivityLog",
    );
    await expectDenied(worker!.$executeRawUnsafe(`DELETE FROM "SystemTaskLog" WHERE false`), "DELETE SystemTaskLog");
  });

  // get_order_campaign_mappings(2026-10-15, migration 20261016120000): both tables opened column by column
  // with a USING (true) policy. Positive control first — a GRANT without its policy reads zero rows silently.
  it("reads exactly the seeded order campaign and mapping through the granted columns", async () => {
    await admin.$executeRawUnsafe(
      `INSERT INTO "OrderCampaign" ("id","name","sellerName","toEmail","isActive","startDate","updatedAt") VALUES ('priv-oc-1','privilege order campaign','privilege seller','priv-closed-email-value',true,now(),now()) ON CONFLICT DO NOTHING`,
    );
    await admin.$executeRawUnsafe(
      `INSERT INTO "ProductMapping" ("id","campaignId","productName","optionName","brandCode","price") VALUES ('priv-pm-1','priv-oc-1','privilege product','1 unit','PRIV-001',19900) ON CONFLICT DO NOTHING`,
    );
    const campaigns = await worker!.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT "id","name","sellerName","isActive","startDate","endDate" FROM "OrderCampaign" WHERE "id" LIKE 'priv-oc-%'`,
    );
    expect(campaigns.map((row) => row.id)).toEqual(["priv-oc-1"]);
    const mappings = await worker!.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT "id","campaignId","productName","optionName","brandCode","price","campaignDealId" FROM "ProductMapping" WHERE "id" LIKE 'priv-pm-%'`,
    );
    expect(mappings.map((row) => row.id)).toEqual(["priv-pm-1"]);
  });

  it("cannot read the closed order-campaign columns", async () => {
    for (const column of ["toEmail", "ccEmail", "thumbnailUrl", "productId", "cachedTotalRevenue"]) {
      await expectDenied(worker!.$queryRawUnsafe(`SELECT "${column}" FROM "OrderCampaign"`), `SELECT OrderCampaign.${column}`);
    }
    await expectDenied(worker!.$queryRawUnsafe(`SELECT * FROM "OrderCampaign"`), "SELECT * OrderCampaign");
    await expectDenied(worker!.$queryRawUnsafe(`SELECT "createdAt" FROM "ProductMapping"`), "SELECT ProductMapping.createdAt");
    await expectDenied(worker!.$queryRawUnsafe(`SELECT * FROM "ProductMapping"`), "SELECT * ProductMapping");
  });

  it("cannot write the order-campaign tables", async () => {
    await expectDenied(
      worker!.$executeRawUnsafe(`INSERT INTO "OrderCampaign" ("id","name","sellerName","updatedAt") VALUES ('priv-oc-x','x','x',now())`),
      "INSERT OrderCampaign",
    );
    await expectDenied(worker!.$executeRawUnsafe(`UPDATE "OrderCampaign" SET "name" = 'x' WHERE false`), "UPDATE OrderCampaign");
    await expectDenied(worker!.$executeRawUnsafe(`DELETE FROM "OrderCampaign" WHERE false`), "DELETE OrderCampaign");
    await expectDenied(
      worker!.$executeRawUnsafe(
        `INSERT INTO "ProductMapping" ("id","campaignId","productName","optionName","brandCode","price") VALUES ('priv-pm-x','priv-oc-1','x','x','x',1)`,
      ),
      "INSERT ProductMapping",
    );
    await expectDenied(worker!.$executeRawUnsafe(`UPDATE "ProductMapping" SET "price" = 1 WHERE false`), "UPDATE ProductMapping");
    await expectDenied(worker!.$executeRawUnsafe(`DELETE FROM "ProductMapping" WHERE false`), "DELETE ProductMapping");
  });

  it("cannot run schema DDL", async () => {
    await expectDenied(worker!.$executeRawUnsafe(`CREATE TABLE "wag_priv_probe" ("id" integer)`), "CREATE TABLE");
    await expectDenied(worker!.$executeRawUnsafe(`ALTER TABLE "Deal" ADD COLUMN "privProbe" text`), "ALTER TABLE Deal");
    await expectDenied(worker!.$executeRawUnsafe(`DROP TABLE "AgentJobEvent"`), "DROP TABLE AgentJobEvent");
    await expectDenied(worker!.$executeRawUnsafe(`CREATE ROLE wag_priv_probe`), "CREATE ROLE");
  });

  it("runs the read operations and a proposal as the worker role", async () => {
    const { executeAgentJob } = await import("@/lib/agent-worker/executor");

    const search = await executeAgentJob(jobFor("search_deals", { query: "privilege" }), python);
    expect(search).toMatchObject({ kind: "terminal", toStatus: "SUCCEEDED", result: { evidenceRefs: ["priv-deal-1"] } });

    const pipeline = await executeAgentJob(jobFor("get_pipeline_status", {}), python);
    expect(pipeline).toMatchObject({ kind: "terminal", toStatus: "SUCCEEDED" });

    const window = await executeAgentJob(
      jobFor("get_order_snapshot", { startAt: new Date(Date.now() - 2 * 86_400_000).toISOString(), endAt: new Date().toISOString() }),
      python,
    );
    expect(window).toMatchObject({ kind: "terminal", toStatus: "SUCCEEDED" });

    const byCampaign = await executeAgentJob(jobFor("get_order_snapshot", { campaignId: "priv-camp-1" }), python);
    expect(byCampaign).toMatchObject({ kind: "terminal", toStatus: "SUCCEEDED", result: { evidenceRefs: ["priv-camp-1"] } });

    const financials = await executeAgentJob(jobFor("get_campaign_financials", { campaignId: "priv-camp-1" }), python);
    expect(financials).toMatchObject({ kind: "terminal", toStatus: "SUCCEEDED", result: { evidenceRefs: ["priv-camp-1"], modelUsed: "none" } });
    if (financials.kind !== "terminal") throw new Error("expected terminal");
    expect(financials.result.resultSummary).toMatch(/settlementSales/);

    // 연도는 픽스처의 endDate(now() + 7 days) 기준이어야 한다 — 12월 말에 실행하면
    // `new Date().getFullYear()` 는 캠페인의 endDate 가 걸쳐 있는 다음 해를 놓친다.
    const settlement = await executeAgentJob(
      jobFor("get_settlement_report", { year: String(new Date(Date.now() + 7 * 86_400_000).getFullYear()) }),
      python,
    );
    if (settlement.kind !== "terminal") throw new Error("expected terminal");
    expect(settlement.result.resultSummary).toMatch(/^get_settlement_report period=/);
    expect(settlement.result.evidenceRefs).toContain("priv-camp-1");

    const proposal = await executeAgentJob(
      jobFor("create_action_proposal", { action: "change_deal_status", dealId: "priv-deal-1", newStatus: "CONFIRMED" }),
      python,
    );
    expect(proposal).toMatchObject({ kind: "terminal", toStatus: "NEEDS_APPROVAL" });
    if (proposal.kind !== "terminal") throw new Error("expected terminal");
    const proposalId = proposal.result.actionProposalId;
    expect(proposalId).toBeTruthy();

    const rows = await admin.$queryRawUnsafe<Array<{ status: string; kind: string; createdBy: string; reviewRequired: boolean }>>(
      `SELECT "status","kind","createdBy","reviewRequired" FROM "ActionProposal" WHERE "id" = '${proposalId}'`,
    );
    expect(rows).toEqual([{ status: "PENDING_APPROVAL", kind: "WRITE", createdBy: "AGENT_WORKER", reviewRequired: true }]);
    const events = await admin.$queryRawUnsafe<Array<{ fromStatus: string | null; toStatus: string; actor: string }>>(
      `SELECT "fromStatus","toStatus","actor" FROM "ActionProposalEvent" WHERE "proposalId" = '${proposalId}'`,
    );
    expect(events).toEqual([{ fromStatus: "DRAFT", toStatus: "PENDING_APPROVAL", actor: "AGENT_WORKER" }]);

    // Phase 3 ②⑧: the three new reads run end to end as the worker role (the Kakao rows come from
    // the RLS test above; an empty store still has to answer, with an unknown sync time).
    const store = await executeAgentJob(jobFor("get_store_status", {}), python);
    if (store.kind !== "terminal") throw new Error("expected terminal");
    expect(store.result.resultSummary).toMatch(/^get_store_status ordersWindow=.* claimsWindow=.* realtime=false /);

    const rooms = await executeAgentJob(jobFor("list_work_record_rooms", {}), python);
    if (rooms.kind !== "terminal") throw new Error("expected terminal");
    expect(rooms.result.evidenceRefs).toContain("priv-1001");
    expect(rooms.result.evidenceRefs).not.toContain("priv-1002");

    const records = await executeAgentJob(
      jobFor("get_work_records", { roomKey: "priv-1001", since: new Date(Date.now() - 86_400_000).toISOString() }),
      python,
    );
    if (records.kind !== "terminal") throw new Error("expected terminal");
    expect(records.toStatus).toBe("SUCCEEDED");
    expect(records.result.resultSummary).toContain("visible probe");
    expect(records.result.resultSummary).not.toContain("hidden");

    const paused = await executeAgentJob(
      jobFor("get_work_records", { roomKey: "priv-1002", since: new Date(Date.now() - 86_400_000).toISOString() }),
      python,
    );
    expect(paused).toMatchObject({ kind: "terminal", toStatus: "FAILED_FINAL", errorClass: "ROOM_NOT_WHITELISTED" });

    // get_tax_invoice_status: the shared board query, the auto-confirm logs and the cron log all read
    // as the worker role (rows come from the RLS test above).
    const taxInvoice = await executeAgentJob(jobFor("get_tax_invoice_status", {}), python);
    expect(taxInvoice).toMatchObject({ kind: "terminal", toStatus: "SUCCEEDED" });
    if (taxInvoice.kind !== "terminal") throw new Error("expected terminal");
    expect(taxInvoice.result.resultSummary).toMatch(/^get_tax_invoice_status month=\d{4}-\d{2} lastRun=\S+ runStatus=OK stale=false /);
    expect(taxInvoice.result.resultSummary).toContain("autoConfirmed=1 ");
    expect(taxInvoice.result.evidenceRefs).toContain("priv-camp-1");

    // get_order_campaign_mappings: the explicit selects stay inside the column grants (a default select
    // would touch toEmail and fail as DB_PERMISSION_DENIED). The linked sales campaign is seeded last so
    // the reads above keep their fixtures.
    await admin.$executeRawUnsafe(
      `INSERT INTO "SalesCampaign" ("id","dealId","sellerId","status","startDate","endDate","salesChannel","baseNaverLink","generatedTrackingLink","actualSales","totalMarginRate","sellerMarginRate","orderCampaignId","updatedAt") VALUES ('priv-camp-oc','priv-deal-1','priv-seller-1','PROPOSAL',now(),now() + interval '7 days','naver','https://example.invalid/base','https://example.invalid/track',0,30,10,'priv-oc-1',now()) ON CONFLICT DO NOTHING`,
    );
    const byId = await executeAgentJob(jobFor("get_order_campaign_mappings", { orderCampaignId: "priv-oc-1" }), python);
    expect(byId).toMatchObject({ kind: "terminal", toStatus: "SUCCEEDED", result: { evidenceRefs: ["priv-oc-1"] } });
    if (byId.kind !== "terminal") throw new Error("expected terminal");
    // First line is the bot-router line (buildFirstLine), the counts header follows on the second line.
    expect(byId.result.resultSummary).toMatch(
      /^get_order_campaign_mappings campaigns=1 first=priv-oc-1 name=privilege order campaign\nget_order_campaign_mappings campaigns=1 mappings=1 truncated=false /,
    );
    expect(byId.result.resultSummary).toContain("salesCampaignIds=priv-camp-oc mappings=1");
    expect(byId.result.resultSummary).toContain("privilege product | 1 unit | code=PRIV-001 | price=19900 | linkedToDeal=no");
    expect(byId.result.resultSummary).not.toContain("priv-closed-email-value");

    const byName = await executeAgentJob(jobFor("get_order_campaign_mappings", { query: "PRIVILEGE ORDER" }), python);
    expect(byName).toMatchObject({ kind: "terminal", toStatus: "SUCCEEDED", result: { evidenceRefs: ["priv-oc-1"] } });
  }, 60_000);

  // update_settlement_amount draft-time precheck (settlement-amount-draft-precheck.ts): reads the campaign amount
  // columns and counts CampaignDeal through the granted columns only (id · campaignId). A permission error here
  // would kill every settlement-amount proposal at draft time while the mocked tests stay green.
  it("runs the settlement-amount draft precheck as the worker role", async () => {
    const { executeAgentJob } = await import("@/lib/agent-worker/executor");
    const amountJob = (suffix: string, input: Record<string, unknown>) => ({
      ...jobFor("create_action_proposal", { action: "update_settlement_amount", campaignId: "priv-camp-1", ...input } as AgentJobPayload["input"]),
      id: `priv-exec-amount-${suffix}`,
      idempotencyKey: `priv-exec-amount-${suffix}`,
    });

    // No line items yet and the stored total matches what the drafter saw -> one proposal.
    const matching = await executeAgentJob(
      amountJob("match", { field: "actualSales", expectedCurrentKrw: 1_000_000, newAmountKrw: 1_200_000 }),
      python,
    );
    expect(matching).toMatchObject({ kind: "terminal", toStatus: "NEEDS_APPROVAL" });

    // Stored value differs from what the drafter saw -> refused before INSERT.
    const stale = await executeAgentJob(
      amountJob("stale", { field: "settlementSupplyCost", expectedCurrentKrw: 0, newAmountKrw: 500_000 }),
      python,
    );
    expect(stale).toMatchObject({ kind: "terminal", toStatus: "FAILED_FINAL", errorClass: "TARGET_NOT_FOUND" });
    if (stale.kind !== "terminal") throw new Error("expected terminal");
    expect(stale.result.resultSummary).toContain("현재 값이 기안 때와 다릅니다");

    // With a line item the gross total is owned by the items -> refused even though the value matches.
    await admin.$executeRawUnsafe(
      `INSERT INTO "CampaignDeal" ("id","campaignId","dealId","updatedAt") VALUES ('priv-cd-1','priv-camp-1','priv-deal-1',now()) ON CONFLICT DO NOTHING`,
    );
    const withItems = await executeAgentJob(
      amountJob("items", { field: "actualSales", expectedCurrentKrw: 1_000_000, newAmountKrw: 1_200_000 }),
      python,
    );
    expect(withItems).toMatchObject({ kind: "terminal", toStatus: "FAILED_FINAL", errorClass: "TARGET_NOT_FOUND" });
    if (withItems.kind !== "terminal") throw new Error("expected terminal");
    expect(withItems.result.resultSummary).toContain("품목이 1개");

    const proposals = await admin.$queryRawUnsafe<Array<{ count: bigint }>>(
      `SELECT count(*)::bigint AS count FROM "ActionProposal" WHERE "requestType" = 'settlement_amount_update'`,
    );
    expect(Number(proposals[0].count)).toBe(1);
  }, 60_000);
});
