import { describe, expect, it } from "vitest";
import {
  buildDealPickOptions,
  groupDealPickOptions,
  selectDealRowsToAdd,
} from "./campaign-deal-pick-options";

const optioned = {
  id: "d1",
  dealName: "루테인",
  sellingPrice: 48000,
  totalCommissionRate: 40,
  options: [
    { id: "d1-2", dealName: "루테인 - 2박스", sellingPrice: 24000, totalCommissionRate: 40 },
    { id: "d1-4", dealName: "루테인 - 4박스", sellingPrice: 45900, totalCommissionRate: null },
  ],
};

describe("buildDealPickOptions", () => {
  it("대표 딜 줄과 구성 줄을 같은 묶음으로 만든다", () => {
    const options = buildDealPickOptions(optioned, 50);
    expect(options.map((o) => [o.id, o.groupDealId, o.isMainOfOptionedDeal])).toEqual([
      ["d1", "d1", true],
      ["d1-2", "d1", false],
      ["d1-4", "d1", false],
    ]);
    // 구성 수수료율이 비면 캠페인 요율로 공급가를 낸다
    expect(options[2].costPrice).toBe(Math.round(45900 * 0.5));
    expect(options[1].costPrice).toBe(Math.round(24000 * 0.6));
  });

  it("구성이 없는 딜은 대표 딜 줄이 곧 담을 줄이다", () => {
    const options = buildDealPickOptions({ id: "d2", dealName: "밀크씨슬", sellingPrice: 17000 }, 50);
    expect(options).toHaveLength(1);
    expect(options[0].isMainOfOptionedDeal).toBe(false);
  });
});

describe("selectDealRowsToAdd", () => {
  it("대표 딜 줄과 이미 담긴 구성을 건너뛴다", () => {
    const options = buildDealPickOptions(optioned, 50);
    expect(selectDealRowsToAdd(options, new Set(["d1-2"])).map((o) => o.id)).toEqual(["d1-4"]);
  });
});

describe("groupDealPickOptions", () => {
  it("처음 등장한 딜 순서대로 묶는다", () => {
    const options = [
      ...buildDealPickOptions(optioned, 50),
      ...buildDealPickOptions({ id: "d2", dealName: "밀크씨슬", sellingPrice: 17000 }, 50),
    ];
    expect(groupDealPickOptions(options).map((g) => [g.groupDealId, g.options.length])).toEqual([
      ["d1", 3],
      ["d2", 1],
    ]);
  });
});
