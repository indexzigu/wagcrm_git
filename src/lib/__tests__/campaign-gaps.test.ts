import { describe, expect, it } from "vitest";
import { getCampaignGaps, isSalesMissing } from "../campaign-gaps";

const NOW = new Date("2026-12-06T03:00:00Z");

type Input = Parameters<typeof getCampaignGaps>[0];

function row(overrides: Partial<Input>): Input {
  return {
    status: "PREPARATION",
    startDate: "2026-12-10",
    salesChannel: "OWN_MALL_NAVER",
    isOrderRegistered: true,
    actualSales: null,
    periodUnset: false,
    ...overrides,
  } as Input;
}

const keys = (input: Input) => getCampaignGaps(input, NOW).map((gap) => gap.key);

describe("getCampaignGaps", () => {
  it("세팅 창 안 미지정 채널은 채널미지정만 (등록 판정보다 선행, 상호배타)", () => {
    expect(keys(row({ salesChannel: "UNSPECIFIED", isOrderRegistered: false }))).toEqual(["CHANNEL_UNSET"]);
  });

  it("세팅 창 안 자사 스토어 미등록은 주문관리미등록", () => {
    expect(keys(row({ isOrderRegistered: false }))).toEqual(["ORDER_UNREGISTERED"]);
  });

  it("세팅 창 밖(시작 10일 초과)은 묻지 않는다", () => {
    expect(keys(row({ startDate: "2027-01-20", salesChannel: "UNSPECIFIED" }))).toEqual([]);
  });

  it("남의 스토어 채널은 등록 대상이 아니다", () => {
    expect(keys(row({ salesChannel: "BRAND_MALL", isOrderRegistered: false }))).toEqual([]);
  });

  it("판매중·판매마감의 실매출 없음은 총거래액미입력, 값이 있으면 없음", () => {
    expect(keys(row({ status: "ACTIVE" }))).toEqual(["SALES_MISSING"]);
    expect(keys(row({ status: "CLOSED" }))).toEqual(["SALES_MISSING"]);
    expect(keys(row({ status: "CLOSED", actualSales: 0 }))).toEqual([]);
  });

  it("다 갖춘 캠페인과 그 밖의 단계는 빈 목록", () => {
    expect(keys(row({}))).toEqual([]);
    for (const status of ["PROPOSAL", "SETTLEMENT_WAIT", "SETTLEMENT_IN_PROGRESS", "COMPLETED", "DROPPED"] as const) {
      expect(keys(row({ status, salesChannel: "UNSPECIFIED", isOrderRegistered: false }))).toEqual([]);
    }
  });

  it("배지 낱말은 붙여 쓴 상태 명사이고 설명이 있다", () => {
    for (const gap of getCampaignGaps(row({ isOrderRegistered: false, status: "PREPARATION" }), NOW)) {
      expect(gap.label).not.toMatch(/\s/);
      expect(gap.hint.length).toBeGreaterThan(10);
    }
  });

  it("총거래액미입력은 판매중·판매마감만 — 정산 단계·준비·중단은 비어 있어도 아니다", () => {
    for (const status of ["ACTIVE", "CLOSED"] as const) {
      expect(isSalesMissing({ status, actualSales: null })).toBe(true);
      expect(isSalesMissing({ status, actualSales: 0 })).toBe(false);
    }
    for (const status of ["PREPARATION", "SETTLEMENT_WAIT", "SETTLEMENT_IN_PROGRESS", "COMPLETED", "DROPPED"] as const) {
      expect(isSalesMissing({ status, actualSales: null })).toBe(false);
    }
  });
});
