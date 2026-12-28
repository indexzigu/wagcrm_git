/**
 * 정산서 메일 대금 기안(`apply_statement_payment`) — 기안 생성(`proposeStatementPayments`)부터 승인 반영까지
 * **실 SQLite**(격리 임시 파일)로 고정한다. 메일 스캔만 가짜다. 이름·금액은 지어낸 값이다(공개 레포).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pushSqliteTestSchema } from "@/test/sqlite-test-db";
import type { StatementForPlan } from "@/lib/statement-payment-plan";

const REPO_ROOT = process.cwd();
let tmpDir: string;
let realPrisma: any;

vi.mock("@/lib/prisma", () => ({ getPrisma: () => realPrisma }));
vi.mock("@/lib/prisma-client", () => ({ isSqliteDatabaseUrl: () => true }));
vi.mock("@/lib/agent/write-action-effects", () => ({ applyWriteActionEffects: vi.fn() }));

const { approveProposal } = await import("../approve-proposal");
const { rejectProposal } = await import("../reject-proposal");
const { detectAlreadyApplied } = await import("../already-applied");
const { executeWriteAction } = await import("../write-executor");
const { getRequestTypeForAction, isAutoApprovable } = await import("../approval-policy");
const { proposeStatementPayments } = await import("@/services/statementPaymentProposalService");

const APPROVER = "owner-approver";
const NOW = new Date("2026-10-10T01:00:00.000Z");

async function campaign(id: string, over: Record<string, unknown> = {}) {
  await realPrisma.deal.create({
    data: { id: `deal-${id}`, dealName: `가상 상품 ${id}`, baseMarginPolicy: "{}", partnerId: "ptn", sellingPrice: 10_000 },
  });
  return realPrisma.salesCampaign.create({
    data: {
      id, dealId: `deal-${id}`, sellerId: "slr",
      startDate: new Date("2026-09-05T00:00:00.000Z"), endDate: new Date("2026-09-12T00:00:00.000Z"),
      salesChannel: "OWN_MALL_NAVER", baseNaverLink: "https://example.invalid/item", generatedTrackingLink: "https://example.invalid/t",
      status: "SETTLEMENT_WAIT", actualSales: 1_000_000, settlementSales: 450_000, sellerExpense: 100_000,
      // 저장된 금액이 지금 요율(40/10)과 다르다 — 다시 계산하는 저장이면 450,000·100,000 이 바뀐다.
      totalMarginRate: 40, sellerMarginRate: 10, operatingProfit: 123_456,
      ...over,
    },
  });
}

function statement(amount: number, due: string | null = "2026-10-20"): StatementForPlan {
  return {
    promotionLabel: "9월 가나다님 공구", subject: "[가상 브랜드] 26년 9월 가나다님 마감정산서", counterpartyLabel: "가상 브랜드",
    receivedAt: "2026-10-02T00:00:00.000Z", outgoingPayment: { yearMonth: "2026-09", amount, dueDate: due },
  };
}

const run = (statements: StatementForPlan[], over: { dryRun?: boolean; truncated?: number } = {}) => {
  const scan = vi.fn(async () => ({ truncated: over.truncated ?? 0, statements }));
  return proposeStatementPayments(realPrisma, { now: NOW, dryRun: over.dryRun ?? false, scan }).then((report) => ({ report, scan }));
};
const pending = () => realPrisma.actionProposal.findFirstOrThrow({ where: { status: "PENDING_APPROVAL" } });
const read = (id: string) => realPrisma.salesCampaign.findUniqueOrThrow({ where: { id }, include: { group: true } });

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), "statement-payment-realdb-"));
  const dbPath = join(tmpDir, "test.db");
  pushSqliteTestSchema(dbPath, REPO_ROOT);
  const { PrismaClient } = await import(/* @vite-ignore */ join(REPO_ROOT, "prisma", "generated", "prisma-sqlite", "index.js"));
  realPrisma = new PrismaClient({ datasources: { db: { url: `file:${dbPath}` } } });
}, 120_000);

