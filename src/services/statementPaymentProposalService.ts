/**
 * 브랜드 정산서 메일 → 「공급사 대금 입력」 기안. 매일 계산서 확인 크론이 부른다.
 * 캠페인에는 아무것도 쓰지 않는다 — 기안만 올리고, 반영은 사람이 결재함에서 승인할 때 한다.
 * ⛔ 반환값에 이름·금액을 싣지 않는다(크론 응답은 기록으로 남는다).
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { getRequestTypeForAction } from "@/lib/agent/approval-policy";
import { resolveSupplierInvoiceDirection } from "@/lib/campaign-invoices";
import { toKstYmd } from "@/lib/date-utils";
import {
  isOpenPaymentUnit,
  planStatementPayments,
  statementPaymentFingerprint,
  type PaymentUnit,
  type StatementForPlan,
  type StatementPaymentProposal,
} from "@/lib/statement-payment-plan";
import { STATEMENT_MAIL_CREATED_BY, STATEMENT_PAYMENT_ACTION, type ApplyStatementPaymentArgs } from "@/lib/statement-payment-ref";
import { parseStoredJsonObject } from "@/lib/stored-json";
import { ActionProposalRepository } from "@/repositories/actionProposalRepository";
import { sellerLabelsOf } from "@/services/campaignInvoiceService";

const DAY_MS = 24 * 60 * 60 * 1000;
/** 판매 종료 뒤 이만큼까지 본다 — 이월분 정산서는 종료 다음다음 달 초까지 온다. */
const LOOKBACK_DAYS = 120;
const MAX_PROPOSALS_PER_RUN = 10;

type StatementScan = { truncated: number; statements: StatementForPlan[] };

export type StatementPaymentReport = {
  /** 금액이 비어 있어 정산서를 찾아본 캠페인(묶음) 수 */
  openUnits: number;
  created: number;
  /** 이미 올렸던 기안과 같거나, 아직 결재 대기 중인 기안이 있다 */
  skippedExisting: number;
  /** 정산서를 못 찾았거나 금액이 맞지 않는다 */
  unmatched: number;
  /** 한 정산서가 두 캠페인에 맞는다 */
  ambiguous: number;
  droppedByCap: number;
  /** 메일을 다 못 봤다 — 제안하지 않았다 */
  blocked: "STATEMENT_SCAN_TRUNCATED" | null;
};

type Db = Pick<PrismaClient, "salesCampaign" | "actionProposal">;

const toNumber = (value: { toString(): string } | null): number | null => (value === null ? null : Number(value.toString()));

export async function loadPaymentUnits(db: Db, now: Date): Promise<PaymentUnit[]> {
  const rows = await db.salesCampaign.findMany({
    where: { status: { notIn: ["DROPPED", "PROPOSAL"] }, endDate: { gte: new Date(now.getTime() - LOOKBACK_DAYS * DAY_MS) } },
    select: {
      id: true,
      groupId: true,
      campaignName: true,
      salesChannel: true,
      startDate: true,
      endDate: true,
      actualSales: true,
      settlementSales: true,
      settlementGoodsCost: true,
      expectedSupplierPayoutDate: true,
      isSupplierPayoutCompleted: true,
      group: { select: { expectedSupplierPayoutDate: true, isSupplierPayoutCompleted: true, _count: { select: { members: true } } } },
      deal: { select: { dealName: true, partner: { select: { name: true } } } },
      seller: { select: { name: true, alias: true } },
    },
    orderBy: { id: "asc" },
  });
  const grouped = new Map<string, typeof rows>();
  for (const row of rows) grouped.set(row.groupId ?? row.id, [...(grouped.get(row.groupId ?? row.id) ?? []), row]);

  const today = toKstYmd(now);
  const units: PaymentUnit[] = [];
  for (const [unitKey, members] of grouped) {
    const first = members[0];
    const partnerName = first.deal?.partner?.name;
    // 우리가 대금을 보내는 채널(물품대금 계산서를 받는 쪽)만. 묶음 일부만 읽혔거나 거래처·채널이 섞이면 묶음 합계를 말할 수 없다.
    if (!partnerName || members.some((m) => resolveSupplierInvoiceDirection(m.salesChannel) !== "RECEIVE")) continue;
    if (members.some((m) => m.deal?.partner?.name !== partnerName)) continue;
    if (first.group && first.group._count.members !== members.length) continue;
    // 묶음의 지급 정보는 묶음 행이 정본이다(CG-1).
    const payout = first.group ?? first;
    const periodEnd = new Date(Math.max(...members.map((m) => m.endDate.getTime())));
    units.push({
      unitKey,
      groupId: first.groupId,
      partnerName,
      sellerLabels: sellerLabelsOf(first.seller),
      periodStart: new Date(Math.min(...members.map((m) => m.startDate.getTime()))),
      periodEnd,
      payoutDate: payout.expectedSupplierPayoutDate ? toKstYmd(payout.expectedSupplierPayoutDate) : null,
      payoutCompleted: payout.isSupplierPayoutCompleted,
      ended: toKstYmd(periodEnd) < today,
      members: members.map((m) => ({
        campaignId: m.id,
        name: m.deal?.dealName ?? m.campaignName ?? "이름 없음",
        actualSales: toNumber(m.actualSales),
        settlementSales: toNumber(m.settlementSales),
        goodsCost: toNumber(m.settlementGoodsCost),
      })),
    });
  }
  return units;
}

