import type { Prisma } from "@prisma/client";
import { recordActivityChange, recordActivityMemo } from "@/lib/activity-log";
import { CAMPAIGN_INVALIDATION_TAGS } from "@/lib/cache-tags";
import { INVOICE_AMOUNT_TOLERANCE_WON } from "@/lib/campaign-invoices";
import { computedGoodsTotal } from "@/lib/statement-payment-plan";
import { applyStatementPaymentArgsSchema, type ApplyStatementPaymentArgs } from "@/lib/statement-payment-ref";
import { currentValueOf, lockRecordRows, readRecordSnapshot, sameComparable, type RecordSnapshot } from "../record-update-entities";
import { isAutomatedActor } from "./update-settlement-amount";
import type { WriteActionDefinition, WriteActionResult } from "./types";

/**
 * 브랜드 정산서 메일의 대금을 물품대금·공급사 지급 예정일에 넣는다. 정산서 메일 수집만 기안한다(봇 도구 아님).
 *
 * 가드 순서:
 *  ① 사람 승인만.
 *  ② 기안 때 본 상태 그대로인가 — 그룹 구성 · 물품대금 빈칸 · 지급 전 · 지급 예정일 · 매출과 정산서 금액의 일치.
 *     사람이 그 사이 넣은 값은 덮지 않는다.
 *  ③ 멤버 전원 잠금(묶음이면 묶음 행 먼저 — `lockRecordRows` 순서) → 물품대금·지급 예정일 **두 칸만** 쓰기.
 * ⛔ 화면 저장 본체(`applyCampaignPatch`)를 부르지 않는다 — 그쪽은 저장할 때마다 영업수익·셀러 지급액·손익을 요율로
 * 다시 계산해, 결재함에 보이지 않은 금액까지 바뀔 수 있다. 지급 완료 표시·상태도 건드리지 않는다.
 */
async function handleApplyStatementPayment(
  args: ApplyStatementPaymentArgs,
  actor: string,
  tx: Prisma.TransactionClient,
): Promise<WriteActionResult> {
  // ①
  if (isAutomatedActor(actor)) {
    throw new Error(`공급사 대금 입력 불가: 이 기안은 사람이 결재함에서 승인해야 반영됩니다(실행자 ${actor}).`);
  }

  // ②
  const stale = (what: string) => new Error(`공급사 대금 입력 불가: 기안 뒤에 ${what}. 화면에서 확인해 주세요.`);
  if (args.groupId) {
    const current = await tx.salesCampaign.findMany({ where: { groupId: args.groupId }, select: { id: true } });
    const ids = new Set(current.map((c) => c.id));
    if (ids.size !== args.members.length || args.members.some((m) => !ids.has(m.campaignId))) {
      throw stale("그룹 캠페인 구성이 바뀌었습니다");
    }
  }
  const snapshots: Array<{ campaignId: string; snapshot: RecordSnapshot }> = [];
  for (const member of args.members) {
    const snapshot = await readRecordSnapshot(tx, "CAMPAIGN", member.campaignId);
    if (!snapshot) throw stale("캠페인이 삭제되었습니다");
    const read = (field: string) => currentValueOf("CAMPAIGN", snapshot, field);
    if ((snapshot.group?.id ?? null) !== args.groupId) throw stale("그룹 캠페인 구성이 바뀌었습니다");
    if (read("settlementGoodsCost") !== null) throw stale("물품대금이 이미 입력되었습니다");
    if (read("isSupplierPayoutCompleted") === true) throw stale("공급사 지급이 완료되었습니다");
    if (!sameComparable(read("expectedSupplierPayoutDate"), args.expectedPayoutDate)) throw stale("공급사 지급 예정일이 바뀌었습니다");
    snapshots.push({ campaignId: member.campaignId, snapshot });
  }
  const amount = (snapshot: RecordSnapshot, field: string) => {
    const value = currentValueOf("CAMPAIGN", snapshot, field);
    return value === null ? null : Number(String(value));
  };
  const computed = computedGoodsTotal(
    snapshots.map(({ snapshot }) => ({ actualSales: amount(snapshot, "actualSales"), settlementSales: amount(snapshot, "settlementSales") })),
  );
  if (computed === null || Math.abs(computed - args.totalKrw) > INVOICE_AMOUNT_TOLERANCE_WON) {
    throw stale("캠페인 매출이 바뀌어 정산서 금액과 맞지 않습니다");
  }

  // ③ 첫 멤버가 묶음 행까지 잠근다 — 묶음 행의 `updatedAt` 은 그때 바뀌므로 나머지는 자기 행만 잠근다.
  for (const [index, { campaignId, snapshot }] of snapshots.entries()) {
    if (!(await lockRecordRows(tx, "CAMPAIGN", campaignId, index === 0 ? snapshot : { ...snapshot, group: null }))) {
      throw stale("다른 수정이 먼저 반영되었습니다");
    }
  }
  const dateChanged = args.payoutDate !== null && args.payoutDate !== args.expectedPayoutDate;
  const anchor = args.members[0].campaignId;
  for (const member of args.members) {
    await tx.salesCampaign.update({ where: { id: member.campaignId }, data: { settlementGoodsCost: member.goodsCostKrw } });
    await recordActivityChange("CAMPAIGN", member.campaignId, "settlementGoodsCost", null, String(member.goodsCostKrw), actor, tx);
  }
  if (dateChanged) {
    const expectedSupplierPayoutDate = new Date(args.payoutDate as string);
    // 묶음의 지급 예정일은 묶음 행이 정본이다(CG-1).
    if (args.groupId) await tx.campaignGroup.update({ where: { id: args.groupId }, data: { expectedSupplierPayoutDate } });
    else await tx.salesCampaign.update({ where: { id: anchor }, data: { expectedSupplierPayoutDate } });
    await recordActivityChange("CAMPAIGN", anchor, "expectedSupplierPayoutDate", args.expectedPayoutDate, args.payoutDate, actor, tx);
  }

  const won = (value: number) => `${value.toLocaleString("ko-KR")}원`;
  const detail = args.lines
    .map((l) => `${Number(l.yearMonth.slice(5))}월분 ${won(l.amountKrw)}${l.dueDate ? `(지급일 ${l.dueDate})` : ""}`)
    .join(", ");
  await recordActivityMemo("CAMPAIGN", anchor, `브랜드 정산서 메일의 공급사 대금을 넣었습니다: ${detail}`, actor, tx);

  return {
    refType: "CAMPAIGN",
    refId: anchor,
    summary: `공급사 대금 ${won(args.totalKrw)} 입력${dateChanged ? ` · 지급 예정일 ${args.payoutDate}` : ""}`,
  };
}

/** 그룹 멤버마다 읽기·잠금·쓰기·기록을 돈다 — 기본 5초는 롤백 위험(그룹 회차 생성과 같은 상한). */
const TX_TIMEOUT_MS = 30_000;

export const applyStatementPaymentAction: WriteActionDefinition<ApplyStatementPaymentArgs> = {
  argsSchema: applyStatementPaymentArgsSchema,
  handler: handleApplyStatementPayment,
  txTimeoutMs: TX_TIMEOUT_MS,
  // 캘린더의 공급사 지급 일정이 이 금액·날짜를 싣는다. 그룹은 일정 하나로 합쳐 동기화되므로 첫 캠페인으로 한 번.
  effects: (result) => ({ revalidate: CAMPAIGN_INVALIDATION_TAGS, calendarCampaignId: result.refId }),
};
