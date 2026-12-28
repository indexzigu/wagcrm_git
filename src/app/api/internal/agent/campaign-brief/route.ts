import { NextResponse } from "next/server";
import { agentInternalNotFound, verifyAgentInternalRequest } from "@/lib/agent-internal/auth";
import {
  agentInternalFailure,
  campaignBriefRequestSchema,
  httpStatusForFailure,
} from "@/lib/agent-internal/api-contract";
import { readCampaignBrief } from "@/lib/campaign-brief/read";
import { getPrisma } from "@/lib/prisma";

/**
 * POST /api/internal/agent/campaign-brief — 봇 내부 창구: 캠페인 하나의 브리핑(판매 전·중)이나 회고(끝난 뒤) 글.
 * 봇 작업 `get_campaign_brief` 가 루프백으로 부른다. 인증·닫힘 규칙은 `agent-internal/auth.ts` 가 정본이다.
 * 읽기만 한다 — 자동 알림의 발송 표시와 회고 메모는 건드리지 않는다.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    if (!verifyAgentInternalRequest(request)) return agentInternalNotFound();
    const parsed = campaignBriefRequestSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      const failure = agentInternalFailure("INVALID_INPUT", "요청 모양이 올바르지 않습니다.");
      return NextResponse.json(failure, { status: httpStatusForFailure(failure.code) });
    }
    const { campaignId } = parsed.data;
    const result = await readCampaignBrief(getPrisma(), campaignId, new Date());
    if (!result) {
      const failure = agentInternalFailure("CAMPAIGN_NOT_FOUND", "판매캠페인을 찾지 못했습니다(없거나 중단된 캠페인).");
      return NextResponse.json(failure, { status: httpStatusForFailure(failure.code) });
    }
    return NextResponse.json({ ok: true, data: { campaignId, ...result } });
  } catch (error) {
    // 오류 원문에는 셀러·메모 값이 섞일 수 있어 종류만 남긴다.
    console.error("[agent-internal] campaign-brief: BRIEF_FAILED", error instanceof Error ? error.name : "unknown");
    const failure = agentInternalFailure("BRIEF_FAILED", "브리핑을 만드는 중 오류가 났습니다.");
    return NextResponse.json(failure, { status: httpStatusForFailure(failure.code) });
  }
}
