import { toCampaignRow } from "@/lib/campaign-row";
import type { CampaignRow } from "@/lib/crm-types";

/**
 * 브라우저로 보내는 캠페인 행 — 주민등록번호와 법적 실명을 뺀다. 목록마다 그 값을 실어 보낼 이유가 없고,
 * operator 도 이 행을 받는다. 필요한 화면은 관리자 전용 `/api/sellers/[id]/settlement-info` 로 읽는다.
 * ⛔ 응답이나 화면 데이터에 `toCampaignRow` 를 직접 쓰지 말 것(`client-campaign-row.contract.test.ts`).
 */
export function toClientCampaignRow(...args: Parameters<typeof toCampaignRow>): CampaignRow {
  const { sellerResidentNumber: _number, sellerRealName: _realName, ...row } = toCampaignRow(...args);
  return row;
}
