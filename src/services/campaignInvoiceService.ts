/**
 * 캠페인 계산서 여러 장(T-240 후속) 조회·쓰기·완료 게이트 SSOT.
 *
 * 판정은 `src/lib/campaign-invoices.ts` 가 소유한다. 여기는 DB 와 그 판정을 잇는다.
 *
 * 규칙:
 * - 대상은 공급사가 월정산(`Partner.monthlySettlement`)인 캠페인뿐이다. 그 외 캠페인은 지금까지의
 *   단일 날짜 칸 그대로다(`applicable: false`).
 * - 단위 = 그룹이면 멤버 전원, 아니면 캠페인 1건(오너 확정 2026-10-08: 그룹 = 계산서 1장).
 *   행은 확인한 캠페인에 붙고 읽기는 단위 멤버 전원의 행을 모은다.
 * - 「몇 월분」 = 작성일의 달. 화면이 보낸 달을 믿지 않고 작성일에서 다시 정한다.
 * - 쓰기의 근거는 오너의 클릭이다 — 메일 판정만으로 기록하지 않는다(명세 「사람 검수 없는 자동
 *   실행 금지」). 확인 없는 자동 기록은 T-242.
 * - 레거시 날짜(캠페인/그룹 `supplierInvoiceIssuedAt`)는 **모든 달이 끝났고 비어 있을 때만**
 *   기록한다. ⛔ 다른 경로(체크리스트·수취 승인·크론·직접 입력)가 넣은 값은 지우지 않는다 — 이 기능이
 *   그 값을 밀어내면 세무 보드에 「미완」이 되살아난다(반대 검토 2026-10-08 BLOCKER 2). 유일한 예외는
 *   「취소」로 달이 다시 열릴 때 **이 기능이 채운 값**을 비우는 것이다(아래 `revertRow`) —
 *   남겨 두면 행이 0개가 된 단위가 레거시 모드로 떨어져 계산서 없이 완료가 통과된다(코드 리뷰 2026-10-08).
 *   「이 기능이 채웠는가」는 값이 같은지로 추측하지 않고 활동 기록의 출처 표지로 가른다(`LEGACY_DATE_*`).
 *   전부 「없음」인 단위는 기록할 작성일이 없어 레거시 날짜를 쓰지 않는다(완료 게이트는 통과).
 * - 레거시 모드: 레거시 날짜가 이미 있고 계산서 행이 0개면 지금까지의 단일 날짜 칸을 그대로 보인다
 *   (이 기능 이전에 끝난 캠페인을 「미발견」으로 되살리지 않는다). 완료 게이트도 통과다.
 */
import type { Prisma } from "@prisma/client";
import { getPrisma } from "@/lib/prisma";
import { endOfKstDayMs } from "@/lib/order-converter/sale-window";
import {
  AUTO_RECORD_REVIEW_LABEL,
  buildInvoiceIncompleteMessage,
  formatInvoiceMonth,
  resolveInvoiceReview,
  type InvoiceReviewAck,
  isAcceptableInvoiceMonth,
  isFullAmountCovered,
  isValidYearMonth,
  listYearMonths,
  MONTHLY_INVOICE_MANAGED_MESSAGE,
  resolveLegacyInvoiceDate,
  sumRecordedInvoiceTotal,
  resolveSupplierInvoiceDirection,
  summarizeInvoiceRows,
  unitAnchorCampaignId,
  type CampaignInvoiceRow,
  type CampaignInvoiceView,
  type InvoiceDirection,
  type InvoiceProgress,
  type AutoRecordUnit,
} from "@/lib/campaign-invoices";
import {
  TAX_INVOICE_AUTO_CONFIRM_TOLERATED_TYPE,
  TAX_INVOICE_AUTO_CONFIRM_TYPE,
} from "@/lib/tax-filing-auto-confirm";
import { WORKSPACE_STATUS_GROUPS } from "@/lib/campaign-checklist";
import {
  resolveSupplierInvoiceUnitTotal,
  type SupplierInvoiceUnitMember,
  type SupplierInvoiceUnitTotal,
} from "@/lib/tax-filing-board";

type Db = Prisma.TransactionClient | ReturnType<typeof getPrisma>;

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";
}

/** 같은 승인번호 동시 저장(더블 클릭 등)은 500 이 아니라 409 로 말한다. */
async function translateDuplicate<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new CampaignInvoiceError("같은 승인번호의 계산서가 이미 이 캠페인에 있습니다.", 409);
    }
    throw error;
  }
}
type InvoiceRecord = Prisma.CampaignInvoiceGetPayload<object>;

/**
 * 단위 전액(`resolveSupplierInvoiceUnitTotal`)을 계산하는 데 읽는 캠페인 필드 — 단위 읽기(`loadInvoiceUnit`)와
 * 일괄 판정(`evaluateUnits`)이 **같은 select** 를 써야 화면·완료 게이트·세무 보드·크론이 같은 전액을 본다.
 */
const UNIT_MONEY_SELECT = {
  salesChannel: true,
  status: true,
  endDate: true,
  actualSales: true,
  sellerExpense: true,
  settlementSales: true,
  settlementGoodsCost: true,
  isManualSettlementSales: true,
  isManualSellerExpense: true,
  settlementItems: { select: { invoiceMode: true, counterparty: true, amount: true } },
  deal: { select: { partner: { select: { name: true, businessNumber: true } } } },
} as const;

type DecimalValue = { toString(): string } | number | string | null | undefined;
type UnitMoneyRecord = {
  salesChannel: string;
  status: string;
  endDate: Date;
  actualSales?: DecimalValue;
  sellerExpense?: DecimalValue;
  settlementSales?: DecimalValue;
  settlementGoodsCost?: DecimalValue;
  isManualSettlementSales?: boolean | null;
  isManualSellerExpense?: boolean | null;
  settlementItems?: Array<{ invoiceMode: string; counterparty: string; amount: DecimalValue }> | null;
  deal?: { partner: { name: string; businessNumber: string | null } | null } | null;
};

function decimalOrNull(value: DecimalValue): number | null {
  return value == null ? null : Number(value.toString());
}

function toUnitMember(record: UnitMoneyRecord): SupplierInvoiceUnitMember {
  return {
    salesChannel: record.salesChannel,
    actualSales: decimalOrNull(record.actualSales),
    sellerExpense: decimalOrNull(record.sellerExpense),
    settlementSales: decimalOrNull(record.settlementSales),
    settlementGoodsCost: decimalOrNull(record.settlementGoodsCost),
    settlementItems: (record.settlementItems ?? []).map((item) => ({
      invoiceMode: item.invoiceMode,
      counterparty: item.counterparty,
      amount: decimalOrNull(item.amount) ?? 0,
    })),
    partnerName: record.deal?.partner?.name ?? null,
    partnerBusinessNumber: record.deal?.partner?.businessNumber ?? null,
    isManualSettlementSales: record.isManualSettlementSales === true,
    isManualSellerExpense: record.isManualSellerExpense === true,
  };
}

/**
 * 전액이 믿을 만한 시점인가(M2) — 멤버 전원이 정산 단계(`WORKSPACE_STATUS_GROUPS.settlement`)이거나 판매가
 * 끝났을 때만. 판매 중에는 매출이 움직여 전액도 움직이므로, 그 값으로 「한 번에 끝」을 판정하거나 레거시
 * 날짜를 채우거나 자동 기록하면 나중에 거짓이 된다.
 */
function isUnitMature(members: ReadonlyArray<Pick<UnitMoneyRecord, "status" | "endDate">>, now: Date): boolean {
  const settlement: readonly string[] = WORKSPACE_STATUS_GROUPS.settlement;
  // 종료일은 「그 날 하루 전체」다(KST). 자정 순간과 비교하면 마감일 당일(매출이 아직 움직이는 날)에
  // 끝난 것으로 보아 부분 매출로 전액을 굳힌다(코드 리뷰 2026-10-15, `sale-window.ts` 선례와 같은 함정).
  return members.every((m) => settlement.includes(m.status) || endOfKstDayMs(m.endDate.getTime()) < now.getTime());
}

/**
 * 단위 공급사 계산서 전액 — 세무 보드와 같은 금액(SSOT `resolveSupplierInvoiceUnitTotal`). null = 모름,
 * **또는 아직 믿을 수 없다**(`isUnitMature` 거짓 — 그때는 전액을 모르는 것과 같이 다뤄 종전 동작으로 간다).
 */
