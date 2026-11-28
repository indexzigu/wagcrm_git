/**
 * 기안 제목의 내부 캠페인 id 를 이름으로 바꾸는 규칙 — 결재함 카드·알림에 id 가 새지 않게 한다.
 */
import { describe, expect, it } from "vitest";
import { nameCampaignInTitle } from "../proposal-title";

const ID = "cmfaketestcampaign000001";

describe("nameCampaignInTitle", () => {
  it("대상 캠페인의 id 를 이름으로 바꾼다", () => {
    expect(nameCampaignInTitle(`캠페인(${ID}) 정산 지급완료 처리`, "CAMPAIGN", ID, "콜라겐 - 셀러A 2차")).toBe(
      "캠페인 「콜라겐 - 셀러A 2차」 정산 지급완료 처리",
    );
  });

  it("이름을 모르면 id 만 빼고 「캠페인」으로 남긴다", () => {
    expect(nameCampaignInTitle(`캠페인(${ID}) 정산 금액 수정: 총 거래액 1원 → 2원`, "CAMPAIGN", ID, null)).toBe(
      "캠페인 정산 금액 수정: 총 거래액 1원 → 2원",
    );
    expect(nameCampaignInTitle(`캠페인(${ID}) 정산 지급완료 처리`, "CAMPAIGN", ID, "  ")).toBe("캠페인 정산 지급완료 처리");
  });

  it("대상과 다른 id·다른 종류·괄호 글은 건드리지 않는다", () => {
    expect(nameCampaignInTitle("캠페인(other) 정산", "CAMPAIGN", ID, "이름")).toBe("캠페인(other) 정산");
    expect(nameCampaignInTitle(`캠페인(${ID}) 정산`, "DEAL", ID, "이름")).toBe(`캠페인(${ID}) 정산`);
    expect(nameCampaignInTitle("판매 조건 수정 (가격)", "CAMPAIGN", ID, "이름")).toBe("판매 조건 수정 (가격)");
    expect(nameCampaignInTitle(`캠페인(${ID}) 정산`, "CAMPAIGN", null, "이름")).toBe(`캠페인(${ID}) 정산`);
  });
});
