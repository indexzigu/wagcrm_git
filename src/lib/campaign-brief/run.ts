/**
 * 캠페인 브리핑·회고 한 회차 — 크론 `campaign-brief` 가 부른다.
 *
 * 등록 경로가 여러 곳(단건·일괄·복제·영업 전환·모바일)이라 등록 지점마다 붙이지 않고, 아직 안 보낸 캠페인을
 * 훑는다. 보냈다는 표시는 `CampaignActivity`(action = 아래 두 값)다 — 메모는 지울 수 있어 표시로 쓰지 않는다.
 *
 * 순서는 「슬랙 발송 → 표시(회고는 메모도) 저장」이다. 발송에 실패하면 아무것도 남기지 않아 다음 회차가 다시
 * 시도한다. 발송 직후 저장이 실패하면 같은 알림이 한 번 더 갈 수 있다(놓치는 쪽보다 낫다).
 */
import { getPrisma } from "@/lib/prisma";
import { isRemoteDatabaseUrl } from "@/lib/prisma-client";
import { resolveSettlementFlagSnapshot } from "@/lib/settlement-flag-snapshot";
import { foldByGroup } from "@/lib/settlement-stage";
import { postSlackNotification, type SlackNotifyResult } from "@/lib/slack-notify";
import {
  ENDED_STATUSES,
  RETRO_NOTE_ACTOR,
  UNIT_MEMBER_SELECT,
  isRecorded,
  loadBriefFacts,
  loadRetroFacts,
  type UnitMember,
} from "./facts";
import { buildBriefMessage, buildRetroMessage, toNoteText, toSlackText } from "./message";

export const BRIEF_ACTION = "CAMPAIGN_BRIEF_SENT";
export const RETRO_ACTION = "CAMPAIGN_RETRO_SENT";

/** 이 날 이후에 끝난 캠페인부터 회고를 보낸다 — 도입 전 캠페인이 한꺼번에 쏟아지지 않게 하는 고정 시작점. */
export const RETRO_ENDED_SINCE = new Date("2026-12-10T00:00:00Z");
/** 등록 직후 이만큼은 기다린다 — 함께 등록하는 조합 멤버가 두 통으로 갈리지 않고, 주소를 만들 틈도 준다. */
export const BRIEF_SETTLE_MS = 30 * 60_000;
/** 이보다 오래된 캠페인은 브리핑하지 않는다(도입 첫 회차·긴 중단 뒤의 폭주 방지). */
export const BRIEF_MAX_AGE_MS = 7 * 86_400_000;
export const MAX_SENDS_PER_KIND = 10;
/** 새 발송을 시작하는 시한 — 잠금 트랜잭션 제한보다 충분히 짧아야 한다. */
const RUN_BUDGET_MS = 50_000;
const LOCK_TX_TIMEOUT_MS = 120_000;
/** 자문 잠금 키 — 정산 자동 실행기(7301)·캘린더 수집(7302)과 겹치지 않는 고정 쌍. */
const LOCK_KEY_CLASS = 7_303;
const LOCK_KEY_OBJECT = 1;

const PRE_END_STATUSES = ["PROPOSAL", "PREPARATION", "ACTIVE"];
const SETTLING_STATUSES = new Set(["SETTLEMENT_WAIT", "SETTLEMENT_IN_PROGRESS", "COMPLETED"]);

export type CampaignBriefSummary = {
  busy: boolean;
  briefSent: number;
  retroSent: number;
  errors: number;
  /** 상한·시한 때문에 다음 회차로 넘긴 수. */
  droppedByCap: number;
  /** 보냈지만 표시를 저장하지 못해 멈췄다 — 다음 회차가 같은 알림을 다시 보낸다. */
  markFailed: boolean;
  /** 마지막 실패 사유(코드). 셀러·상품 이름을 싣지 않는다. */
  lastError: string | null;
};

const EMPTY_SUMMARY: CampaignBriefSummary = {
  busy: false,
  briefSent: 0,
  retroSent: 0,
  errors: 0,
  droppedByCap: 0,
  markFailed: false,
  lastError: null,
};

type Deps = { now?: Date; post?: (text: string) => Promise<SlackNotifyResult> };
type Kind = "brief" | "retro";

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

