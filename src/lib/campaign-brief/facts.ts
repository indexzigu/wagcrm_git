/**
 * 브리핑·회고 한 통에 담을 사실을 DB 에서 모은다(읽기 전용).
 *
 * 한 통의 단위(unit) = 조합 캠페인이면 그 멤버들, 아니면 캠페인 하나. 지난 판매도 같은 단위로 접는다
 * (조합 = 1건, `campaign-group-count.ts` 와 같은 취지).
 *
 * 멤버들은 주문 캠페인 하나를 함께 쓰는 일이 흔하다 — 주문 건수·유입은 주문 캠페인 id 로 중복을 없애고 센다.
 */
import type { Prisma } from "@prisma/client";
import type { AppPrismaClient } from "@/lib/prisma-client";
import { isCampaignPeriodUnset } from "@/lib/campaign-period";
import { pickConfirmedTargetLink, resolveCampaignLinkSurface } from "@/lib/campaign-link-surface";
import { displayLabel } from "@/lib/display-label";
import { endOfKstDayMs, startOfKstDayMs } from "@/lib/order-converter/sale-window";
import { salesChannelLabels, type SalesChannel } from "@/lib/crm-types";
import { sellerDisplayName } from "@/lib/seller-display-name";
import { resolveSettlementFlagSnapshot } from "@/lib/settlement-flag-snapshot";
import { foldByGroup } from "@/lib/settlement-stage";
import { buildShortUrl } from "@/lib/short-link";
import { parseStoredJson } from "@/lib/stored-json";
import type { BriefFacts, PastRun, RetroFacts, RetroInflow } from "./message";

/** 회고가 남기는 메모의 작성자 — 사람이 쓴 메모와 가르는 기준이다. */
export const RETRO_NOTE_ACTOR = "campaign-retro";

/** 판매가 끝난 뒤의 상태. */
export const ENDED_STATUSES = ["CLOSED", "SETTLEMENT_WAIT", "SETTLEMENT_IN_PROGRESS", "COMPLETED"];

const SETTLING_STATUSES = new Set(["SETTLEMENT_WAIT", "SETTLEMENT_IN_PROGRESS", "COMPLETED"]);