afterAll(async () => {
  await realPrisma?.$disconnect();
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await realPrisma.actionProposal.deleteMany();
  await realPrisma.salesCampaign.deleteMany();
  await realPrisma.campaignGroup.deleteMany();
  await realPrisma.deal.deleteMany();
  await realPrisma.seller.deleteMany();
  await realPrisma.partner.deleteMany();
  await realPrisma.partner.create({ data: { id: "ptn", name: "가상 브랜드", type: "BRAND" } });
  await realPrisma.seller.create({ data: { id: "slr", name: "가나다", snsType: "INSTAGRAM", snsHandle: "fake_abc" } });
});

async function groupOf(ids: string[], over: Record<string, unknown> = {}) {
  await realPrisma.campaignGroup.create({ data: { id: "grp", sellerId: "slr", ...over } });
  await realPrisma.salesCampaign.updateMany({ where: { id: { in: ids } }, data: { groupId: "grp" } });
}

describe("기안 만들기", () => {
  it("언제나 사람 승인이고, 시스템 실행자는 반영할 수 없다", async () => {
    expect(isAutoApprovable(getRequestTypeForAction("apply_statement_payment"), "WRITE")).toBe(false);
    await campaign("c1");
    await run([statement(550_000)]);
    const { args } = JSON.parse((await pending()).payload);
    await expect(executeWriteAction("apply_statement_payment", args, "SYSTEM_AUTO", realPrisma)).rejects.toThrow("사람이 결재함에서");
  });

  it("기안만 올리고 캠페인은 그대로 둔다. 다시 돌려도, 반려한 뒤에도 같은 기안을 또 올리지 않는다", async () => {
    await campaign("c1");
    expect((await run([statement(550_000)])).report).toMatchObject({ openUnits: 1, created: 1 });
    expect((await read("c1")).settlementGoodsCost).toBeNull();
    expect((await run([statement(550_000)])).report).toMatchObject({ created: 0, skippedExisting: 1 });
    await rejectProposal((await pending()).id, APPROVER, "아님");
    expect((await run([statement(550_000)])).report).toMatchObject({ created: 0, skippedExisting: 1 });
  });

  it("결재 대기 중에 고쳐진 정산서가 오면 옛 기안을 닫고 새 날짜로 바꾼다", async () => {
    await campaign("c1");
    await run([statement(550_000)]);
    const old = await pending();
    expect((await run([statement(550_000, "2026-10-30")])).report).toMatchObject({ created: 1, closedStale: 1 });
    expect((await realPrisma.actionProposal.findUniqueOrThrow({ where: { id: old.id } })).status).toBe("REJECTED");
    expect(JSON.parse((await pending()).payload).args.payoutDate).toBe("2026-10-30");
    // 처음 날짜로 되돌아오면 스스로 닫았던 내용이라 다시 올린다.
    expect((await run([statement(550_000)])).report).toMatchObject({ created: 1, closedStale: 1 });
    expect(JSON.parse((await pending()).payload).args.payoutDate).toBe("2026-10-20");
  });

  it("고쳐진 정산서가 매출과 맞지 않거나 금액을 직접 넣었으면 대기 중인 기안을 닫는다", async () => {
    await campaign("c1");
    await run([statement(550_000)]);
    expect((await run([statement(500_000)])).report).toMatchObject({ created: 0, closedStale: 1, unmatched: 1 });
    await run([statement(550_000)]);
    await realPrisma.salesCampaign.update({ where: { id: "c1" }, data: { settlementGoodsCost: 500_000 } });
    expect((await run([])).report).toMatchObject({ openUnits: 0, closedStale: 1 });
    expect(await realPrisma.actionProposal.count({ where: { status: "PENDING_APPROVAL" } })).toBe(0);
  });

  it("예행이면 올리지 않고, 메일을 다 못 봤으면 판정하지 않고, 빈 금액이 없으면 메일함을 열지 않는다", async () => {
    await campaign("c1");
    expect((await run([statement(550_000)], { dryRun: true })).report.created).toBe(0);
    expect((await run([statement(550_000)], { truncated: 1 })).report).toMatchObject({ created: 0, blocked: "STATEMENT_SCAN_TRUNCATED" });
    await realPrisma.salesCampaign.update({ where: { id: "c1" }, data: { settlementGoodsCost: 550_000 } });
    expect((await run([statement(550_000)])).scan).not.toHaveBeenCalled();
  });

  it("별칭이 「활동명 본명」이면 활동명만 적힌 두 달 치 정산서도 합계로 맞춘다", async () => {
    await realPrisma.seller.update({ where: { id: "slr" }, data: { name: "가나다 홍길동 | 영양제", alias: "가나다 홍길동" } });
    await campaign("c1");
    const first = statement(200_000);
    const second = statement(350_000, "2026-11-30");
    second.outgoingPayment = { ...second.outgoingPayment!, yearMonth: "2026-10" };
    expect((await run([first, second])).report).toMatchObject({ created: 1, unmatched: 0 });
    expect(JSON.parse((await pending()).payload).args).toMatchObject({ totalKrw: 550_000, payoutDate: "2026-11-30", sellerMatched: true });
  });

  it("브랜드 몰(우리가 받을 돈)은 대상이 아니다", async () => {
    await campaign("c1", { salesChannel: "BRAND_MALL" });
    expect((await run([statement(550_000)])).report.openUnits).toBe(0);
  });
});