function unitExpectedTotal(members: readonly UnitMoneyRecord[], grouped: boolean, now = new Date()): SupplierInvoiceUnitTotal | null {
  if (!isUnitMature(members, now)) return null;
  return resolveSupplierInvoiceUnitTotal({ members: members.map(toUnitMember), grouped });
}

/** 이 기능이 레거시 날짜에 쓰는 값 — 기록한 계산서 중 가장 늦은 작성일(`resolveLegacyInvoiceDate` 와 같은 식). */
function latestRecordedWrittenAt(rows: readonly CampaignInvoiceRow[]): string | null {
  return rows.filter((row) => row.status === "RECORDED" && row.writtenAt).map((row) => row.writtenAt as string).sort().at(-1) ?? null;
}

/**
 * 레거시 날짜의 **출처 표지**(리뷰 2026-10-15 #3) — 활동 기록(`ActivityLog`, fieldName = supplierInvoiceIssuedAt)에 남긴다.
 * - ROLLUP: 이 기능이 날짜를 채웠다(newValue = 그 날짜) · 비웠다(newValue = null)
 * - KEPT: 단위가 레거시 모드(날짜 있음·계산서 0장)에서 첫 행을 받으며 **오너·다른 경로가 넣은 날짜를 그대로 두고**
 *   달별 기록을 시작했다(newValue = 그 날짜)
 * 왜 필요한가: 종전 `revertRow` 는 「레거시 날짜 == 취소 전 최신 작성일」이면 이 기능의 값이라고 보았다. 그런데
 * 레거시 모드에서는 오너가 날짜를 손으로 넣을 수 있고(`findLegacyDateWriteBlocker` 의 허용 칸), 그 날짜는 보통
 * 실제 계산서 작성일이라 나중에 기록한 계산서의 작성일과 **같다** — 그 계산서를 취소하면 오너의 날짜가 지워졌다.
 * 표지는 타임라인에 그대로 보인다(타임라인은 모르는 type 의 content 를 그린다) — 사람이 읽는 문장으로 쓴다.
 */
export const LEGACY_DATE_ROLLUP_LOG_TYPE = "CAMPAIGN_INVOICE_LEGACY_ROLLUP";
export const LEGACY_DATE_KEPT_LOG_TYPE = "CAMPAIGN_INVOICE_LEGACY_KEPT";
const LEGACY_DATE_FIELD = "supplierInvoiceIssuedAt";

/**
 * 취소가 레거시 날짜를 비워도 되는가 — 지금 날짜가 **이 기능이 채운 값**일 때만(순수 판정, 테스트용으로 내보낸다).
 * - 표지가 있으면 가장 최근 표지가 정한다: ROLLUP 이고 그 값이 지금 날짜와 같을 때만 참. KEPT 이거나 값이 다르면
 *   (그 뒤 다른 경로가 바꿨다) 거짓.
 * - 표지가 하나도 없으면 표지 도입(2026-10-15) 이전에 채운 값일 수 있어 종전 규칙(취소 전 최신 작성일과 같다)을
 *   그대로 쓴다 — 그러지 않으면 이미 롤업된 단위가 취소 뒤 레거시 모드로 떨어져 완료 게이트가 풀린다. ⚠️ 그 대가로
 *   표지 이전에 레거시 모드를 벗어난 단위의 손입력 날짜는 이 규칙에서 여전히 같은 값이면 비워질 수 있다(알려진 잔여).
 */
export function mayClearRolledUpLegacyDate(input: {
  legacyDate: string | null;
  latestMarker: { type: string; newValue: string | null } | null;
  rollupBefore: string | null;
}): boolean {
  if (!input.legacyDate) return false;
  if (input.latestMarker) {
    return input.latestMarker.type === LEGACY_DATE_ROLLUP_LOG_TYPE && input.latestMarker.newValue === input.legacyDate;
  }
  return input.rollupBefore === input.legacyDate;
}

async function writeLegacyDateMarker(
  tx: Prisma.TransactionClient,
  unit: InvoiceUnit,
  marker: { type: string; previousValue: string | null; newValue: string | null; content: string },
) {
  for (const campaignId of unit.memberIds) {
    await tx.activityLog.create({
      data: {
        entityType: "CAMPAIGN",
        entityId: campaignId,
        type: marker.type,
        fieldName: LEGACY_DATE_FIELD,
        previousValue: marker.previousValue,
        newValue: marker.newValue,
        content: marker.content,
        actor: "SYSTEM",
      },
    });
  }
}

