/**
 * 캠페인 하나의 브리핑·회고 글을 지금 값으로 만든다(읽기 전용). 자동 알림(`run.ts`)과 봇 조회
 * (`get_campaign_brief`)가 같은 글을 쓰게 하는 자리다.
 */
import type { AppPrismaClient } from "@/lib/prisma-client";
import { ENDED_STATUSES, loadBriefFacts, loadRetroFacts, UNIT_MEMBER_SELECT, type UnitMember } from "./facts";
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
  const members = await prisma.salesCampaign.findMany({
    where: target.groupId ? { groupId: target.groupId, status: { not: "DROPPED" } } : { id: campaignId },
    select: UNIT_MEMBER_SELECT,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  if (members.length === 0) return null;
  const kind = members.every(({ status }) => ENDED_STATUSES.includes(status)) ? "retro" : "brief";
  return { kind, text: toNoteText(await buildUnitMessage(prisma, kind, members, now)) };
}
