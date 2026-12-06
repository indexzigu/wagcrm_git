import { NextResponse } from "next/server";
import { agentInternalNotFound, verifyAgentInternalRequest } from "@/lib/agent-internal/auth";
import {
  agentInternalFailure,
  campaignItemsUpdateDraftRequestSchema,
  httpStatusForFailure,
} from "@/lib/agent-internal/api-contract";
import { buildCampaignItemsUpdateDraft } from "@/lib/agent-internal/campaign-items-update-draft";

/**
 * POST /api/internal/agent/campaign-items-update-draft — 봇 내부 창구: 판매캠페인 품목 수정 기안의 초안(지금 품목 값 +
 * 정산서 수량·단위당 수수료 → 바뀔 값). 봇 작업 `create_action_proposal`(action `update_campaign_items`)이 기안을 만들기 전에
 * 루프백으로 부른다. **읽기만 한다** — 품목은 결재함 승인 때 바뀐다. 봇 DB 역할이 품목 표의 수량·요율·원가 칸을 못 읽어
 * 앱이 대신 읽는다. 인증·닫힘 규칙은 `agent-internal/auth.ts` 가 정본이다. 외부(네이버) 호출 없음.
 */
export async function POST(request: Request): Promise<Response> {
  if (!verifyAgentInternalRequest(request)) return agentInternalNotFound();
  const body: unknown = await request.json().catch(() => null);
  const parsed = campaignItemsUpdateDraftRequestSchema.safeParse(body);
  if (!parsed.success) {
    const failure = agentInternalFailure("INVALID_INPUT", "요청 모양이 올바르지 않습니다.");
    return NextResponse.json(failure, { status: httpStatusForFailure(failure.code) });
  }
  const result = await buildCampaignItemsUpdateDraft(parsed.data);
  return NextResponse.json(result, { status: result.ok ? 200 : httpStatusForFailure(result.code) });
}