describe("승인 반영", () => {
  it("물품대금과 지급 예정일만 넣고 매출·손익·지급 완료 표시는 그대로다", async () => {
    await campaign("c1");
    const before = await read("c1");
    await run([statement(550_000)]);
    const proposal = await pending();
    expect(await approveProposal(proposal.id, APPROVER)).toMatchObject({ ok: true });
    const after = await read("c1");
    expect(Number(after.settlementGoodsCost)).toBe(550_000);
    expect(after.expectedSupplierPayoutDate.toISOString().slice(0, 10)).toBe("2026-10-20");
    expect(after.isSupplierPayoutCompleted).toBe(false);
    expect(after.status).toBe(before.status);
    for (const field of ["actualSales", "settlementSales", "sellerExpense", "operatingProfit"]) expect(Number(after[field])).toBe(Number(before[field]));
    expect(await detectAlreadyApplied(JSON.parse(proposal.payload), realPrisma)).toBe(true);
  });

  it("그룹은 캠페인마다 금액을, 묶음 행에 지급 예정일을 한 번 넣는다", async () => {
    await campaign("c1");
    await campaign("c2", { actualSales: 200_000, settlementSales: 100_000 });
    await groupOf(["c1", "c2"]);
    await run([statement(650_000)]);
    expect(await approveProposal((await pending()).id, APPROVER)).toMatchObject({ ok: true });
    const [a, b] = [await read("c1"), await read("c2")];
    expect([Number(a.settlementGoodsCost), Number(b.settlementGoodsCost)]).toEqual([550_000, 100_000]);
    expect(a.group.expectedSupplierPayoutDate.toISOString().slice(0, 10)).toBe("2026-10-20");
  });

  it.each([
    ["물품대금을 직접 넣음", { settlementGoodsCost: 1 }, "이미 입력"],
    ["지급 완료", { isSupplierPayoutCompleted: true }, "지급이 완료"],
    ["지급 예정일 변경", { expectedSupplierPayoutDate: new Date("2026-10-25T00:00:00Z") }, "예정일이 바뀌었"],
    ["매출 변경", { actualSales: 1_200_000 }, "매출이 바뀌어"],
  ])("기안 뒤 %s → 반영하지 않는다", async (_, change, message) => {
    await campaign("c1");
    await run([statement(550_000)]);
    await realPrisma.salesCampaign.update({ where: { id: "c1" }, data: change });
    const result = await approveProposal((await pending()).id, APPROVER);
    expect(result).toMatchObject({ ok: false });
    expect((result as { error: string }).error).toContain(message);
    const after = await read("c1");
    expect(after.settlementGoodsCost === null ? null : Number(after.settlementGoodsCost)).toBe((change as any).settlementGoodsCost ?? null);
  });

  it("그룹 구성이 바뀌면 전부 반영하지 않는다", async () => {
    await campaign("c1");
    await campaign("c2", { actualSales: 200_000, settlementSales: 100_000 });
    await campaign("c3", { actualSales: 1, settlementSales: 0, status: "DROPPED" });
    await groupOf(["c1", "c2"]);
    await run([statement(650_000)]);
    await realPrisma.salesCampaign.update({ where: { id: "c3" }, data: { groupId: "grp" } });
    expect(await approveProposal((await pending()).id, APPROVER)).toMatchObject({ ok: false });
    expect((await read("c1")).settlementGoodsCost).toBeNull();
  });
});
