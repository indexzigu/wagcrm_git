import { describe, expect, it } from "vitest";
import {
  ADMIN_ONLY_CAMPAIGN_FIELDS,
  campaignPatchLimit,
  checklistLimit,
  partnerAccountLimit,
  sellerPatchLimit,
} from "./operator-limits";

describe("campaignPatchLimit", () => {
  it("operator 는 일정·상태·메모 같은 진행 수정을 한다", () => {
    expect(campaignPatchLimit("operator", { status: "ACTIVE" }, "PROPOSED")).toBeNull();
    expect(campaignPatchLimit("operator", { status: "SETTLEMENT_WAIT" }, "ACTIVE")).toBeNull();
    expect(campaignPatchLimit("operator", { startDate: "2026-03-01", endDate: "2026-03-05" }, "ACTIVE")).toBeNull();
  });

  it("정산 칸은 하나라도 있으면 막힌다 — 비우는 것(null)도 수정이다", () => {
    for (const field of ADMIN_ONLY_CAMPAIGN_FIELDS) {
      expect(campaignPatchLimit("operator", { [field]: null }, "ACTIVE"), field).not.toBeNull();
    }
  });

  it("정산 완료로 넘기거나 끝난 캠페인을 고치는 것은 막힌다", () => {
    expect(campaignPatchLimit("operator", { status: "COMPLETED" }, "SETTLEMENT_IN_PROGRESS")).not.toBeNull();
    expect(campaignPatchLimit("operator", { startDate: "2026-03-01" }, "COMPLETED")).not.toBeNull();
  });

  it("관리자는 막히지 않는다", () => {
    expect(campaignPatchLimit("admin", { status: "COMPLETED", isPayoutCompleted: true }, "COMPLETED")).toBeNull();
  });
});

describe("계좌·주민등록번호·점검표", () => {
  it("셀러의 주민등록번호와 정산 계좌는 관리자만 고친다", () => {
    expect(sellerPatchLimit("operator", { residentNumber: "" })).not.toBeNull();
    expect(sellerPatchLimit("operator", { accountNumber: "가상은행 1" })).not.toBeNull();
    expect(sellerPatchLimit("operator", { name: "가상셀러" })).toBeNull();
    expect(sellerPatchLimit("admin", { residentNumber: "" })).toBeNull();
  });

  it("거래처 계좌는 비어 있을 때만 operator 가 채운다", () => {
    expect(partnerAccountLimit("operator", "가상은행 1", null)).toBeNull();
    expect(partnerAccountLimit("operator", "가상은행 1", "가상은행 1")).toBeNull();
    expect(partnerAccountLimit("operator", undefined, "가상은행 1")).toBeNull();
    expect(partnerAccountLimit("operator", "가상은행 2", "가상은행 1")).not.toBeNull();
    expect(partnerAccountLimit("operator", null, "가상은행 1")).not.toBeNull();
    expect(partnerAccountLimit("admin", "가상은행 2", "가상은행 1")).toBeNull();
  });

  it("정산 단계 점검표는 관리자만 고친다", () => {
    expect(checklistLimit("operator", "SETTLEMENT_IN_PROGRESS")).not.toBeNull();
    expect(checklistLimit("operator", "ACTIVE")).toBeNull();
    expect(checklistLimit("admin", "SETTLEMENT_IN_PROGRESS")).toBeNull();
  });
});