function buildProposalInput(proposal: StatementPaymentProposal, fingerprint: string): Prisma.ActionProposalUncheckedCreateInput {
  const { unit } = proposal;
  const args: ApplyStatementPaymentArgs = {
    groupId: unit.groupId,
    totalKrw: proposal.totalKrw,
    members: proposal.members,
    payoutDate: proposal.payoutDate,
    expectedPayoutDate: unit.payoutDate,
    lines: proposal.lines,
    sellerMatched: proposal.sellerMatched,
  };
  const others = unit.members.length > 1 ? ` 외 ${unit.members.length - 1}건` : "";
  const anchor = unit.members[0].campaignId;
  return {
    requestType: getRequestTypeForAction(STATEMENT_PAYMENT_ACTION),
    kind: "WRITE",
    status: "PENDING_APPROVAL",
    title: `${unit.partnerName} 대금 ${proposal.totalKrw.toLocaleString("ko-KR")}원 · ${unit.sellerLabels[0] ?? "셀러 미정"} ${unit.members[0].name}${others}`,
    payload: { action: STATEMENT_PAYMENT_ACTION, args } as Prisma.InputJsonObject,
    campaignId: anchor,
    targetEntityType: "CAMPAIGN",
    targetEntityId: anchor,
    createdBy: STATEMENT_MAIL_CREATED_BY,
    sourceRef: { statementPayment: { unitKey: unit.unitKey, fingerprint } } as Prisma.InputJsonObject,
  };
}

const OPEN_STATUSES = new Set(["DRAFT", "PENDING_APPROVAL", "APPROVED"]);

export async function proposeStatementPayments(
  db: Db,
  options: { now?: Date; dryRun: boolean; scan: (options: { sinceDays: number }) => Promise<StatementScan> },
): Promise<StatementPaymentReport> {
  const now = options.now ?? new Date();
  const report: StatementPaymentReport = {
    openUnits: 0, created: 0, skippedExisting: 0, unmatched: 0, ambiguous: 0, droppedByCap: 0, blocked: null,
  };
  const units = await loadPaymentUnits(db, now);
  const open = units.filter(isOpenPaymentUnit);
  report.openUnits = open.length;
  // 비어 있는 금액이 없으면 메일함을 열지 않는다.
  if (open.length === 0) return report;

  const since = Math.min(...open.map((u) => u.periodStart.getTime()));
  const scan = await options.scan({ sinceDays: Math.ceil((now.getTime() - since) / DAY_MS) + 1 });
  if (scan.truncated > 0) return { ...report, blocked: "STATEMENT_SCAN_TRUNCATED" };

  const plan = planStatementPayments({ units, statements: scan.statements });
  report.unmatched = plan.unmatched;
  report.ambiguous = plan.ambiguous;
  if (plan.proposals.length === 0) return report;

  const existing = await db.actionProposal.findMany({
    where: { createdBy: STATEMENT_MAIL_CREATED_BY },
    select: { status: true, sourceRef: true },
  });
  const openUnitKeys = new Set<string>();
  const seen = new Set<string>();
  for (const row of existing) {
    const ref = parseStoredJsonObject(row.sourceRef).statementPayment as { unitKey?: string; fingerprint?: string } | undefined;
    if (ref?.fingerprint) seen.add(ref.fingerprint);
    if (ref?.unitKey && OPEN_STATUSES.has(row.status)) openUnitKeys.add(ref.unitKey);
  }
  const fresh = plan.proposals
    .map((proposal) => ({ proposal, fingerprint: statementPaymentFingerprint(proposal) }))
    .filter(({ proposal, fingerprint }) => !seen.has(fingerprint) && !openUnitKeys.has(proposal.unit.unitKey));
  report.skippedExisting = plan.proposals.length - fresh.length;
  const selected = fresh.slice(0, MAX_PROPOSALS_PER_RUN);
  report.droppedByCap = fresh.length - selected.length;
  if (options.dryRun) return report;
  for (const { proposal, fingerprint } of selected) {
    await ActionProposalRepository.create(buildProposalInput(proposal, fingerprint));
    report.created += 1;
  }
  return report;
}
