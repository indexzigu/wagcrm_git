/**
 * 브랜드 정산서 메일 → 「공급사 대금 입력」 기안. 매일 계산서 확인 크론이 부른다.
 * 캠페인에는 아무것도 쓰지 않는다 — 기안만 올리고, 반영은 사람이 결재함에서 승인할 때 한다.
 * ⛔ 반환값에 이름·금액을 싣지 않는다(크론 응답은 기록으로 남는다).
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { reconSellerLabelsOf } from "@/lib/agent-internal/settlement-reconciliation";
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
import { rejectProposal } from "@/lib/agent/reject-proposal";
import { parseStoredJsonObject } from "@/lib/stored-json";
import { ActionProposalRepository } from "@/repositories/actionProposalRepository";
import { sellerLabelsOf } from "@/services/campaignInvoiceService";

const DAY_MS = 24 * 60 * 60 * 1000;
/** 판매 종료 뒤 이만큼까지 본다 — 이월분 정산서는 종료 다음다음 달 초까지 온다. */
const LOOKBACK_DAYS = 120;
/** 메일 조회 창 상한과 시간 상한 — 못 찾은 캠페인 하나가 매일 오래된 메일까지 훑거나, 멈춘 메일 서버가 크론을 붙잡지 않게. */
const MAX_SCAN_DAYS = 150;
const SCAN_BUDGET_MS = 90_000;
const MAX_PROPOSALS_PER_RUN = 10;

type StatementScan = { truncated: number; statements: StatementForPlan[] };

export type StatementPaymentReport = {
  /** 금액이 비어 있어 정산서를 찾아본 캠페인(묶음) 수 */
  openUnits: number;
  created: number;
  /** 정산서·캠페인이 바뀌어 스스로 닫은 결재 대기 기안 수 */
  closedStale: number;
  /** 이미 올렸던 기안과 같거나, 지금 반영 중인 기안이 있다 */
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
      // 별칭이 「활동명 본명」이면 정산서에는 활동명만 적혀 온다.
      sellerLooseLabels: reconSellerLabelsOf(first.seller),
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

async function withinBudget<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("정산서 메일 조회 시간 초과")), SCAN_BUDGET_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

type ExistingProposal = { id: string; status: string; unitKey: string; fingerprint: string; closedBySelf: boolean };

/** 이 수집이 올렸던 기안들. */
async function loadExisting(db: Db): Promise<ExistingProposal[]> {
  const rows = await db.actionProposal.findMany({
    where: { createdBy: STATEMENT_MAIL_CREATED_BY },
    select: {
      id: true,
      status: true,
      sourceRef: true,
      events: { where: { toStatus: "REJECTED", actor: STATEMENT_MAIL_CREATED_BY }, select: { id: true }, take: 1 },
    },
  });
  return rows.flatMap((row) => {
    const ref = parseStoredJsonObject(row.sourceRef).statementPayment as { unitKey?: string; fingerprint?: string } | undefined;
    if (!ref?.unitKey || !ref.fingerprint) return [];
    return [{ id: row.id, status: row.status, unitKey: ref.unitKey, fingerprint: ref.fingerprint, closedBySelf: row.events.length > 0 }];
  });
}

export async function proposeStatementPayments(
  db: Db,
  options: { now?: Date; dryRun: boolean; scan: (options: { sinceDays: number }) => Promise<StatementScan> },
): Promise<StatementPaymentReport> {
  const now = options.now ?? new Date();
  const report: StatementPaymentReport = {
    openUnits: 0, created: 0, closedStale: 0, skippedExisting: 0, unmatched: 0, ambiguous: 0, droppedByCap: 0, blocked: null,
  };
  const units = await loadPaymentUnits(db, now);
  const open = units.filter(isOpenPaymentUnit);
  report.openUnits = open.length;

  let plan: ReturnType<typeof planStatementPayments> = { proposals: [], unmatched: 0, ambiguous: 0 };
  // 비어 있는 금액이 없으면 메일함을 열지 않는다.
  if (open.length > 0) {
    const since = Math.min(...open.map((u) => u.periodStart.getTime()));
    const sinceDays = Math.min(MAX_SCAN_DAYS, Math.ceil((now.getTime() - since) / DAY_MS) + 1);
    const scan = await withinBudget(options.scan({ sinceDays }));
    if (scan.truncated > 0) return { ...report, blocked: "STATEMENT_SCAN_TRUNCATED" };
    plan = planStatementPayments({ units, statements: scan.statements });
  }
  report.unmatched = plan.unmatched;
  report.ambiguous = plan.ambiguous;
  const planned = plan.proposals.map((proposal) => ({ proposal, fingerprint: statementPaymentFingerprint(proposal) }));

  // 메일을 읽는 동안 사람이 처리했을 수 있어 여기서 읽는다.
  const existing = await loadExisting(db);
  // 지금 정산서·캠페인과 더는 맞지 않는 결재 대기 기안을 닫는다 — 고쳐진 정산서가 온 뒤 옛 금액·날짜가 승인되지 않게.
  const current = new Set(planned.map((p) => p.fingerprint));
  const applying = new Set(existing.filter((e) => e.status === "APPROVED").map((e) => e.unitKey));
  if (!options.dryRun) {
    for (const row of existing) {
      if (row.status !== "PENDING_APPROVAL" || current.has(row.fingerprint)) continue;
      const closed = await rejectProposal(row.id, STATEMENT_MAIL_CREATED_BY, "정산서나 캠페인 내용이 바뀌어 닫습니다.").catch(() => null);
      if (closed?.ok) report.closedStale += 1;
      // 그 사이 사람이 처리했다 — 이번 회차에는 새로 올리지 않는다.
      else applying.add(row.unitKey);
    }
  }

  // 사람이 처리했거나 아직 대기 중인 내용은 다시 올리지 않는다. 위에서 스스로 닫은 내용은 다시 맞으면 올릴 수 있다.
  const seen = new Set(existing.filter((e) => !e.closedBySelf).map((e) => e.fingerprint));
  const fresh = planned.filter(({ proposal, fingerprint }) => !seen.has(fingerprint) && !applying.has(proposal.unit.unitKey));
  report.skippedExisting = planned.length - fresh.length;
  const selected = fresh.slice(0, MAX_PROPOSALS_PER_RUN);
  report.droppedByCap = fresh.length - selected.length;
  if (options.dryRun) return report;
  for (const { proposal, fingerprint } of selected) {
    try {
      await ActionProposalRepository.create(buildProposalInput(proposal, fingerprint));
    } catch {
      // DB 오류 문구에는 저장하려던 값(이름·금액)이 섞일 수 있어 크론 응답으로 넘기지 않는다.
      throw new Error("정산서 대금 기안 저장 실패");
    }
    report.created += 1;
  }
  return report;
}