/** 멤버 순서 — 첫 멤버가 제목(「○○ 외 N건」)을 정하므로 자동 알림과 봇 조회가 함께 쓴다. */
export const MEMBER_ORDER = {
  brief: [{ createdAt: "asc" }, { id: "asc" }],
  retro: [{ endDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
} satisfies Record<string, Prisma.SalesCampaignOrderByWithRelationInput[]>;

const MAX_PAST_RUNS = 3;
const MAX_OTHER_RUNS = 2;
const MAX_PAST_NOTES = 2;
/** 묶음 멤버마다 같은 메모가 남아 있어 넉넉히 읽고 접는다. */
const PAST_NOTE_ROWS_LIMIT = 30;
/** 정산 정리 메모의 머리말 — 송장번호 같은 회계 내용이라 판매 브리핑에 싣지 않는다. */
const SETTLEMENT_NOTE_PREFIX = "[정산";
const MAX_INFLOW_PATHS = 2;
/** 접기 전에 읽는 지난 캠페인 수 — 조합 하나가 여러 행이라 넉넉히 읽는다. */
const PAST_ROWS_LIMIT = 60;
/** 문의 수집은 주 1회(월요일)다 — 종료 뒤 이만큼 지나야 그 기간 문의가 다 들어왔다고 본다. */
const QNA_COLLECT_LAG_MS = 8 * 86_400_000;

export const UNIT_MEMBER_SELECT = {
  id: true,
  dealId: true,
  sellerId: true,
  groupId: true,
  startDate: true,
  endDate: true,
  periodPlaceholderAt: true,
  salesChannel: true,
  status: true,
  actualSales: true,
  quantity: true,
  roundNumber: true,
  baseNaverLink: true,
  generatedTrackingLink: true,
  orderCampaignId: true,
  isDepositReceived: true,
  isPayoutCompleted: true,
  isSupplierPayoutCompleted: true,
  createdAt: true,
  deal: { select: { dealName: true } },
  seller: { select: { name: true, alias: true } },
  group: { select: { isDepositReceived: true, isPayoutCompleted: true, isSupplierPayoutCompleted: true } },
  orderCampaign: { select: { id: true, isActive: true } },
  trackedLinks: { where: { isActive: true }, select: { code: true } },
} satisfies Prisma.SalesCampaignSelect;

export type UnitMember = Prisma.SalesCampaignGetPayload<{ select: typeof UNIT_MEMBER_SELECT }>;

const PAST_SELECT = {
  id: true,
  dealId: true,
  groupId: true,
  startDate: true,
  endDate: true,
  actualSales: true,
  quantity: true,
  roundNumber: true,
  deal: { select: { dealName: true } },
  seller: { select: { name: true, alias: true } },
} satisfies Prisma.SalesCampaignSelect;

type PastRow = Prisma.SalesCampaignGetPayload<{ select: typeof PAST_SELECT }>;
type FoldedRun = PastRun & { campaignIds: string[] };

const unique = <T>(values: T[]): T[] => [...new Set(values)];

/** 매출·수량이 기록됐는가. 캠페인은 두 값이 0 으로 태어나므로(등록 폼 기본값) 0 은 「0원」이 아니라 「미입력」이다. */
export const isRecorded = (value: { toString(): string } | null): boolean => Number(value ?? 0) > 0;

/**
 * 회고를 쓸 만큼 결과가 기록됐는가 — 전원이 판매를 끝냈고,
 *  · 자사몰: 매출이 있고, 주문 마감 처리를 했거나 정산 단계로 넘어갔다. 매출은 판매 중에도 동기화로 채워지므로
 *    매출만으로는 「끝난 값」이라 볼 수 없고, 주문 마감을 건너뛰고 정산하는 캠페인도 있어 둘 중 하나로 본다.
 *    주문 캠페인이 연결되지 않은 자사몰은 주문 마감을 알 길이 없어 정산 단계를 기다린다.
 *  · 그 밖: 멤버 전원의 매출이 기록됐거나, 입금이 확인됐거나(조합은 묶음의 입금 표시가 정본), 일부라도 매출이
 *    있는 채 정산 단계로 넘어갔다. 매출은 멤버마다 따로 입력하므로 하나만 보고 보내면 부분합이 굳는다.
 */
export function isRetroReady(members: UnitMember[]): boolean {
  if (!members.every((member) => ENDED_STATUSES.includes(member.status))) return false;
  const hasSales = members.some((member) => isRecorded(member.actualSales));
  const settling = members.some((member) => SETTLING_STATUSES.has(member.status));
  if (members.every((member) => member.salesChannel.startsWith("OWN_MALL"))) {
    const ordersClosed = members.every((member) => member.orderCampaign?.isActive === false);
    return hasSales && (ordersClosed || settling);
  }
  return (
    members.every((member) => isRecorded(member.actualSales)) ||
    (hasSales && settling) ||
    members.some((member) => resolveSettlementFlagSnapshot(member, member.group).isDepositReceived)
  );
}

/** 기록된 것만 더한다. 하나도 없으면 null. */
function sumRecorded(values: ({ toString(): string } | null)[]): number | null {
  const recorded = values.filter(isRecorded);
  return recorded.length === 0 ? null : recorded.reduce<number>((sum, value) => sum + Number(value), 0);
}

/** 단위의 매출·수량. 매출만 있고 수량이 빈 멤버가 있으면 수량 합은 일부라 버린다. */
function salesTotals(rows: { actualSales: { toString(): string } | null; quantity: number | null }[]) {
  const sold = rows.filter((row) => isRecorded(row.actualSales));
  return {
    sales: sumRecorded(rows.map((row) => row.actualSales)),
    quantity: sold.some((row) => !isRecorded(row.quantity)) ? null : sumRecorded(rows.map((row) => row.quantity)),
    salesMissing: rows.length - sold.length,
  };
}

function dealTitleOf(rows: { dealId: string; deal: { dealName: string } }[]): string {
  const names = new Map(rows.map((row) => [row.dealId, row.deal.dealName]));
  const [first] = names.values();
  return names.size > 1 ? `${first} 외 ${names.size - 1}건` : first;
}

function commonRound(rows: { roundNumber: number | null }[]): number | null {
  const rounds = unique(rows.map((row) => row.roundNumber));
  return rounds.length === 1 ? rounds[0] : null;
}

function spanOf(rows: { startDate: Date; endDate: Date }[]) {
  return {
    startDate: new Date(Math.min(...rows.map((row) => row.startDate.getTime()))),
    endDate: new Date(Math.max(...rows.map((row) => row.endDate.getTime()))),
  };
}

function foldPastRuns(rows: PastRow[]): FoldedRun[] {
  return foldByGroup(rows).map((unit) => ({
    ...spanOf(unit),
    roundNumber: commonRound(unit),
    sellerName: sellerDisplayName(unit[0].seller),
    dealTitle: dealTitleOf(unit),
    dealIds: unique(unit.map((row) => row.dealId)),
    ...salesTotals(unit),
    campaignIds: unit.map((row) => row.id),
  }));
}

/** 이 단위의 기간. 날짜가 정해지지 않은 멤버가 있으면 null. */
function unitPeriod(members: UnitMember[]) {
  return members.some(isCampaignPeriodUnset) ? null : spanOf(members);
}

async function loadPastRuns(
  prisma: AppPrismaClient,
  members: UnitMember[],
  now: Date,
  scope: Prisma.SalesCampaignWhereInput,
): Promise<FoldedRun[]> {
  const period = unitPeriod(members);
  const groupIds = unique(members.flatMap((member) => (member.groupId ? [member.groupId] : [])));
  const rows = await prisma.salesCampaign.findMany({
    where: {
      ...scope,
      status: { in: ENDED_STATUSES },
      id: { notIn: members.map((member) => member.id) },
      // `notIn` 은 null 행을 함께 떨어뜨리므로 묶음 없는 캠페인을 따로 살린다.
      OR: [{ groupId: null }, { groupId: { notIn: groupIds } }],
      // `now` 도 함께 본다 — 시작일이 미래인데 마감 상태로 남은 행(날짜 오입력)은 지난 판매가 아니다.
      startDate: { lt: period && period.startDate < now ? period.startDate : now },
    },
    select: PAST_SELECT,
    orderBy: [{ startDate: "desc" }, { id: "asc" }],
    take: PAST_ROWS_LIMIT,
  });
  return foldPastRuns(rows);
}

function commonFacts(members: UnitMember[], now: Date) {
  return {
    sellerName: sellerDisplayName(members[0].seller),
    dealTitle: dealTitleOf(members),
    roundNumber: commonRound(members),
    period: unitPeriod(members),
    channelLabel: displayLabel(salesChannelLabels, members[0].salesChannel),
    now,
  };
}

/**
 * 유입을 잴 주소가 준비됐는가. 자사 네이버는 `nt_*` 가 붙은 확정 주소, 그 밖은 단축링크다
 * (`resolveCampaignLinkSurface`). 단축링크는 채널과 무관하게 클릭이 남으므로 자사 네이버에서도 준비로 친다.
 * ⛔ 주소 칸이 비었는지로 판정하지 말 것 — 캠페인은 자리표시자 주소로 태어난다.
 */
function hasMeasuringLink(member: UnitMember): boolean {
  if (member.trackedLinks.length > 0) return true;
  if (resolveCampaignLinkSurface(member.salesChannel as SalesChannel).surface !== "NAVER_PARAMS") return false;
  const target = pickConfirmedTargetLink(member);
  return target !== null && /[?&]nt_/.test(target);
}

export async function loadBriefFacts(prisma: AppPrismaClient, members: UnitMember[], now: Date): Promise<BriefFacts> {
  const sellerId = members[0].sellerId;
  const dealIds = unique(members.map((member) => member.dealId));
  const [sameDealSeller, otherSellers] = await Promise.all([
    loadPastRuns(prisma, members, now, { sellerId, dealId: { in: dealIds } }),
    loadPastRuns(prisma, members, now, { sellerId: { not: sellerId }, dealId: { in: dealIds } }),
  ]);
  const recent = sameDealSeller.slice(0, MAX_PAST_RUNS);
  const [otherDeals, notes] = await Promise.all([
    recent.length === 0 ? loadPastRuns(prisma, members, now, { sellerId }) : [],
    recent.length === 0
      ? []
      : prisma.campaignNote.findMany({
          where: { campaignId: { in: recent.flatMap((run) => run.campaignIds) }, actor: { not: RETRO_NOTE_ACTOR } },
          orderBy: { createdAt: "desc" },
          take: PAST_NOTE_ROWS_LIMIT,
          select: { content: true },
        }),
  ]);
  return {
    ...commonFacts(members, now),
    sameDealSeller: recent,
    otherSellers: otherSellers.slice(0, MAX_OTHER_RUNS),
    otherDeals: otherDeals.slice(0, MAX_OTHER_RUNS),
    pastNotes: unique(notes.map((note) => note.content.trim()))
      .filter((content) => content !== "" && !content.startsWith(SETTLEMENT_NOTE_PREFIX))
      .slice(0, MAX_PAST_NOTES),
    link: {
      ready: members.filter(hasMeasuringLink).length,
      total: members.length,
      urls: unique(members.flatMap((member) => member.trackedLinks.map((link) => buildShortUrl(link.code)))),
    },
  };
}

type StoredInsights = { inflow?: { path?: string; orders?: number }[] };

/**
 * 주문 마감 때 얼려 둔 집계. 이 단위 밖의 캠페인과 함께 쓰는 주문 캠페인이면 나눌 수 없어 버리고, 주문 캠페인이
 * 없는 멤버가 섞였으면 일부 건수라 버린다.
 */
async function loadOrderFigures(prisma: AppPrismaClient, members: UnitMember[]) {
  const ids = unique(members.flatMap((member) => (member.orderCampaignId ? [member.orderCampaignId] : [])));
  if (ids.length === 0 || members.some((member) => !member.orderCampaignId)) return { orders: null, paths: [] };
  const rows = await prisma.orderCampaign.findMany({
    where: { id: { in: ids } },
    select: {
      isActive: true,
      cachedDistinctOrderCount: true,
      cachedInsights: true,
      salesCampaigns: { where: { status: { not: "DROPPED" } }, select: { id: true } },
    },
  });
  const memberIds = new Set(members.map((member) => member.id));
  // 집계가 0 이면 「주문 0건」과 「집계 전」을 가를 수 없다. 하나라도 그러면 합이 일부일 수 있어 모르는 것으로 둔다.
  const usable = rows.every(
    (row) =>
      !row.isActive &&
      isRecorded(row.cachedDistinctOrderCount) &&
      row.salesCampaigns.every(({ id }) => memberIds.has(id)),
  );
  if (!usable) return { orders: null, paths: [] };
  const orders = rows.reduce((sum, row) => sum + (row.cachedDistinctOrderCount ?? 0), 0);
  const byPath = new Map<string, number>();
  for (const row of rows) {
    for (const entry of parseStoredJson<StoredInsights>(row.cachedInsights)?.inflow ?? []) {
      if (entry.path && entry.orders) byPath.set(entry.path, (byPath.get(entry.path) ?? 0) + entry.orders);
    }
  }
  const paths = [...byPath]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_INFLOW_PATHS)
    .map(([path, count]) => ({ path, ratio: (count / orders) * 100 }));
  return { orders, paths };
}

export async function loadRetroFacts(prisma: AppPrismaClient, members: UnitMember[], now: Date): Promise<RetroFacts> {
  const ids = members.map((member) => member.id);
  const dealIds = unique(members.map((member) => member.dealId));
  const common = commonFacts(members, now);
  const { period } = common;
  // 문의 수집은 자사 네이버 스토어만 한다. 종료 직후에는 아직 안 들어온 문의를 「0건」으로 적지 않는다.
  const countsInquiries =
    period !== null &&
    members.every((member) => member.salesChannel === "OWN_MALL_NAVER") &&
    now.getTime() - period.endDate.getTime() >= QNA_COLLECT_LAG_MS;

  const [past, orderFigures, links, posts, inquiries, humanNotes] = await Promise.all([
    loadPastRuns(prisma, members, now, { sellerId: members[0].sellerId, dealId: { in: dealIds } }),
    loadOrderFigures(prisma, members),
    // 비활성·만료된 주소도 판매 기간의 클릭을 갖고 있다 — 활성 여부로 거르지 않는다.
    prisma.trackedLink.findMany({ where: { salesCampaignId: { in: ids } }, select: { code: true } }),
    prisma.asset.findMany({
      where: { campaignId: { in: ids }, provider: "EXTERNAL_LINK", externalUrl: { not: null }, archivedAt: null },
      select: { externalUrl: true },
    }),
    countsInquiries
      ? prisma.productQna.count({
          where: {
            dealId: { in: dealIds },
            // 캠페인 날짜는 UTC 0시로 저장돼 그대로 쓰면 9시간 밀린다 — KST 하루로 넓힌다.
            createDate: {
              gte: new Date(startOfKstDayMs(period.startDate.getTime())),
              lte: new Date(endOfKstDayMs(period.endDate.getTime())),
            },
          },
        })
      : null,
    prisma.campaignNote.count({ where: { campaignId: { in: ids }, actor: { not: RETRO_NOTE_ACTOR } } }),
  ]);

  let inflow: RetroInflow = { kind: "unmeasured" };
  if (orderFigures.paths.length > 0) {
    inflow = { kind: "paths", top: orderFigures.paths };
  } else if (links.length > 0) {
    const clicks = await prisma.linkClick.count({
      where: { code: { in: links.map((link) => link.code) }, isBot: false },
    });
    inflow = { kind: "clicks", clicks };
  }

  return {
    ...common,
    dealIds,
    provisional: !isRetroReady(members),
    ...salesTotals(members),
    orders: orderFigures.orders,
    previous: past[0] ?? null,
    inflow,
    posts: unique(posts.map((post) => post.externalUrl)).length,
    inquiries,
    humanNotes,
  };
}