async function findBriefUnits(now: Date): Promise<UnitMember[][]> {
  const rows = await getPrisma().salesCampaign.findMany({
    where: {
      createdAt: { gte: new Date(now.getTime() - BRIEF_MAX_AGE_MS) },
      status: { in: PRE_END_STATUSES },
      activities: { none: { action: BRIEF_ACTION } },
    },
    select: UNIT_MEMBER_SELECT,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  // 조합은 마지막에 등록된 멤버까지 기다린다 — 행마다 거르면 등록이 30분 경계에 걸친 조합이 두 통으로 갈린다.
  const settledBefore = now.getTime() - BRIEF_SETTLE_MS;
  return foldByGroup(rows).filter((unit) => unit.every((member) => member.createdAt.getTime() <= settledBefore));
}

async function findRetroUnits(): Promise<UnitMember[][]> {
  const prisma = getPrisma();
  const candidates = await prisma.salesCampaign.findMany({
    where: {
      endDate: { gte: RETRO_ENDED_SINCE },
      status: { in: ENDED_STATUSES },
      activities: { none: { action: RETRO_ACTION } },
    },
    select: { id: true, groupId: true },
  });
  if (candidates.length === 0) return [];
  // 조합은 아직 판매 중인 멤버까지 함께 봐야 「전원 종료」를 판정할 수 있다.
  const groupIds = [...new Set(candidates.flatMap(({ groupId }) => (groupId ? [groupId] : [])))];
  const rows = await prisma.salesCampaign.findMany({
    where: {
      status: { not: "DROPPED" },
      activities: { none: { action: RETRO_ACTION } },
      OR: [{ id: { in: candidates.map(({ id }) => id) } }, { groupId: { in: groupIds } }],
    },
    select: UNIT_MEMBER_SELECT,
    orderBy: [{ endDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
  return foldByGroup(rows).filter(isRetroReady);
}

function campaignUrl(campaignId: string): string {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
  return `${base}/pipeline?campaignId=${campaignId}`;
}

/** 슬랙에는 나갔는데 「보냄」 표시를 저장하지 못했다 — 계속 보내면 표시 없는 발송만 쌓이므로 회차를 멈춘다. */
class MarkFailedError extends Error {
  constructor(cause: unknown) {
    super("발송 표시 저장 실패", { cause });
  }
}

async function sendUnit(kind: Kind, members: UnitMember[], now: Date, post: NonNullable<Deps["post"]>) {
  const prisma = getPrisma();
  const message =
    kind === "brief"
      ? buildBriefMessage(await loadBriefFacts(prisma, members, now))
      : buildRetroMessage(await loadRetroFacts(prisma, members, now));
  const result = await post(toSlackText(message, campaignUrl(members[0].id)));
  if (!result.sent) return result;

  try {
    const marks = prisma.campaignActivity.createMany({
      data: members.map(({ id }) => ({
        campaignId: id,
        action: kind === "brief" ? BRIEF_ACTION : RETRO_ACTION,
        label: kind === "brief" ? "시작 전 브리핑 발송" : "마감 뒤 회고 발송",
      })),
    });
    if (kind === "brief") {
      await marks;
    } else {
      const content = toNoteText(message);
      await prisma.$transaction([
        marks,
        prisma.campaignNote.createMany({
          data: members.map(({ id }) => ({ campaignId: id, content, actor: RETRO_NOTE_ACTOR, actorName: "자동 회고" })),
        }),
      ]);
    }
  } catch (error) {
    throw new MarkFailedError(error);
  }
  return result;
}

async function sweep(deps: Deps): Promise<CampaignBriefSummary> {
  const now = deps.now ?? new Date();
  const post = deps.post ?? ((text: string) => postSlackNotification(text));
  const startedAt = Date.now();
  const summary = { ...EMPTY_SUMMARY };
  const queues: [Kind, UnitMember[][]][] = [
    ["brief", await findBriefUnits(now)],
    ["retro", await findRetroUnits()],
  ];
  for (const [kind, units] of queues) {
    const sentKey = kind === "brief" ? "briefSent" : "retroSent";
    for (const [index, members] of units.entries()) {
      // 상한은 보낸 통수로 센다 — 순번으로 세면 계속 실패하는 앞 항목이 뒤를 영영 막는다.
      if (summary[sentKey] >= MAX_SENDS_PER_KIND || Date.now() - startedAt > RUN_BUDGET_MS) {
        summary.droppedByCap += units.length - index;
        break;
      }
      try {
        const result = await sendUnit(kind, members, now, post);
        if (result.sent) {
          summary[sentKey] += 1;
          continue;
        }
        summary.lastError = result.reason;
      } catch (error) {
        console.error(`[campaign-brief] ${kind} 실패 (campaign ${members[0].id})`, error);
        if (error instanceof MarkFailedError) {
          summary[sentKey] += 1;
          return { ...summary, errors: summary.errors + 1, markFailed: true, lastError: "mark_failed" };
        }
        summary.lastError = error instanceof Error ? error.name : "unknown";
      }
      summary.errors += 1;
    }
  }
  return summary;
}

let inProcessBusy = false;

/** 정기 실행과 수동 실행이 겹치면 같은 알림이 두 번 나간다 — 뒤에 온 회차는 아무것도 하지 않는다(`busy`). */
export async function runCampaignBrief(deps: Deps = {}): Promise<CampaignBriefSummary> {
  const busy = { ...EMPTY_SUMMARY, busy: true };
  if (!isRemoteDatabaseUrl()) {
    if (inProcessBusy) return busy;
    inProcessBusy = true;
    try {
      return await sweep(deps);
    } finally {
      inProcessBusy = false;
    }
  }
  // 트랜잭션 잠금인 이유는 `calendar-inbound/run-lock.ts` 머리 주석이 정본이다. 본문은 일반 클라이언트로 돈다.
  return getPrisma().$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(${LOCK_KEY_CLASS}::int, ${LOCK_KEY_OBJECT}::int) AS locked`;
      return rows[0]?.locked === true ? sweep(deps) : busy;
    },
    { maxWait: 10_000, timeout: LOCK_TX_TIMEOUT_MS },
  );
}
