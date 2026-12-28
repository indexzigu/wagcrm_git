/**
 * 캠페인 하나의 브리핑·회고 글을 지금 값으로 만든다(읽기 전용). 자동 알림(`run.ts`)과 봇 조회
 * (`get_campaign_brief`)가 같은 글을 쓰게 하는 자리다.
 */
import type { AppPrismaClient } from "@/lib/prisma-client";
import {
  ENDED_STATUSES,
  loadBriefFacts,
  loadRetroFacts,
  MEMBER_ORDER,
  UNIT_MEMBER_SELECT,
  type UnitMember,
} from "./facts";
import { buildBriefMessage, buildRetroMessage, toNoteText, type CampaignMessage } from "./message";

export type CampaignBriefKind = "brief" | "retro";

export async function buildUnitMessage(
  prisma: AppPrismaClient,
  kind: CampaignBriefKind,
  members: UnitMember[],
  now: Date,
): Promise<CampaignMessage> {
  return kind === "brief"
    ? buildBriefMessage(await loadBriefFacts(prisma, members, now))
    : buildRetroMessage(await loadRetroFacts(prisma, members, now));
}

/**
 * 조합 멤버를 물으면 조합 전체로 답한다(자동 알림과 같은 단위). 전원 판매가 끝났으면 회고, 아니면 브리핑.
 * 자동 회고가 아직 기다리는 때(주문 마감·매출 기록 전)에 물으면 확정 전이라고 밝힌 회고를 준다.
 * 없거나 중단된 캠페인은 null.
 */
export async function readCampaignBrief(
  prisma: AppPrismaClient,
  campaignId: string,
  now: Date,
): Promise<{ kind: CampaignBriefKind; text: string } | null> {
  const target = await prisma.salesCampaign.findFirst({
    where: { id: campaignId, status: { not: "DROPPED" } },
    select: { groupId: true },
  });
  if (!target) return null;
  const where = target.groupId ? { groupId: target.groupId, status: { not: "DROPPED" } } : { id: campaignId };
  const onSale = await prisma.salesCampaign.count({ where: { AND: [where, { status: { notIn: ENDED_STATUSES } }] } });
  const kind = onSale === 0 ? "retro" : "brief";
  const members = await prisma.salesCampaign.findMany({
    where,
    select: UNIT_MEMBER_SELECT,
    orderBy: MEMBER_ORDER[kind],
  });
  if (members.length === 0) return null;
  return { kind, text: toNoteText(await buildUnitMessage(prisma, kind, members, now)) };
}