async function findLatestLegacyDateMarker(
  tx: Prisma.TransactionClient,
  unit: InvoiceUnit,
): Promise<{ type: string; newValue: string | null } | null> {
  return tx.activityLog.findFirst({
    where: {
      entityType: "CAMPAIGN",
      entityId: { in: unit.memberIds },
      fieldName: LEGACY_DATE_FIELD,
      type: { in: [LEGACY_DATE_ROLLUP_LOG_TYPE, LEGACY_DATE_KEPT_LOG_TYPE] },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { type: true, newValue: true },
  });
}

/**
 * 레거시 모드 단위가 첫 행을 받으려는 참이면(날짜 있음·살아 있는 행 0개) 그 날짜는 이 기능의 값이 아니다 —
 * KEPT 표지를 남겨 뒤의 취소가 지우지 않게 한다. 쓰기 경로(확인·직접 입력·「없음」)가 행을 만들기 **전에** 부른다.
 */
async function markLegacyDateKeptIfLeavingLegacyMode(
  tx: Prisma.TransactionClient,
  unit: InvoiceUnit,
  rowsBefore: readonly CampaignInvoiceRow[],
) {
  if (!unit.legacyDate || rowsBefore.some((row) => row.status !== "DISMISSED")) return;
  const value = toYmd(unit.legacyDate);
  await writeLegacyDateMarker(tx, unit, {
    type: LEGACY_DATE_KEPT_LOG_TYPE,
    previousValue: value,
    newValue: value,
    content: `이미 들어 있던 공급사 계산서일(${value})을 그대로 두고 달별 계산서 기록을 시작했습니다.`,
  });
}

const NO_REVIEW_MESSAGE = "확인할 금액 차이가 없습니다. 창을 닫았다 다시 열어 주세요.";

type ReviewAckRecord = { fingerprint: string; acknowledgedBy: string; acknowledgedAt: Date };

function toReviewAckDto(record: ReviewAckRecord): InvoiceReviewAck {
  return {
    fingerprint: record.fingerprint,
    acknowledgedBy: record.acknowledgedBy,
    acknowledgedAt: record.acknowledgedAt.toISOString(),
  };
}

/** 단위의 「확인함」 기록 — 최근 것부터(화면 풀이용 누가·언제 포함). */
async function loadUnitReviewAcks(db: Db, unit: InvoiceUnit): Promise<InvoiceReviewAck[]> {
  const acks = await db.campaignInvoiceReviewAck.findMany({
    where: { campaignId: { in: unit.memberIds }, direction: unit.direction },
    select: { fingerprint: true, acknowledgedBy: true, acknowledgedAt: true },
    orderBy: { acknowledgedAt: "desc" },
  });
  return acks.map(toReviewAckDto);
}

export class CampaignInvoiceError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "CampaignInvoiceError";
  }
}

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 저장된 작성일은 `YYYY-MM-DDT00:00:00Z`(수취 승인·크론과 같은 규약) — 날짜 부분이 곧 KST 날짜다. */
function toYmd(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

function fromYmd(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export function toInvoiceRowDto(row: InvoiceRecord): CampaignInvoiceRow {
  return {
    id: row.id,
    campaignId: row.campaignId,
    direction: row.direction as InvoiceDirection,
    yearMonth: row.yearMonth,
    status: row.status as CampaignInvoiceRow["status"],
    writtenAt: toYmd(row.writtenAt),
    approvalNo: row.approvalNo,
    supplyAmount: row.supplyAmount,
    taxAmount: row.taxAmount,
    totalAmount: row.totalAmount,
    itemName: row.itemName,
    source: row.source as CampaignInvoiceRow["source"],
    mailReceivedAt: row.mailReceivedAt?.toISOString() ?? null,
    note: row.note,
  };
}

type InvoiceUnit = {
  campaignId: string;
  groupId: string | null;
  memberIds: string[];
  direction: InvoiceDirection;
  periodStart: Date;
  periodEnd: Date;
  legacyDate: Date | null;
  counterpartBusinessNumber: string | null;
  counterpartLabel: string;
  /** 셀러 별칭·이름 — 정산서 대조 키(그룹 멤버는 셀러가 같다 — `CampaignGroup.sellerId`) */
  sellerLabels: string[];
  /** 단위 공급사 계산서 전액(`unitExpectedTotal`). null = 모름 */
  expectedTotalAmount: number | null;
  /** 전액이 수동 입력값에서 계산됐는가 */
  expectedFromManual: boolean;
};

/** 셀러 별칭·이름 — 정산서 대조 키. 봇 정산 대조(`agent-internal/settlement-reconciliation.ts`)와 정산서 대금 기안은 여기에 별칭의 활동명(첫 낱말)을 더한 `reconSellerLabelsOf` 를 쓴다. */
export function sellerLabelsOf(seller: { name: string; alias: string | null } | null | undefined): string[] {
  if (!seller) return [];
  return [...new Set([seller.alias, seller.name].filter((v): v is string => Boolean(v && v.trim())).map((v) => v.trim()))];
}

/** 월정산 단위를 읽는다. 월정산이 아니면 null. */
async function loadInvoiceUnit(db: Db, campaignId: string, now: Date = new Date()): Promise<InvoiceUnit | null> {
  const campaign = await db.salesCampaign.findUnique({
    where: { id: campaignId },
    select: {
      id: true,
      startDate: true,
      endDate: true,
      salesChannel: true,
      groupId: true,
      supplierInvoiceIssuedAt: true,
      group: { select: { supplierInvoiceIssuedAt: true } },
      deal: { select: { partner: { select: { name: true, businessNumber: true, monthlySettlement: true } } } },
      seller: { select: { name: true, alias: true } },
      status: true,
      actualSales: true,
      sellerExpense: true,
      settlementSales: true,
      settlementGoodsCost: true,
      isManualSettlementSales: true,
      isManualSellerExpense: true,
      settlementItems: UNIT_MONEY_SELECT.settlementItems,
    },
  });
  if (!campaign) throw new CampaignInvoiceError("캠페인을 찾을 수 없습니다.", 404);
  const partner = campaign.deal?.partner;
  if (!partner?.monthlySettlement) return null;

  const members: Array<UnitMoneyRecord & { id: string; startDate: Date; endDate: Date }> = campaign.groupId
    ? await db.salesCampaign.findMany({
        where: { groupId: campaign.groupId },
        select: { id: true, startDate: true, ...UNIT_MONEY_SELECT },
        orderBy: { id: "asc" },
      })
    : [campaign];

  // 그룹 기간은 멤버 기간의 포락선이다(그룹 스칼라 복사본은 정본이 아니다 — schema.prisma 주석).
  const expectedTotal = unitExpectedTotal(members, campaign.groupId !== null, now);
  const periodStart = new Date(Math.min(...members.map((m) => m.startDate.getTime())));
  const periodEnd = new Date(Math.max(...members.map((m) => m.endDate.getTime())));

  return {
    campaignId: campaign.id,
    groupId: campaign.groupId,
    memberIds: members.map((m) => m.id),
    direction: resolveSupplierInvoiceDirection(campaign.salesChannel),
    periodStart,
    periodEnd,
    // CG-1: 그룹 소속이면 그룹 값이 정본이다.
    legacyDate: campaign.groupId ? (campaign.group?.supplierInvoiceIssuedAt ?? null) : campaign.supplierInvoiceIssuedAt,
    counterpartBusinessNumber: partner.businessNumber,
    counterpartLabel: partner.name,
    sellerLabels: sellerLabelsOf(campaign.seller),
    expectedTotalAmount: expectedTotal?.totalAmount ?? null,
    expectedFromManual: expectedTotal?.fromManualInput ?? false,
  };
}

async function loadUnitRows(db: Db, unit: InvoiceUnit): Promise<InvoiceRecord[]> {
  return db.campaignInvoice.findMany({
    where: { campaignId: { in: unit.memberIds }, direction: unit.direction },
    orderBy: [{ yearMonth: "asc" }, { createdAt: "asc" }],
  });
}

function isLegacyMode(unit: InvoiceUnit, rows: readonly InvoiceRecord[]): boolean {
  return unit.legacyDate !== null && !rows.some((row) => row.status !== "DISMISSED");
}

/**
 * 계산서를 받을 수 있는 달인가 — 기간의 달 + 종료 뒤 두 달(이월분 정산서가 다음 달에 온다).
 * 그보다 먼 달은 다른 캠페인의 계산서를 잘못 고른 것일 가능성이 커 거부한다.
 */
function assertAcceptableMonth(unit: InvoiceUnit, yearMonth: string) {
  const months = listYearMonths(unit.periodStart, unit.periodEnd);
  if (!isAcceptableInvoiceMonth(months, yearMonth)) {
    throw new CampaignInvoiceError(
      `${formatInvoiceMonth(yearMonth)}분은 이 캠페인 기간(${formatInvoiceMonth(months[0])}~${formatInvoiceMonth(months[months.length - 1])})과 맞지 않습니다.`,
      409,
    );
  }
}

function yearMonthOf(writtenDate: string): string {
  if (!YMD_RE.test(writtenDate)) throw new CampaignInvoiceError("작성일 형식이 올바르지 않습니다.", 400);
  const yearMonth = writtenDate.slice(0, 7);
  if (!isValidYearMonth(yearMonth)) throw new CampaignInvoiceError("작성일 형식이 올바르지 않습니다.", 400);
  return yearMonth;
}

async function requireUnit(tx: Prisma.TransactionClient, campaignId: string): Promise<InvoiceUnit> {
  const unit = await loadInvoiceUnit(tx, campaignId);
  if (!unit) throw new CampaignInvoiceError("월정산 거래처의 캠페인이 아닙니다.", 409);
  return unit;
}

/**
 * 모든 달이 끝났고 레거시 날짜가 비어 있으면 가장 늦은 작성일을 기록한다. 지우지 않는다.
 * 기존 소비처(세무 보드·정산 목록·메일 엔진의 「이미 기록됨」)가 이 값을 읽으므로 그들이
 * 계산서 여러 장을 몰라도 「끝」을 같은 시점에 알게 된다.
 */
async function rollupLegacyDate(tx: Prisma.TransactionClient, unit: InvoiceUnit) {
  if (unit.legacyDate) return;
  const rows = (await loadUnitRows(tx, unit)).map(toInvoiceRowDto);
  const value = resolveLegacyInvoiceDate({
    periodStart: unit.periodStart,
    periodEnd: unit.periodEnd,
    rows,
    expectedTotalAmount: unit.expectedTotalAmount,
  });
  if (!value) return;
  const written = unit.groupId
    ? await tx.campaignGroup.updateMany({
        where: { id: unit.groupId, supplierInvoiceIssuedAt: null },
        data: { supplierInvoiceIssuedAt: fromYmd(value) },
      })
    : await tx.salesCampaign.updateMany({
        where: { id: unit.campaignId, supplierInvoiceIssuedAt: null },
        data: { supplierInvoiceIssuedAt: fromYmd(value) },
      });
  // 실제로 채웠을 때만 출처 표지를 남긴다 — 그 사이 다른 경로가 넣었으면(0건) 그 값은 이 기능의 것이 아니다.
  if (written.count === 0) return;
  await writeLegacyDateMarker(tx, unit, {
    type: LEGACY_DATE_ROLLUP_LOG_TYPE,
    previousValue: null,
    newValue: value,
    content: `모든 달의 공급사 계산서가 끝나 계산서일을 ${value}로 채웠습니다.`,
  });
}

async function logActivity(tx: Prisma.TransactionClient, unit: InvoiceUnit, content: string, actor?: string) {
  // ⚠️ `content` 는 사람이 읽는 문장이다 — 타임라인은 모르는 type 의 content 를 그대로 그린다.
  for (const campaignId of unit.memberIds) {
    await tx.activityLog.create({
      data: {
        entityType: "CAMPAIGN",
        entityId: campaignId,
        type: "CAMPAIGN_INVOICE",
        content,
        ...(actor ? { actor } : {}),
      },
    });
  }
}

/** 한 번 발행 완료 감사 기록의 규칙 코드 — 계산서 한 장이 전액 · 여러 장의 합계가 전액. */
export type FullAmountCompletionRule = "FULL_AMOUNT_SINGLE" | "SUM_OF_INVOICES";

/** 「전액 일치」 규칙이 실제로 달을 닫은 사실 — 감사 문장의 재료(승인번호·합계·전액·차이·닫은 달). */
type FullAmountCompletion = {
  rule: FullAmountCompletionRule;
  invoiceTotal: number;
  expectedTotal: number;
  delta: number;
  issueIds: string[];
  /** 계산서 없이 닫힌 달 — 비어 있으면 규칙이 한 일이 없다(달마다 자기 계산서가 있다) */
  closedWithoutInvoice: string[];
  latestWritten: string | null;
};

/**
 * 이번 쓰기로 단위가 「전액 일치」로 넘어가며 **계산서 없는 달을 닫았는가**(M3). 달마다 자기 계산서가 있는
 * 완료는 규칙이 한 일이 없으므로 null — 그때는 감사 기록을 남기지 않는다(오너 클릭 완료에 SYSTEM 기록이
 * 끼지 않는다).
 */
async function resolveFullAmountCompletion(
  tx: Prisma.TransactionClient,
  unit: InvoiceUnit,
  rowsBefore: readonly CampaignInvoiceRow[],
): Promise<FullAmountCompletion | null> {
  if (unit.expectedTotalAmount === null) return null;
  const liveBefore = rowsBefore.filter((row) => row.status !== "DISMISSED");
  if (isFullAmountCovered(liveBefore, unit.expectedTotalAmount)) return null;
  const liveAfter = (await loadUnitRows(tx, unit)).map(toInvoiceRowDto).filter((row) => row.status !== "DISMISSED");
  if (!isFullAmountCovered(liveAfter, unit.expectedTotalAmount)) return null;

  const recorded = liveAfter.filter((row) => row.status === "RECORDED");
  const months = new Set(listYearMonths(unit.periodStart, unit.periodEnd));
  for (const row of liveAfter) months.add(row.yearMonth);
  const closedWithoutInvoice = [...months].sort().filter((ym) => !liveAfter.some((row) => row.yearMonth === ym));
  if (closedWithoutInvoice.length === 0) return null;
  const invoiceTotal = recorded.reduce((sum, row) => sum + (row.totalAmount ?? 0), 0);
  return {
    rule: recorded.length === 1 ? "FULL_AMOUNT_SINGLE" : "SUM_OF_INVOICES",
    invoiceTotal,
    expectedTotal: unit.expectedTotalAmount,
    delta: invoiceTotal - unit.expectedTotalAmount,
    issueIds: recorded.map((row) => row.approvalNo ?? "번호 없음"),
    closedWithoutInvoice,
    latestWritten: latestRecordedWrittenAt(recorded),
  };
}

/** 감사 문장 한 토막 — 타임라인·「자동 확정됨」에 그대로 보인다(승인번호는 크론 자동 확정과 같은 규칙으로 content 에만). */
function describeFullAmountCompletion(done: FullAmountCompletion): string {
  return (
    `월정산 한 번 발행 완료(${done.rule}): 계산서 합계${won(done.invoiceTotal)}가 캠페인 전액${won(done.expectedTotal)}과 맞아 남은 달을 닫았습니다` +
    `(승인번호 ${done.issueIds.join(", ")} · 차이 ${done.delta.toLocaleString("ko-KR")}원 · 계산서 없이 닫은 달 ${done.closedWithoutInvoice.map(formatInvoiceMonth).join("·")})`
  );
}

/**
 * 오너 쓰기(확인·직접 입력)로 단위가 「전액 일치」로 끝나며 계산서 없는 달을 닫았으면 멤버마다 감사 기록을
 * 남긴다(오너 확정 2026-10-14 H8). 계산서 없이 닫힌 달이 생기는 유일한 경로라 조용히 흡수하지 않는다 —
 * 발행 자동 확정과 같은 type(`TAX_INVOICE_AUTO_CONFIRM[_TOLERATED]`)이라 세무 보드 「자동 확정됨」에 뜬다.
 * 크론 자동 기록은 자기 기록 문장에 같은 토막을 붙인다(기록 하나에 SYSTEM 두 줄을 남기지 않는다 — M3).
 */
async function logFullAmountCompletion(
  tx: Prisma.TransactionClient,
  unit: InvoiceUnit,
  rowsBefore: readonly CampaignInvoiceRow[],
) {
  const done = await resolveFullAmountCompletion(tx, unit, rowsBefore);
  if (!done) return;
  for (const campaignId of unit.memberIds) {
    await tx.activityLog.create({
      data: {
        entityType: "CAMPAIGN",
        entityId: campaignId,
        type: done.delta === 0 ? TAX_INVOICE_AUTO_CONFIRM_TYPE : TAX_INVOICE_AUTO_CONFIRM_TOLERATED_TYPE,
        fieldName: "supplierInvoiceIssuedAt",
        previousValue: null,
        newValue: done.latestWritten,
        content: `${describeFullAmountCompletion(done)}.`,
        actor: "SYSTEM",
      },
    });
  }
}

function won(value: number | null): string {
  return value === null ? "" : ` ${value.toLocaleString("ko-KR")}원`;
}

export type ConfirmMailInvoiceInput = {
  issueId: string;
  writtenDate: string;
  supplyAmount: number | null;
  taxAmount: number | null;
  totalAmount: number | null;
  itemName: string | null;
  mailReceivedAt: string | null;
};

export type ManualInvoiceInput = {
  writtenDate: string;
  totalAmount: number | null;
  approvalNo: string | null;
  note: string | null;
};

export const campaignInvoiceService = {
  async getView(campaignId: string): Promise<CampaignInvoiceView> {
    const prisma = getPrisma();
    const unit = await loadInvoiceUnit(prisma, campaignId);
    if (!unit) return { applicable: false };
    const rows = await loadUnitRows(prisma, unit);
    const excluded = await prisma.campaignInvoice.findMany({
      where: {
        approvalNo: { not: null },
        OR: [{ status: "RECORDED" }, { status: "DISMISSED", campaignId: { in: unit.memberIds } }],
      },
      select: { approvalNo: true },
    });
    return {
      applicable: true,
      direction: unit.direction,
      counterpartBusinessNumber: unit.counterpartBusinessNumber,
      counterpartLabel: unit.counterpartLabel,
      periodStart: unit.periodStart.toISOString(),
      periodEnd: unit.periodEnd.toISOString(),
      memberCount: unit.memberIds.length,
      sellerLabels: unit.sellerLabels,
      legacyDate: toYmd(unit.legacyDate),
      legacyMode: isLegacyMode(unit, rows),
      expectedTotalAmount: unit.expectedTotalAmount,
      expectedFromManual: unit.expectedFromManual,
      rows: rows.map(toInvoiceRowDto),
      excludedIssueIds: [...new Set(excluded.map((row) => row.approvalNo as string))],
      reviewAcks: await loadUnitReviewAcks(prisma, unit),
    };
  },

  /**
   * 「확인함」(오너 승인 2026-10-15) — 기록 합계가 전액과 어긋난 단위의 **지금 차이**를 오너가 봤다고 남긴다.
   * 화면이 본 지문(`fingerprint`)과 서버가 다시 계산한 지문이 같을 때만 쓴다 — 창을 연 사이 금액이 바뀌었으면
   * 오너가 보지 않은 차이를 확인한 것이 되므로 409 로 돌려보낸다. 단위당 한 줄(기준 캠페인 = 멤버 id 오름차순
   * 첫째, 자동 기록 단위와 같은 규칙)만 남기고 같은 단위의 옛 확인은 걷어낸다.
   * 완료 게이트는 건드리지 않는다(검토 신호는 원래 잠금이 아니다). 금액이 바뀌면 지문이 달라져 저절로 다시 뜬다.
   */
  async acknowledgeReview(campaignId: string, input: { fingerprint: string; actor: string }) {
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const unit = await requireUnit(tx, campaignId);
      const rows = await loadUnitRows(tx, unit);
      if (isLegacyMode(unit, rows)) throw new CampaignInvoiceError(NO_REVIEW_MESSAGE, 409);
      const { mismatch } = resolveInvoiceReview({
        periodMonths: listYearMonths(unit.periodStart, unit.periodEnd),
        rows: rows.map(toInvoiceRowDto).filter((row) => row.status !== "DISMISSED"),
        expectedTotalAmount: unit.expectedTotalAmount,
      });
      if (!mismatch) throw new CampaignInvoiceError(NO_REVIEW_MESSAGE, 409);
      if (mismatch.fingerprint !== input.fingerprint) {
        throw new CampaignInvoiceError("금액이 바뀌었습니다. 창을 닫았다 다시 열어 확인해 주세요.", 409);
      }
      const anchorCampaignId = unitAnchorCampaignId(unit.memberIds);
      await tx.campaignInvoiceReviewAck.deleteMany({
        where: { campaignId: { in: unit.memberIds }, direction: unit.direction, NOT: { campaignId: anchorCampaignId } },
      });
      const ack = await tx.campaignInvoiceReviewAck.upsert({
        where: { campaignId_direction: { campaignId: anchorCampaignId, direction: unit.direction } },
        create: {
          campaignId: anchorCampaignId,
          direction: unit.direction,
          fingerprint: mismatch.fingerprint,
          acknowledgedBy: input.actor,
        },
        update: { fingerprint: mismatch.fingerprint, acknowledgedBy: input.actor, acknowledgedAt: new Date() },
      });
      await logActivity(
        tx,
        unit,
        `공급사 계산서 금액 차이를 확인했습니다(${AUTO_RECORD_REVIEW_LABEL[mismatch.kind]} · 기록 합계${won(mismatch.recordedTotal)} · 캠페인 전액${won(mismatch.expectedTotal)}).`,
        input.actor,
      );
      return toReviewAckDto(ack);
    });
  },

  /** 「확인 취소」 — 이 단위의 확인 기록을 걷어낸다. 지금 차이가 남아 있으면 「확인 필요」가 다시 뜬다. 없으면 아무것도 안 한다. */
  async revokeReviewAck(campaignId: string, input: { actor: string }) {
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const unit = await requireUnit(tx, campaignId);
      const removed = await tx.campaignInvoiceReviewAck.deleteMany({
        where: { campaignId: { in: unit.memberIds }, direction: unit.direction },
      });
      if (removed.count === 0) return null;
      await logActivity(tx, unit, "공급사 계산서 금액 차이 확인을 취소했습니다.", input.actor);
      return { removed: removed.count };
    });
  },

  /** 메일에서 찾은 계산서를 오너가 확인 — 이 단위의 그 달 계산서로 기록한다. */
  async confirmMailInvoice(campaignId: string, input: ConfirmMailInvoiceInput) {
    const prisma = getPrisma();
    return translateDuplicate(() => prisma.$transaction(async (tx) => {
      const unit = await requireUnit(tx, campaignId);
      const yearMonth = yearMonthOf(input.writtenDate);
      assertAcceptableMonth(unit, yearMonth);
      const recordedElsewhere = await tx.campaignInvoice.findFirst({
        where: { approvalNo: input.issueId, status: "RECORDED" },
        select: { campaignId: true },
      });
      if (recordedElsewhere) {
        throw new CampaignInvoiceError(
          unit.memberIds.includes(recordedElsewhere.campaignId)
            ? "이미 기록한 계산서입니다."
            : "이 계산서는 다른 캠페인에 이미 기록되어 있습니다.",
          409,
        );
      }
      const rowsBefore = (await loadUnitRows(tx, unit)).map(toInvoiceRowDto);
      await markLegacyDateKeptIfLeavingLegacyMode(tx, unit, rowsBefore);
      // 「이 메일이 아님」으로 뺐던 계산서를 다시 고른 경우 — 제외 행을 걷어낸다(같은 승인번호 유일 제약).
      await tx.campaignInvoice.deleteMany({
        where: { campaignId: { in: unit.memberIds }, approvalNo: input.issueId, status: "DISMISSED" },
      });
      const row = await tx.campaignInvoice.create({
        data: {
          campaignId,
          direction: unit.direction,
          yearMonth,
          status: "RECORDED",
          writtenAt: fromYmd(input.writtenDate),
          approvalNo: input.issueId,
          supplyAmount: input.supplyAmount,
          taxAmount: input.taxAmount,
          totalAmount: input.totalAmount,
          itemName: input.itemName,
          source: "MAIL",
          mailReceivedAt: input.mailReceivedAt ? new Date(input.mailReceivedAt) : null,
        },
      });
      await logActivity(tx, unit, `${formatInvoiceMonth(yearMonth)}분 공급사 계산서를 메일에서 확인해 기록했습니다(작성일 ${input.writtenDate}${won(input.totalAmount)}).`);
      await logFullAmountCompletion(tx, unit, rowsBefore);
      await rollupLegacyDate(tx, unit);
      return toInvoiceRowDto(row);
    }));
  },

  /**
   * **확인 없는 자동 기록**(T-242) — 크론이 `planAutoRecords` 로 고른 건만 들어온다. 오너 확인
   * (`confirmMailInvoice`)과 같은 행을 쓰되 출처는 `MAIL_AUTO` 이고, 감사 기록은 발행 자동 확정과
   * 같은 type(`TAX_INVOICE_AUTO_CONFIRM[_TOLERATED]`)으로 남겨 세무 보드 「자동 확정」 요약과 캠페인
   * 타임라인에 드러난다(조용히 흡수하지 않는다 — #303 선례).
   * 계획과 쓰기 사이에 그 달이 이미 채워졌거나(오너·다른 실행) 같은 계산서가 다른 곳에 기록됐으면
   * 아무것도 쓰지 않고 `null` 을 준다(멱등). ⛔ 기록을 지우거나 덮지 않는다.
   */
  async autoRecordMailInvoice(input: {
    campaignId: string;
    yearMonth: string;
    mail: ConfirmMailInvoiceInput;
    /** STATEMENT = 정산서 금액과 맞음 · FULL_AMOUNT = 계산서 합계가 캠페인 전액과 맞음(`AutoRecordOp.basis`) */
    basis: "STATEMENT" | "FULL_AMOUNT";
    expectedTotal: number;
    delta: number;
    /** 전액 판정이 여러 장의 합계로 맞았을 때 이 장의 순번·장수(`AutoRecordOp.split`) */
    split?: { index: number; count: number } | null;
  }): Promise<CampaignInvoiceRow | null> {
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const unit = await requireUnit(tx, input.campaignId);
      if (unit.direction !== "ISSUE") return null; // 수취는 언제나 오너 1클릭(오너 확정 2026-08-12)
      const yearMonth = yearMonthOf(input.mail.writtenDate);
      if (yearMonth !== input.yearMonth) return null;
      assertAcceptableMonth(unit, yearMonth);
      const rows = await loadUnitRows(tx, unit);
      if (isLegacyMode(unit, rows)) return null;
      const monthTaken = rows.some(
        (row) => row.yearMonth === yearMonth && (row.status === "RECORDED" || row.status === "WAIVED"),
      );
      if (monthTaken) return null;
      const recorded = await tx.campaignInvoice.findFirst({
        where: { approvalNo: input.mail.issueId, status: "RECORDED" },
        select: { id: true },
      });
      if (recorded) return null;
      if (rows.some((row) => row.approvalNo === input.mail.issueId)) return null; // 이 단위에서 「이 메일이 아님」

      const row = await tx.campaignInvoice.create({
        data: {
          campaignId: input.campaignId,
          direction: unit.direction,
          yearMonth,
          status: "RECORDED",
          writtenAt: fromYmd(input.mail.writtenDate),
          approvalNo: input.mail.issueId,
          supplyAmount: input.mail.supplyAmount,
          taxAmount: input.mail.taxAmount,
          totalAmount: input.mail.totalAmount,
          itemName: input.mail.itemName,
          source: "MAIL_AUTO",
          mailReceivedAt: input.mail.mailReceivedAt ? new Date(input.mail.mailReceivedAt) : null,
        },
      });
      const tolerated = input.delta !== 0;
      // 이 기록으로 계산서 없는 달이 닫혔으면 같은 문장에 붙인다(별도 SYSTEM 줄을 만들지 않는다 — M3).
      const completion = await resolveFullAmountCompletion(tx, unit, rows.map(toInvoiceRowDto));
      const split = input.split ?? null;
      const content =
        `메일 자동 기록: ${formatInvoiceMonth(yearMonth)}분 공급사 계산서를 기록했습니다` +
        `(작성일 ${input.mail.writtenDate}${won(input.mail.totalAmount)} · 승인번호 ${input.mail.issueId}` +
        (input.basis === "FULL_AMOUNT"
          ? split
            ? ` · 대조 근거 분할 ${split.count}장 중 ${split.index}번째, 합계가 캠페인 전액${won(input.expectedTotal)}과 일치(정산서 없음, 계산서 합계로 판단)`
            : ` · 대조 근거 캠페인 전액${won(input.expectedTotal)} 일치(정산서 없음, 계산서 합계로 판단)`
          : ` · 대조 근거 정산서 금액${won(input.expectedTotal)} 일치`) +
        (tolerated
          ? ` · ⚠️ ${input.basis === "FULL_AMOUNT" ? "캠페인 전액" : "정산서"}과 ${Math.abs(input.delta).toLocaleString("ko-KR")}원 차이를 허용오차로 흡수했습니다`
          : "") +
        ")" +
        (completion ? ` · ${describeFullAmountCompletion(completion)}` : "") +
        ".";
      for (const campaignId of unit.memberIds) {
        await tx.activityLog.create({
          data: {
            entityType: "CAMPAIGN",
            entityId: campaignId,
            type: tolerated ? TAX_INVOICE_AUTO_CONFIRM_TOLERATED_TYPE : TAX_INVOICE_AUTO_CONFIRM_TYPE,
            fieldName: "supplierInvoiceIssuedAt",
            previousValue: null,
            newValue: input.mail.writtenDate,
            content,
            actor: "SYSTEM",
          },
        });
      }
      await rollupLegacyDate(tx, unit);
      return toInvoiceRowDto(row);
    });
  },

  /**
   * 자동 기록 판정 입력 — 비어 있는 달이 있는 월정산 단위 전부(T-242). 레거시 모드 단위는 넣지 않는다.
   * `sinceDays` 보다 먼저 끝난 캠페인은 메일 조회 창 밖이라 볼 필요가 없다.
   */
  async loadAutoRecordUnits(db: Db, options: { sinceDays: number; now?: Date }): Promise<{
    units: AutoRecordUnit[];
    recordedIssueIds: Set<string>;
  }> {
    const now = options.now ?? new Date();
    const since = new Date(now.getTime() - options.sinceDays * 24 * 60 * 60 * 1000);
    const campaigns = await db.salesCampaign.findMany({
      where: {
        deal: { partner: { monthlySettlement: true } },
        status: { notIn: ["DROPPED", "PROPOSAL"] },
        endDate: { gte: since },
      },
      select: { id: true },
      orderBy: { id: "asc" },
    });
    const progress = await evaluateUnits(db, campaigns.map((c) => c.id), now);
    const units: AutoRecordUnit[] = [];
    const seenUnits = new Set<string>();
    for (const { id } of campaigns) {
      const summary = progress.get(id);
      // 열린 달이 없어도 기록한 합계가 어긋나는 단위는 넣는다 — 기록할 것은 없고 오너 확인 보고만(R0).
      // 오너가 그 차이를 「확인함」으로 봤으면 review 가 null 이라 여기서 빠진다(크론·봇이 더는 세지 않는다).
      if (!summary || (summary.openMonths.length === 0 && !summary.review)) continue;
      const unit = await loadInvoiceUnit(db, id, now);
      if (!unit) continue;
      const unitKey = unit.groupId ?? unit.campaignId;
      if (seenUnits.has(unitKey)) continue;
      seenUnits.add(unitKey);
      const rows = (await loadUnitRows(db, unit)).map(toInvoiceRowDto);
      const live = rows.filter((row) => row.status !== "DISMISSED");
      units.push({
        unitKey,
        anchorCampaignId: unitAnchorCampaignId(unit.memberIds),
        direction: unit.direction,
        counterpartBusinessNumber: unit.counterpartBusinessNumber,
        counterpartLabel: unit.counterpartLabel,
        openMonths: summary.openMonths,
        labels: unit.sellerLabels,
        dismissedIssueIds: rows
          .filter((row) => row.status === "DISMISSED" && row.approvalNo)
          .map((row) => row.approvalNo as string),
        expectedTotalAmount: unit.expectedTotalAmount,
        expectedFromManual: unit.expectedFromManual,
        recordedTotalAmount: sumRecordedInvoiceTotal(live),
        periodMonths: listYearMonths(unit.periodStart, unit.periodEnd),
        closedMonths: [...new Set(live.map((row) => row.yearMonth))],
        recordedMismatch: summary.review?.reason ?? null,
      });
    }
    const recorded = await db.campaignInvoice.findMany({
      where: { status: "RECORDED", approvalNo: { not: null } },
      select: { approvalNo: true },
    });
    return { units, recordedIssueIds: new Set(recorded.map((row) => row.approvalNo as string)) };
  },

  /** 메일에 없는 계산서를 직접 입력. 작성일은 필수다(오늘 날짜로 대신 찍지 않는다). */
  async recordManualInvoice(campaignId: string, input: ManualInvoiceInput) {
    const prisma = getPrisma();
    return translateDuplicate(() => prisma.$transaction(async (tx) => {
      const unit = await requireUnit(tx, campaignId);
      const yearMonth = yearMonthOf(input.writtenDate);
      assertAcceptableMonth(unit, yearMonth);
      const approvalNo = input.approvalNo?.trim() || null;
      const rowsBefore = (await loadUnitRows(tx, unit)).map(toInvoiceRowDto);
      if (approvalNo) {
        const duplicate = await tx.campaignInvoice.findFirst({
          where: { approvalNo, status: "RECORDED" },
          select: { id: true },
        });
        if (duplicate) throw new CampaignInvoiceError("같은 승인번호의 계산서가 이미 기록되어 있습니다.", 409);
        // 「이 메일이 아님」으로 뺐던 그 계산서를 직접 입력하는 경우 — 제외 기록을 걷어낸다(유일 제약).
        await tx.campaignInvoice.deleteMany({
          where: { campaignId: { in: unit.memberIds }, approvalNo, status: "DISMISSED" },
        });
      }
      await markLegacyDateKeptIfLeavingLegacyMode(tx, unit, rowsBefore);
      const row = await tx.campaignInvoice.create({
        data: {
          campaignId,
          direction: unit.direction,
          yearMonth,
          status: "RECORDED",
          writtenAt: fromYmd(input.writtenDate),
          approvalNo,
          totalAmount: input.totalAmount,
          source: "MANUAL",
          note: input.note?.trim() || null,
        },
      });
      await logActivity(tx, unit, `${formatInvoiceMonth(yearMonth)}분 공급사 계산서를 직접 입력했습니다(작성일 ${input.writtenDate}${won(input.totalAmount)}).`);
      await logFullAmountCompletion(tx, unit, rowsBefore);
      await rollupLegacyDate(tx, unit);
      return toInvoiceRowDto(row);
    }));
  },

  /** 「이 달은 계산서 없음」 — 그 달 줄은 지우지 않고 「없음」으로 남긴다(오너 결정 2026-10-08). */
  async waiveMonth(campaignId: string, yearMonth: string, note: string | null) {
    if (!isValidYearMonth(yearMonth)) throw new CampaignInvoiceError("달 형식이 올바르지 않습니다.", 400);
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const unit = await requireUnit(tx, campaignId);
      assertAcceptableMonth(unit, yearMonth);
      const existing = await tx.campaignInvoice.findFirst({
        where: {
          campaignId: { in: unit.memberIds },
          direction: unit.direction,
          yearMonth,
          status: { in: ["RECORDED", "WAIVED"] },
        },
        select: { status: true },
      });
      if (existing?.status === "RECORDED") {
        throw new CampaignInvoiceError("이 달에는 이미 기록한 계산서가 있습니다. 먼저 기록을 취소해 주세요.", 409);
      }
      if (existing?.status === "WAIVED") throw new CampaignInvoiceError("이미 「없음」으로 표시한 달입니다.", 409);
      await markLegacyDateKeptIfLeavingLegacyMode(tx, unit, (await loadUnitRows(tx, unit)).map(toInvoiceRowDto));
      const row = await tx.campaignInvoice.create({
        data: {
          campaignId,
          direction: unit.direction,
          yearMonth,
          status: "WAIVED",
          source: "MANUAL",
          note: note?.trim() || null,
        },
      });
      await logActivity(tx, unit, `${formatInvoiceMonth(yearMonth)}분은 공급사 계산서를 끊지 않는 달로 표시했습니다.`);
      await rollupLegacyDate(tx, unit);
      return toInvoiceRowDto(row);
    });
  },

  /** 「이 메일이 아님」 — 이 단위의 후보에서 그 계산서를 뺀다(다른 캠페인에는 계속 후보로 뜬다). */
  async dismissMailInvoice(campaignId: string, issueId: string, writtenDate: string) {
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const unit = await requireUnit(tx, campaignId);
      const yearMonth = yearMonthOf(writtenDate);
      const existing = await tx.campaignInvoice.findFirst({
        where: { campaignId: { in: unit.memberIds }, approvalNo: issueId },
        select: { id: true },
      });
      if (existing) return null;
      const row = await tx.campaignInvoice.create({
        data: { campaignId, direction: unit.direction, yearMonth, status: "DISMISSED", approvalNo: issueId, source: "MAIL" },
      });
      return toInvoiceRowDto(row);
    });
  },

  /**
   * 기록·「없음」·제외를 취소한다. 모든 달이 끝나 이 기능이 레거시 날짜를 채운 뒤 한 달을 취소하면,
   * 레거시 날짜가 **이 기능이 채운 값일 때만** 비운다(헤더 규칙의 유일한 예외) — 그러지 않으면
   * 한 달짜리 캠페인은 행이 0개가 되어 레거시 모드로 떨어지고 계산서 없이 완료가 통과된다.
   * 「이 기능이 채운 값」은 출처 표지로 가른다(`mayClearRolledUpLegacyDate`). ⛔ 종전 주석의 전제 「월정산 단위의
   * 그 날짜는 이 기능 말고는 쓸 수 없다」는 **틀렸다**(리뷰 2026-10-15 #3): 레거시 모드(날짜 있음·계산서 0장)에서는
   * 오너가 날짜를 직접 넣을 수 있고(`findLegacyDateWriteBlocker` 의 허용 칸), 그 날짜는 대개 실제 작성일이라 뒤에
   * 기록한 계산서의 작성일과 같다 — 값이 같다는 것만으로 비우면 오너의 날짜가 지워진다.
   * 종전처럼 「지금도 다 끝났는가」를 다시 묻지 않는 이유(M2): 전액이 바뀌어(매출 정정·판매 중 전환) 「한 번에
   * 끝」이 거짓이 됐어도 날짜는 남아 있는데, 그 상태에서 취소하면 그 판정은 null 이라 날짜를 못 비우고 레거시
   * 모드로 떨어진다. 비운 뒤에는 롤업을 한 번 더 돌린다 — 같은 달에 계산서가 더 남아 여전히 다 끝났으면 남은
   * 기록의 최신 작성일로 다시 채운다(비운 채 두면 단일 날짜 소비처가 끝난 단위를 「미완」으로 본다).
   */
  async revertRow(campaignId: string, rowId: string) {
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const unit = await requireUnit(tx, campaignId);
      const row = await tx.campaignInvoice.findFirst({
        where: { id: rowId, campaignId: { in: unit.memberIds } },
      });
      if (!row) throw new CampaignInvoiceError("취소할 기록을 찾을 수 없습니다.", 404);
      const rollupBefore = latestRecordedWrittenAt((await loadUnitRows(tx, unit)).map(toInvoiceRowDto));
      const legacyBefore = toYmd(unit.legacyDate);
      const clearLegacy =
        row.status !== "DISMISSED" &&
        legacyBefore !== null &&
        mayClearRolledUpLegacyDate({
          legacyDate: legacyBefore,
          latestMarker: await findLatestLegacyDateMarker(tx, unit),
          rollupBefore,
        });
      await tx.campaignInvoice.delete({ where: { id: row.id } });
      // 자동 기록을 오너가 취소했다 = 그 메일은 이 단위 것이 아니다. 지우기만 하면 다음 크론이 같은 조건으로
      // **같은 메일을 다시 기록**한다(코드 리뷰 2026-10-09) — 「이 메일이 아님」으로 남겨 후보·자동 판정에서 뺀다.
      // 오너가 그 메일을 직접 고르면 확인 경로가 이 표시를 걷어낸다(`confirmMailInvoice`).
      const autoRejected = row.source === "MAIL_AUTO" && row.approvalNo !== null;
      if (autoRejected) {
        await tx.campaignInvoice.create({
          data: {
            campaignId: row.campaignId,
            direction: row.direction,
            yearMonth: row.yearMonth,
            status: "DISMISSED",
            approvalNo: row.approvalNo,
            source: "MAIL_AUTO",
          },
        });
      }
      if (clearLegacy && legacyBefore !== null) {
        const where = { supplierInvoiceIssuedAt: fromYmd(legacyBefore) };
        const cleared = unit.groupId
          ? await tx.campaignGroup.updateMany({ where: { id: unit.groupId, ...where }, data: { supplierInvoiceIssuedAt: null } })
          : await tx.salesCampaign.updateMany({ where: { id: unit.campaignId, ...where }, data: { supplierInvoiceIssuedAt: null } });
        if (cleared.count > 0) {
          await writeLegacyDateMarker(tx, unit, {
            type: LEGACY_DATE_ROLLUP_LOG_TYPE,
            previousValue: legacyBefore,
            newValue: null,
            content: `기록 취소로 달이 다시 열려 자동으로 채웠던 계산서일(${legacyBefore})을 비웠습니다.`,
          });
          // 남은 기록만으로도 다 끝났으면 다시 채운다(그때 새 ROLLUP 표지가 남는다).
          await rollupLegacyDate(tx, { ...unit, legacyDate: null });
        }
      }
      if (row.status !== "DISMISSED") {
        await logActivity(
          tx,
          unit,
          row.status === "WAIVED"
            ? `${formatInvoiceMonth(row.yearMonth)}분 「계산서 없음」 표시를 취소했습니다.`
            : autoRejected
              ? `${formatInvoiceMonth(row.yearMonth)}분 공급사 계산서 자동 기록을 취소했습니다. 같은 메일은 이 캠페인에 다시 자동 기록하지 않습니다.`
              : `${formatInvoiceMonth(row.yearMonth)}분 공급사 계산서 기록을 취소했습니다.`,
        );
      }
      return toInvoiceRowDto(row);
    });
  },

  /**
   * 완료 게이트 — 이 캠페인을 지금 정산 완료로 바꾸면 안 되는가. 막히면 오너에게 보일 문구를 준다.
   * 월정산이 아닌 거래처·레거시 모드면 언제나 통과(기존 동작 그대로).
   */
  async findCompletionBlocker(db: Db, campaignId: string): Promise<string | null> {
    const blocked = await this.findCompletionBlockers(db, [campaignId]);
    return blocked.get(campaignId) ?? null;
  },

  /**
   * 단일 날짜 쓰기 게이트(T-248) — 캠페인 수정이 공급사 계산서 날짜(레거시 날짜)를 **바꾸려 할 때**
   * 막아야 하는가. 막히면 오너에게 보일 문구를 준다. 호출부는 값이 실제로 바뀔 때만 부른다.
   *
   * 왜: 계산서 0장인 단위에 날짜가 찍히면 레거시 모드로 떨어져 달별 기록 없이 완료 게이트를 통과하고,
   * 계산서가 있는 단위의 날짜는 이 서비스의 롤업 값이라(`rollupLegacyDate`·`revertRow`) 손으로 바꾸면
   * 「취소」가 그 값을 알아보지 못한다. 체크리스트 경로가 같은 이유로 이미 거절한다(T-244).
   * 허용은 레거시 모드(날짜 있음·계산서 0장)뿐이다 — 그 단위는 화면이 옛 단일 날짜 칸을 그대로 그려
   * (`campaign-invoice-slot.tsx` 의 `legacyFallback`) 그 칸이 오기 정정 통로이자, **비우기가 달별 모드로
   * 옮기는 유일한 출구**다. 비우면 완료 게이트가 다시 걸리므로 우회가 아니라 엄격해지는 방향이다.
   */
  async findLegacyDateWriteBlocker(db: Db, campaignId: string): Promise<string | null> {
    const unit = await loadInvoiceUnit(db, campaignId);
    if (!unit || isLegacyMode(unit, await loadUnitRows(db, unit))) return null;
    return MONTHLY_INVOICE_MANAGED_MESSAGE;
  },

  /**
   * 자동 전이 게이트 — 입금·지급 플래그가 부른 「정산 완료」 자동 전이를 계산서가 막으면 상태 전이만
   * 보류한다(플래그는 호출부가 그대로 저장). 세 경로(캠페인 PATCH · 정산 토글 · 어시스턴트 확정)가
   * 이 한 함수를 지나야 「보류」의 모양이 갈라지지 않는다.
   */
  async gateAutoCompletion(
    db: Db,
    campaignId: string,
    previousStatus: string,
    autoStatus: string | null | undefined,
  ): Promise<{ status: string | undefined; blockedReason: string | null }> {
    if (autoStatus !== "COMPLETED" || previousStatus === "COMPLETED") {
      return { status: autoStatus ?? undefined, blockedReason: null };
    }
    const blockedReason = await this.findCompletionBlocker(db, campaignId);
    return { status: blockedReason ? undefined : autoStatus, blockedReason };
  },

  /**
   * 여러 캠페인(조합 캠페인 형제) 판정 — 막힌 캠페인 id → 문구. 그룹은 계산서를 공유하므로
   * 멤버 전원이 같은 답을 받는다(전부 막히거나 전부 통과).
   * ⛔ 달이 0개인 단위는 없다(`listYearMonths` 가 최소 1달) — 「줄 0개 = 통과」 같은 공허 판정 금지.
   */
  async findCompletionBlockers(db: Db, campaignIds: readonly string[]): Promise<Map<string, string>> {
    const blocked = new Map<string, string>();
    for (const [campaignId, progress] of await evaluateUnits(db, campaignIds)) {
      if (progress.openMonths.length > 0) blocked.set(campaignId, buildInvoiceIncompleteMessage(progress.openMonths));
    }
    return blocked;
  },

  /**
   * 달별 기록 진행(n/m) — 세무 보드가 월정산 공급사 행을 「끝」으로 볼지 「조회 n/m」으로 그릴지
   * 정한다(T-244). 완료 게이트와 **같은 판정**(`evaluateUnits`)이다 — 둘이 갈라지면 보드에서
   * 사라진 캠페인의 정산 완료가 막히거나 그 반대가 된다.
   * 월정산이 아니거나 레거시 모드인 캠페인은 결과에 없다(그 캠페인은 단일 날짜가 정본).
   */
  async loadInvoiceProgress(db: Db, campaignIds: readonly string[]): Promise<Map<string, InvoiceProgress>> {
    return evaluateUnits(db, campaignIds);
  },
};

