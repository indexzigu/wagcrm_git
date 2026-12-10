import { updateCampaignItemsArgsSchema, type UpdateCampaignItemsArgs } from "@/lib/agent-worker/contracts";
import type { AgentTool, ToolResult, WriteIntent } from "./types";
import { missingParam, ok } from "./types";

export type UpdateCampaignItemsData = {
  writeIntent: WriteIntent;
};

/** 제목에 줄을 몇 개까지 펼쳐 싣는지 — 나머지는 「외 k줄」로 접는다(제목은 200자에서 잘린다). */
const TITLE_ROW_PREVIEW = 3;

/**
 * 결재함 카드·목록의 **제목**이자 봇에게 돌아가는 결과 요약의 한 줄. 품목 이름과 바뀔 수량, 캠페인 합계 수량의 전후만
 * 싣는다. ⛔ 수수료율·셀러 수수료율·원가는 싣지 않는다 — 이 문구는 작업 결과 요약으로 슬랙·클라우드 모델에 간다(봇 DB 역할이
 * 품목 원가·요율 칸을 못 읽게 막아 둔 이유와 같다). 요율·원가는 결재함 미리보기가 저장 args 에서 보인다.
 * 품목 이름은 「…」로 감싼다(이름 안의 글이 제목의 값처럼 보이지 않게 — `add-campaign-items.ts` 도구와 같은 규칙).
 */
export function describeCampaignItemsUpdateProposal(
  args: Pick<UpdateCampaignItemsArgs, "items" | "expectedCampaign" | "nextCampaign">,
): string {
  const shown = args.items
    .slice(0, TITLE_ROW_PREVIEW)
    .map((row) => `「${row.dealName}」 ${row.next.quantity.toLocaleString("ko-KR")}개`)
    .join(" · ");
  const rest = args.items.length - TITLE_ROW_PREVIEW;
  const before = args.expectedCampaign.quantity ?? 0;
  return (
    `캠페인 품목 ${args.items.length}줄 수량·단가 수정: ${shown}${rest > 0 ? ` 외 ${rest}줄` : ""}` +
    ` (합계 수량 ${before.toLocaleString("ko-KR")}→${args.nextCampaign.quantity.toLocaleString("ko-KR")}개)`
  );
}

/**
 * 판매캠페인 품목 수정의 **기안 의도**만 만든다 — DB 를 읽지도 쓰지도 않는다. 저장 args 는 작업 실행기가 앱 내부 창구
 * (`campaign-items-update-draft`)에서 받아 온 초안이고, 반영은 승인 시점에 `write-actions/update-campaign-items.ts` 가 한다.
 */
async function execute(input: UpdateCampaignItemsArgs): Promise<ToolResult<UpdateCampaignItemsData>> {
  if (!input.campaignId || !input.campaignId.trim()) {
    return missingParam("판매캠페인 ID가 필요합니다.", { campaignId: input.campaignId });
  }
  const writeIntent: WriteIntent = {
    action: "update_campaign_items",
    args: input,
    summary: describeCampaignItemsUpdateProposal(input),
    targetEntityType: "CAMPAIGN",
    targetEntityId: input.campaignId,
  };
  // 실조회가 없으므로 dataSources 는 비어 있다(승인 전에는 아무것도 읽거나 바꾸지 않았다).
  return ok({ writeIntent }, [], { campaignId: input.campaignId, rows: input.items.length });
}

export const updateCampaignItemsTool: AgentTool<UpdateCampaignItemsArgs, UpdateCampaignItemsData> = {
  name: "update_campaign_items",
  description:
    "판매캠페인 하나의 이미 있는 품목 줄(매출 상세내역)에 수량과 단가를 채우는 기안을 올립니다. " +
    "단가는 우리가 내는 공급가(수수료율 % = (1 − 공급가/판매가) × 100) · 우리가 받는 단위당 수수료(수수료율 % = 수수료/판매가 × 100) · " +
    "수수료율(feeRate) 중 하나이고, " +
    "판매가가 기존과 다르면 salePrice 로 정산서의 판매가를 줄마다 적습니다. " +
    "셀러 수수료율은 sellerMarginRate 로 줄마다 적을 수 있고(0 이상 수수료율 이하), 없으면 수수료율 − 20%p 로 계산합니다. " +
    "feeRate·sellerMarginRate 는 % 숫자입니다(15% → 15, 0.15 아님 — 0 초과 1 미만은 거부합니다). " +
    "원가, 실매출 = 수량 × 판매가는 CRM 이 계산합니다. " +
    "브랜드몰 판매캠페인이면 정산서의 차감 줄(예: 유상샘플)을 brandDeductions[note, amount] 로 함께 올려 정산 부가 항목에 음수로 더할 수 있습니다. " +
    "줄을 더하거나 지우지 않으며, 승인 시점에 품목 값이 기안 때와 다르면 실행되지 않습니다. " +
    "실제로 바꾸지 않고 승인 대기 기안만 만들며, 관리자가 직접 승인한 뒤에만 반영됩니다(자동 실행 없음).",
  inputSchema: updateCampaignItemsArgsSchema,
  execute,
};