/**
 * 캠페인별 달별 기록 요약. 그룹은 계산서를 공유하므로 멤버 전원이 같은 값을 받는다.
 * 월정산이 아닌 캠페인·레거시 모드 단위는 넣지 않는다(기존 단일 날짜 동작 그대로).
 * ⛔ 달이 0개인 단위는 없다(`listYearMonths` 가 최소 1달) — 「줄 0개 = 끝」 같은 공허 판정 금지.
 *
 * 세무 보드가 열릴 때마다 정산 단계의 월정산 캠페인 전부를 본다 — 캠페인마다 조회하면 쌓이는
 * 만큼 느려지므로 **조회 4번**(대상·그룹 멤버·계산서 행·확인 기록)으로 묶는다(코드 리뷰 2026-10-09 · 확인 기록은
 * 2026-10-15). 2026-10-14 부터 대상·그룹 멤버 조회가 전액 계산 입력(`UNIT_MONEY_SELECT` — 매출·영업수익·부가 항목·
 * 거래처·상태)까지 함께 읽는다 — 행당 폭만 늘었다. 전액(`unitExpectedTotal`)과 어긋남(`review`)이 여기서
 * 나오므로 세무 보드·완료 게이트·크론이 같은 값을 본다.
 * 단위 판정 규칙은 `loadInvoiceUnit`·`isLegacyMode`·`isUnitMature` 와 같다 — 여기서 규칙을 바꾸면 그쪽도 바꿀 것.
 */
async function evaluateUnits(db: Db, campaignIds: readonly string[], now: Date = new Date()): Promise<Map<string, InvoiceProgress>> {
  const result = new Map<string, InvoiceProgress>();
  if (campaignIds.length === 0) return result;
  const targets = await db.salesCampaign.findMany({
    where: { id: { in: [...campaignIds] }, deal: { partner: { monthlySettlement: true } } },
    select: {
      id: true,
      groupId: true,
      startDate: true,
      supplierInvoiceIssuedAt: true,
      group: { select: { supplierInvoiceIssuedAt: true } },
      ...UNIT_MONEY_SELECT,
    },
  });
  if (targets.length === 0) return result;

  const groupIds = [...new Set(targets.map((t) => t.groupId).filter((id): id is string => id !== null))];
  const groupMembers = groupIds.length
    ? await db.salesCampaign.findMany({
        where: { groupId: { in: groupIds } },
        select: { id: true, groupId: true, startDate: true, ...UNIT_MONEY_SELECT },
      })
    : [];

  type Member = UnitMoneyRecord & { id: string; startDate: Date; endDate: Date };
  const membersByUnit = new Map<string, Member[]>();
  for (const member of groupMembers) {
    const list = membersByUnit.get(member.groupId as string) ?? [];
    list.push(member);
    membersByUnit.set(member.groupId as string, list);
  }
  for (const target of targets) if (!target.groupId) membersByUnit.set(target.id, [target]);

  const allMemberIds = [...membersByUnit.values()].flat().map((m) => m.id);
  const rows = await db.campaignInvoice.findMany({
    where: { campaignId: { in: allMemberIds } },
    orderBy: [{ yearMonth: "asc" }, { createdAt: "asc" }],
  });
  // 오너의 「확인함」 — 지문만 읽는다. ⚠️ 봇 워커 롤은 이 표의 id·campaignId·direction·fingerprint 칸만 열려
  // 있다(마이그레이션 20261015120000) — 누가(acknowledgedBy) 같은 칸을 여기 select 에 넣으면 봇 조회가 권한 오류로 죽는다.
  const acks = await db.campaignInvoiceReviewAck.findMany({
    where: { campaignId: { in: allMemberIds } },
    select: { campaignId: true, direction: true, fingerprint: true },
  });

  const byUnitKey = new Map<string, InvoiceProgress | null>();
  for (const target of targets) {
    const unitKey = target.groupId ?? target.id;
    if (!byUnitKey.has(unitKey)) {
      const members = membersByUnit.get(unitKey) ?? [target];
      const memberIds = new Set(members.map((m) => m.id));
      const direction = resolveSupplierInvoiceDirection(target.salesChannel);
      const unitRows = rows.filter((row) => memberIds.has(row.campaignId) && row.direction === direction);
      const unitAcks = acks.filter((ack) => memberIds.has(ack.campaignId) && ack.direction === direction);
      // CG-1: 그룹 소속이면 그룹 값이 정본이다.
      const legacyDate = target.groupId ? (target.group?.supplierInvoiceIssuedAt ?? null) : target.supplierInvoiceIssuedAt;
      const legacy = legacyDate !== null && !unitRows.some((row) => row.status !== "DISMISSED");
      byUnitKey.set(
        unitKey,
        legacy
          ? null
          : summarizeInvoiceRows({
              // 그룹 기간은 멤버 기간의 포락선이다(그룹 스칼라 복사본은 정본이 아니다).
              periodStart: new Date(Math.min(...members.map((m) => m.startDate.getTime()))),
              periodEnd: new Date(Math.max(...members.map((m) => m.endDate.getTime()))),
              rows: unitRows.map(toInvoiceRowDto),
              expectedTotalAmount: unitExpectedTotal(members, target.groupId !== null, now)?.totalAmount ?? null,
              reviewAcks: unitAcks,
            }),
      );
    }
    const progress = byUnitKey.get(unitKey);
    if (progress) result.set(target.id, progress);
  }
  return result;
}
