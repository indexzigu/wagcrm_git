import { describe, expect, it } from "vitest";
import {
  addDays,
  buildAmountPatch,
  buildCashFlowPlan,
  buildMoneyTargets,
  buildWeeks,
  isMarkable,
  orderByBalance,
  paidByKey,
  remainderOf,
  parseWon,
  sumNaverIncome,
  type BankMove,
  type CashFlowCampaign,
} from "@/lib/cash-flow-plan";

const TODAY = "2026-03-10";

function campaign(over: Partial<CashFlowCampaign>): CashFlowCampaign {
  return {
    id: "c1", groupId: null, groupName: null, dealName: "가상상품", sellerName: "가상셀러", roundNumber: 1,
    status: "SETTLEMENT_IN_PROGRESS", salesChannel: "OWN_MALL_NAVER",
    startDate: "2026-02-01", endDate: "2026-02-10",
    expectedDepositDate: null, expectedPayoutDate: null, expectedSupplierPayoutDate: null,
    settlementSales: null, sellerExpense: null, actualSales: 5000, actualPayoutAmount: null, settlementGoodsCost: null,
    isDepositReceived: false, isPayoutCompleted: false, isSupplierPayoutCompleted: false,
    isManualSellerExpense: false, isManualSettlementSales: false,
    depositReceivedAt: null, payoutCompletedAt: null, supplierPayoutCompletedAt: null, closed: false,
    partnerName: "가상상사", sellerNames: ["가상셀러", "김가상"], sellerAccount: null, partnerAccount: null,
    ...over,
  };
}
const AS_OF = "2026-03-10T00:00:00Z";
const move = (over: Partial<BankMove>): BankMove => ({
  id: "m1", at: "2026-03-09T01:00:00Z", amount: -300, balance: 700, counterparty: "김가상", campaignId: null, moneySlot: null, ...over,
});
const plan = (
  campaigns: CashFlowCampaign[],
  balance: number | null = 1000,
  naverIncome: { date: string; amount: number }[] = [],
  moves: BankMove[] = [],
  olderLinked: BankMove[] = [],
  olderUnlinked: BankMove[] = [],
) =>
  buildCashFlowPlan({
    campaigns, naverIncome, today: TODAY,
    typed: balance == null ? null : { amount: balance, asOf: AS_OF },
    bank: { moves, before: null, olderLinked, olderUnlinked },
  });
const only = (campaigns: CashFlowCampaign[]) => plan(campaigns).rows;
const NO_SUPPLIER = { settlementGoodsCost: 0 };

describe("자금 일정", () => {
  it("날짜순으로 잔액을 빼고 더해 가장 적은 날을 찾는다", () => {
    const result = plan(
      [campaign({ sellerExpense: 300, expectedPayoutDate: "2026-03-12", settlementGoodsCost: 900, expectedSupplierPayoutDate: "2026-03-15" })],
      1000,
      [{ date: "2026-03-20", amount: 500 }],
    );
    expect(["2026-03-11", "2026-03-12", "2026-03-15", "2026-03-20"].map((day) => result.balances[day])).toEqual([1000, 700, -200, 300]);
    expect(result.lowest).toEqual({ date: "2026-03-15", balance: -200 });
    expect(result.soon).toEqual({ amount: 1200, unknown: 0 });
  });

  it("날짜나 금액을 모르면 추정하지 않고 건수로 센다", () => {
    const result = plan([campaign({ sellerExpense: 300, expectedSupplierPayoutDate: "2026-03-15" })]);
    expect(result.rows.map((r) => [r.kindLabel, r.date, r.amount])).toEqual(
      expect.arrayContaining([["공급사 지급", "2026-03-15", null], ["셀러 지급", null, 300]]),
    );
    expect(result.unknown).toBe(2);
    expect(result.soon).toEqual({ amount: 0, unknown: 1 });
    expect(result.lowest).toEqual({ date: TODAY, balance: 1000 });
  });

  it("지난 지급은 오늘 나갈 돈으로 세고, 지난 입금은 잔액에 넣지 않는다", () => {
    const result = plan([
      campaign({ salesChannel: "BRAND_MALL", settlementSales: 800, expectedDepositDate: "2026-03-01", sellerExpense: 200, expectedPayoutDate: "2026-03-05" }),
    ]);
    expect(result.balances[TODAY]).toBe(800);
    expect(result.rows).toEqual([
      expect.objectContaining({ direction: "in", overdue: true, placed: null }),
      expect.objectContaining({ direction: "out", overdue: true, date: "2026-03-05", placed: TODAY }),
    ]);
    // 둘 다 처리해야 하므로 이번 주에 보이고, 확인 못 한 입금은 합계에서 빠진다.
    expect(buildWeeks(result, TODAY, "all", "")).toEqual([expect.objectContaining({ label: "이번 주", out: 200, in: 0 })]);
  });

  it("적은 금액만 확정이고 자동 계산은 예상이다. 자동 0 은 모르는 금액이다", () => {
    const base = { ...NO_SUPPLIER, expectedPayoutDate: "2026-03-12" };
    const confirmed = (c: Partial<CashFlowCampaign>) => only([campaign({ ...base, ...c })])[0].confirmed;
    expect(confirmed({ sellerExpense: 300 })).toBe(false);
    expect(confirmed({ sellerExpense: 300, isManualSellerExpense: true })).toBe(true);
    expect(confirmed({ sellerExpense: 300, actualPayoutAmount: 290 })).toBe(true);
    expect(only([campaign({ ...base, sellerExpense: 0 })])[0].amount).toBeNull();
  });

  it("지난주보다 앞에 끝난 칸과 다른 계산서에 합쳐진 물품대금(0)은 나오지 않는다", () => {
    expect(only([campaign({ ...NO_SUPPLIER, sellerExpense: 300, isPayoutCompleted: true, payoutCompletedAt: "2026-03-01T01:00:00Z" })])).toEqual([]);
    expect(only([campaign({ ...NO_SUPPLIER, sellerExpense: 300, isPayoutCompleted: true, payoutCompletedAt: "2026-03-02T01:00:00Z" })])).toHaveLength(1);
  });

  it("정산이 끝난 캠페인은 남은 칸을 묻지 않는다", () => {
    expect(only([campaign({ closed: true })])).toEqual([]);
  });

  it("묶음은 한 줄로 접고, 멤버 하나라도 물품대금을 모르면 합계를 모른다", () => {
    const member = { groupId: "g", groupName: "가상묶음", expectedPayoutDate: "2026-03-12", expectedSupplierPayoutDate: "2026-03-12" };
    const rows = only([
      campaign({ ...member, id: "a", sellerExpense: 100, settlementGoodsCost: 500 }),
      campaign({ ...member, id: "b", sellerExpense: 50 }),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.kindLabel === "셀러 지급")).toMatchObject({ title: "가상묶음", amount: 150, campaignId: "a", amountField: null });
    expect(rows.find((r) => r.kindLabel === "공급사 지급")).toMatchObject({ amount: null, amountField: null });
  });

  it("묶음에서 수수료를 모르는 멤버가 있으면 일부 합계를 전체로 내놓지 않는다", () => {
    const member = { ...NO_SUPPLIER, groupId: "g", expectedPayoutDate: "2026-03-12" };
    for (const unknown of [null, 0]) {
      const rows = only([campaign({ ...member, id: "a", sellerExpense: 100 }), campaign({ ...member, id: "b", sellerExpense: unknown })]);
      expect(rows.map((r) => r.amount)).toEqual([null]);
    }
  });

  it("저장되지 않거나 이후 매출을 막는 금액은 적게 하지 않는다", () => {
    const base = { ...NO_SUPPLIER, expectedPayoutDate: "2026-03-12" };
    expect(only([campaign({ ...base, actualSales: null })])[0]).toMatchObject({ amountField: null, needsSales: true });
    expect(only([campaign({ ...base, sellerExpense: 100, endDate: "2026-03-11" })])[0].amountField).toBeNull();
    expect(only([campaign({ ...base, sellerExpense: 100 })])[0].amountField).toBe("sellerExpense");
  });

  it("네이버 정산은 낡은 예정 줄만 빼고 취소 차감은 남긴다", () => {
    const row = {
      productOrderId: "o1", productOrderType: "PROD_ORDER", settleType: "NORMAL",
      settleExpectDate: new Date("2026-03-12T00:00:00Z"),
    };
    expect(
      sumNaverIncome(
        [
          { ...row, settleExpectAmount: 1000 },
          { ...row, settleType: "NORMAL_CANCEL", settleExpectAmount: -300 },
          { ...row, productOrderId: "o2", settleExpectAmount: 500 },
        ],
        [row],
      ),
    ).toEqual([{ date: "2026-03-12", amount: 200 }]);
    // 잔액을 오늘 확인했으면 오늘 들어올 정산은 이미 들어 있을 수 있다.
    expect(plan([], 1000, [{ date: TODAY, amount: 500 }]).rows).toEqual([]);
  });

  it("판매 기간 중이거나 채널이 없으면 채우라고 하지 않고 수만 센다", () => {
    const result = plan([
      campaign({ id: "a", status: "ACTIVE", endDate: "2026-03-15" }),
      campaign({ id: "b", salesChannel: "UNSPECIFIED" }),
    ]);
    expect(result).toMatchObject({ rows: [], unknown: 0, stillSelling: 2, noChannel: 1 });
  });

  it("잔액을 안 적었으면 남는 잔액을 지어내지 않는다", () => {
    const result = plan([campaign({ ...NO_SUPPLIER, sellerExpense: 300, expectedPayoutDate: "2026-03-12" })], null);
    expect(result).toMatchObject({ balance: null, lowest: null });
    expect(result.balances["2026-03-12"]).toBeNull();
  });

  it("금액 저장은 수동 표시를 함께 보낸다", () => {
    expect(buildAmountPatch("sellerExpense", 10)).toEqual({ sellerExpense: 10, isManualSellerExpense: true });
    expect(buildAmountPatch("settlementSales", 10)).toEqual({ settlementSales: 10, isManualSettlementSales: true });
    expect(buildAmountPatch("settlementGoodsCost", 10)).toEqual({ settlementGoodsCost: 10 });
  });

  it("금액 글자를 읽는다", () => {
    expect(parseWon("1,234,000원")).toBe(1234000);
    expect(parseWon("-5000")).toBe(-5000);
    expect(parseWon("십만")).toBeNull();
    expect(parseWon("1.5")).toBeNull();
    expect(parseWon("")).toBeNull();
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
  });
});

describe("통장 거래와 대금 칸", () => {
  const paid = { ...NO_SUPPLIER, sellerExpense: 300, isPayoutCompleted: true };

  it("잔액은 더 나중에 확인한 쪽에서 시작한다", () => {
    expect(plan([], 1000, [], [move({ balance: 700 })]).balance).toBe(1000);
    expect(plan([], 1000, [], [move({ at: "2026-03-10T02:00:00Z", balance: 700 })]).balance).toBe(700);
  });

  it("잔액을 확인한 뒤 처리한 지급만 잔액에서 뺀다", () => {
    expect(plan([campaign({ ...paid, payoutCompletedAt: "2026-03-10T01:00:00Z" })]).balance).toBe(700);
    expect(plan([campaign({ ...paid, payoutCompletedAt: "2026-03-09T01:00:00Z" })]).balance).toBe(1000);
  });

  it("처리한 지급이 통장 거래로 확인되면 두 번 빼지 않고 한 줄로 보인다", () => {
    const bank = move({ at: "2026-03-10T02:00:00Z", balance: 700 });
    const result = plan([campaign({ ...paid, payoutCompletedAt: "2026-03-10T03:00:00Z" })], 1000, [], [bank]);
    expect(result.balance).toBe(700);
    expect(result.others).toEqual([]);
    expect(result.rows.map((r) => [r.kindLabel, r.amount, r.done])).toEqual([["셀러 지급", 300, true]]);
  });

  it("원천세를 떼고 보낸 금액도 같은 지급으로 본다", () => {
    const result = plan(
      [campaign({ ...paid, sellerExpense: 100_000, payoutCompletedAt: "2026-03-09T03:00:00Z" })], 1000, [], [move({ amount: -96_700 })],
    );
    expect(result.rows[0].amount).toBe(96_700);
  });

  it("이름과 금액이 같아도 완료로 바꾸지 않고 알리기만 한다", () => {
    const open = campaign({ ...NO_SUPPLIER, sellerExpense: 300, expectedPayoutDate: "2026-03-09" });
    const result = plan([open], 1000, [], [move({})]);
    expect(result.rows[0]).toMatchObject({ done: false, seenInBank: "2026-03-09" });
    expect(result.others).toEqual([{ date: "2026-03-09", amount: 300 }]);
    // 이미 빠져나간 돈이라 앞날의 잔액에서 다시 빼지 않는다.
    expect(result.lowest?.balance).toBe(1000);
  });

  it("몇 주 전에 보내고 완료 표시만 잊은 지급도 통장 기록으로 알린다", () => {
    const open = campaign({ ...NO_SUPPLIER, sellerExpense: 300, expectedPayoutDate: "2026-02-18" });
    const old = move({ at: "2026-02-18T01:00:00Z" });
    for (const result of [plan([open], 1000, [], [], [], [old]), plan([open], 1000, [], [], [{ ...old, campaignId: open.id, moneySlot: "payout" }])]) {
      expect(result.rows[0]).toMatchObject({ done: false, seenInBank: "2026-02-18", bankLine: null });
      expect(buildWeeks(result, TODAY, "all", "").map((week) => week.out)).toEqual([0]);
      expect(result.lowest?.balance).toBe(1000);
    }
  });

  it("오래된 거래를 뒤늦게 이어도 지금 잔액은 그대로다", () => {
    const old = move({ at: "2026-01-20T01:00:00Z", campaignId: "c1", moneySlot: "payout" });
    const result = plan([campaign({ ...paid, payoutCompletedAt: "2026-03-10T05:00:00Z" })], 1000, [], [], [old]);
    expect(result.balance).toBe(1000);
    expect(result.rows).toEqual([]);
  });

  it("통장 금액이 조금 다르거나 같은 지급이 둘이어도 처리한 돈을 다시 빼지 않는다", () => {
    const now = { ...paid, payoutCompletedAt: "2026-03-10T05:00:00Z" };
    expect(plan([campaign(now)], 1000, [], [move({ amount: -280 })]).balance).toBe(1000);
    const twice = [move({}), move({ id: "m2", at: "2026-03-09T02:00:00Z" })];
    const result = plan([campaign({ ...now, id: "a" }), campaign({ ...now, id: "b" })], 1000, [], twice);
    expect(result.balance).toBe(1000);
    expect(result.others).toEqual([]);
    // 통장에는 한 번만 나갔으면 나머지 하나는 확인한 뒤에 보낸 돈이다.
    expect(plan([campaign({ ...now, id: "a" }), campaign({ ...now, id: "b" })], 1000, [], [move({})]).balance).toBe(700);
  });

  it("같은 초에 찍힌 거래는 잔액이 이어지는 순서로 놓는다", () => {
    const at = "2026-03-09T01:00:00Z";
    const transfer = { at, amount: -300, balance: 700 };
    const fee = { at, amount: -5, balance: 695 };
    expect(orderByBalance([fee, transfer])).toEqual([transfer, fee]);
    const before = { at: "2026-03-08T01:00:00Z", amount: 10, balance: 1000 };
    expect(orderByBalance([before, fee, transfer])).toEqual([before, transfer, fee]);
  });

  it("맞는 대금이 둘이면 고르지 않는다", () => {
    const open = { ...NO_SUPPLIER, sellerExpense: 300, expectedPayoutDate: "2026-03-09" };
    const result = plan([campaign({ ...open, id: "a" }), campaign({ ...open, id: "b" })], 1000, [], [move({})]);
    expect(result.rows.map((r) => r.seenInBank)).toEqual([null, null]);
  });

  it("오너가 이은 거래는 이름과 금액이 달라도 그 지급이다", () => {
    const result = plan(
      [campaign({ ...paid, payoutCompletedAt: "2026-03-09T03:00:00Z" })], 1000, [],
      [move({ counterparty: "다른이름", amount: -290, campaignId: "c1", moneySlot: "payout" })],
    );
    expect(result.rows.map((r) => r.amount)).toEqual([290]);
    expect(result.others).toEqual([]);
  });

  it("캠페인과 상관없는 출금은 한 주에 한 줄이고 주말도 그 주에 든다", () => {
    const moves = [move({ counterparty: "가나상회" }), move({ id: "m2", counterparty: "다라상회", at: "2026-03-08T01:00:00Z", amount: -50 })];
    const weeks = buildWeeks(plan([], 1000, [], moves), TODAY, "all", "");
    expect(weeks.map((w) => [w.label, w.range, w.out])).toEqual([
      ["지난주", { from: "2026-03-02", to: "2026-03-08" }, 50],
      ["이번 주", { from: "2026-03-09", to: "2026-03-15" }, 300],
    ]);
    expect(weeks[1].rows[0]).toMatchObject({ others: true, counterparty: "캠페인 외 1건" });
  });

  it("통장에 이미 찍힌 지급을 아직 처리하지 않았어도 주간 합계에는 한 번만 센다", () => {
    const open = campaign({ ...NO_SUPPLIER, sellerExpense: 300, expectedPayoutDate: "2026-03-09" });
    const result = plan([open], 1000, [], [move({})]);
    const [week] = buildWeeks(result, TODAY, "all", "");
    expect(week.rows.map((r) => [r.kindLabel, r.amount])).toEqual([["그 외 출금", 300], ["셀러 지급", 300]]);
    expect(week.out).toBe(300);
    // 통장 줄이 보이지 않는 보기에서는 지급 줄이 그 돈을 센다.
    expect(buildWeeks(result, TODAY, "out", "")[0].out).toBe(300);
    expect(buildWeeks(result, TODAY, "all", "가상")[0].out).toBe(300);
  });

  it("지난주에 빠져나간 돈은 지난주 합계에만 든다", () => {
    const open = campaign({ ...NO_SUPPLIER, sellerExpense: 300, expectedPayoutDate: "2026-03-05" });
    const weeks = buildWeeks(plan([open], 1000, [], [move({ at: "2026-03-05T01:00:00Z" })]), TODAY, "all", "");
    expect(weeks.map((w) => [w.label, w.out])).toEqual([["지난주", 300], ["이번 주", 0]]);
  });

  it("예정일보다 일찍 들어온 입금도 주간 합계에는 한 번만 센다", () => {
    const early = campaign({
      ...NO_SUPPLIER, salesChannel: "BRAND_MALL", settlementSales: 800, expectedDepositDate: "2026-03-11", sellerExpense: 0,
    });
    const result = plan([early], 1000, [], [move({ amount: 800, counterparty: "가상상사" })]);
    expect(result.rows.find((r) => !r.done && r.direction === "in")).toMatchObject({ seenInBank: "2026-03-09" });
    expect(buildWeeks(result, TODAY, "all", "")[0].in).toBe(800);
    expect(buildWeeks(result, TODAY, "in", "")[0].in).toBe(800);
    // 거래처로 찾으면 두 줄이 다 나오고, 캠페인 이름으로 찾으면 입금 예정 줄만 나온다.
    expect(buildWeeks(result, TODAY, "all", "가상")[0].in).toBe(800);
    expect(buildWeeks(result, TODAY, "all", "상품")[0].in).toBe(800);
  });

  describe("나눠 오간 대금", () => {
    const LINK = { campaignId: "c1", moneySlot: "payout" };
    const part = move({ amount: -10_000, balance: 100_000, ...LINK });
    const last = move({ id: "m2", at: "2026-03-10T02:00:00Z", amount: -20_000, balance: 80_000 });
    const open = campaign({ ...NO_SUPPLIER, sellerExpense: 30_000, expectedPayoutDate: "2026-03-12" });
    const closed = { ...open, isPayoutCompleted: true, payoutCompletedAt: "2026-03-10T05:00:00Z" };
    const run = (c: CashFlowCampaign, moves: BankMove[], olderLinked: BankMove[] = [], olderUnlinked: BankMove[] = []) =>
      plan([c], 100_000, [], moves, olderLinked, olderUnlinked);
    const slot = (result: ReturnType<typeof plan>) => result.rows.find((r) => r.campaignId);

    it("이어 둔 거래가 전체에 못 미치면 남은 돈만 예정에 남긴다", () => {
      for (const result of [run(open, [part]), run(open, [], [{ ...part, at: "2026-02-20T01:00:00Z" }])]) {
        expect(slot(result)).toMatchObject({ amount: 20_000, seenInBank: null, done: false, partial: { total: 30_000, paid: 10_000 } });
        expect(isMarkable(slot(result)!, TODAY)).toBe(true);
        expect(result.balances["2026-03-12"]).toBe(80_000);
        expect(result.soon.amount).toBe(20_000);
      }
      // 이미 나간 돈은 통장 줄이, 남은 돈은 이 줄이 센다.
      expect(buildWeeks(run(open, [part]), TODAY, "all", "")[0].out).toBe(30_000);
    });

    it("받을 돈도 같고, 여러 번 나눠 받으면 모두 더한다", () => {
      const income = campaign({ ...NO_SUPPLIER, salesChannel: "BRAND_MALL", settlementSales: 80_000, expectedDepositDate: "2026-03-12", sellerExpense: 0 });
      const got = (id: string) => move({ id, amount: 30_000, campaignId: "c1", moneySlot: "deposit", counterparty: "다른이름" });
      const row = plan([income], 1000, [], [got("a"), got("b")]).rows.find((r) => r.campaignId && r.direction === "in");
      expect(row).toMatchObject({ amount: 20_000, partial: { total: 80_000, paid: 60_000, lastDate: "2026-03-09" } });
    });

    it("원천세를 떼고 다 보냈거나 끝자리만 다르면 남은 돈이 없다", () => {
      for (const amount of [-29_010, -30_000, -29_500]) {
        expect(slot(run(open, [{ ...part, amount }]))).toMatchObject({ partial: null, seenInBank: "2026-03-09" });
      }
      const late = run(closed, [{ ...part, amount: -29_500 }]);
      expect([late.balance, slot(late)!.amount]).toEqual([100_000, 29_500]);
    });

    it("남은 돈을 처리하면 통장에 찍히기 전에는 잔액에서 빼고, 찍힌 뒤에는 두 번 빼지 않는다", () => {
      const before = run(closed, [part]);
      expect(before.balance).toBe(80_000);
      expect(slot(before)).toMatchObject({ amount: 20_000, done: true, undoable: true, date: TODAY });

      const after = run(closed, [part, last]);
      expect(after.balance).toBe(80_000);
      expect(after.others).toEqual([]);
      expect(slot(after)).toMatchObject({ amount: 30_000, partial: null });

      // 원천세를 뗀 나눠 보내기
      const net = run(closed, [{ ...part, amount: -14_505 }, { ...last, amount: -14_505, balance: 85_495 }]);
      expect([net.balance, slot(net)!.amount]).toEqual([85_495, 29_010]);
      // 같은 금액이 둘이어도 잔액에서 다시 빼지 않는다.
      expect(run(closed, [part, last, { ...last, id: "m3", balance: 60_000 }]).balance).toBe(60_000);
    });

    it("남은 돈과 같은 거래가 통장에 있으면 알리고 다시 보내라고 하지 않는다", () => {
      const result = run(open, [part, last]);
      expect(slot(result)).toMatchObject({ amount: 20_000, seenInBank: TODAY });
      expect(result.balances["2026-03-12"]).toBe(80_000);
      const older = run(open, [], [{ ...part, at: "2026-02-20T01:00:00Z" }], [{ ...last, at: "2026-02-25T01:00:00Z" }]);
      expect(slot(older)).toMatchObject({ seenInBank: "2026-02-25" });
      expect(older.soon.amount).toBe(0);
    });

    it("마지막 이체의 끝자리가 달라도 처리한 돈을 다시 빼지 않는다", () => {
      const result = run(closed, [part, { ...last, amount: -19_500, balance: 80_500 }]);
      expect([result.balance, slot(result)!.amount]).toEqual([80_500, 29_500]);
    });

    it("나머지를 여러 번에 나눠 보냈어도 통장에서 모두 찾는다", () => {
      const more = [
        { ...last, id: "m2", at: "2026-03-10T02:00:00Z", amount: -8_000, balance: 92_000 },
        { ...last, id: "m3", at: "2026-03-10T03:00:00Z", amount: -12_000, balance: 80_000 },
      ];
      const waiting = run(open, [part, ...more]);
      expect(slot(waiting)).toMatchObject({ amount: 20_000, seenInBank: TODAY });
      expect([waiting.soon.amount, waiting.balances["2026-03-12"]]).toEqual([0, 80_000]);
      expect(buildWeeks(waiting, TODAY, "all", "")[0].out).toBe(30_000);

      const paid = run(closed, [part, ...more]);
      expect([paid.balance, slot(paid)!.amount, paid.others]).toEqual([80_000, 30_000, []]);

      // 아직 덜 보냈거나 다른 사람에게 보낸 돈으로는 채우지 않는다.
      expect(run(open, [part, more[0]]).soon.amount).toBe(20_000);
      expect(run(open, [part, more[0], { ...more[1], counterparty: "다른이름" }]).soon.amount).toBe(20_000);
    });

    it("한 건으로 맞는 거래는 다른 대금의 합에 끌어다 쓰지 않는다", () => {
      const [a, b] = [-8_000, -12_000].map((amount, i) => ({ ...last, id: `u${i}`, at: `2026-03-10T0${i + 2}:00:00Z`, amount }));
      const other = { ...open, id: "c2", sellerExpense: 22_000 };
      const result = plan([open, other], 100_000, [], [part, { ...part, id: "p2", campaignId: "c2" }, a, b]);
      expect(result.rows.find((r) => r.campaignId === "c2")).toMatchObject({ amount: 12_000, seenInBank: TODAY });
      expect(result.soon.amount).toBe(20_000);
      // 여러 건의 합은 끝자리 차이를 봐주지 않는다.
      expect(run(open, [part, a, { ...b, amount: -11_500 }]).soon.amount).toBe(20_000);
    });

    it("남은 돈이 비슷한 두 대금은 금액이 더 가까운 쪽에 거래를 붙인다", () => {
      const near = { ...open, sellerExpense: 30_800 };
      const exact = { ...open, id: "c2" };
      for (const pair of [[near, exact], [exact, near]]) {
        const result = plan(pair, 100_000, [], [part, { ...part, id: "p2", campaignId: "c2" }, last]);
        const seen = (id: string) => result.rows.find((r) => r.campaignId === id)!.seenInBank;
        expect([seen("c1"), seen("c2"), result.soon.amount]).toEqual([null, TODAY, 20_800]);
      }
    });

    it("원천세를 떼고 보냈으면 뗀 금액이 더 가까운 대금에 붙인다", () => {
      const half = { ...part, amount: -500_000 };
      const slots = [{ ...open, sellerExpense: 1_000_000 }, { ...open, id: "c2", sellerExpense: 1_000_700 }];
      const result = plan(slots, 100_000, [], [half, { ...half, id: "p2", campaignId: "c2" }, { ...last, amount: -467_677 }]);
      expect(result.rows.filter((r) => r.campaignId).map((r) => [r.campaignId, r.seenInBank]).sort()).toEqual([["c1", null], ["c2", TODAY]]);
    });

    it("처리한 대금은 끝자리가 달라도 거래를 먼저 가져간다", () => {
      const paid = { ...closed, sellerExpense: 30_800 };
      const result = plan([{ ...open, id: "c2" }, paid], 100_000, [], [part, { ...part, id: "p2", campaignId: "c2" }, last]);
      expect([result.balance, result.soon.amount]).toEqual([80_000, 20_000]);
    });

    it("받을 돈과 묶음의 나머지도 여러 건의 합으로 찾는다", () => {
      const income = campaign({ ...NO_SUPPLIER, salesChannel: "BRAND_MALL", settlementSales: 80_000, expectedDepositDate: "2026-03-12", sellerExpense: 0 });
      const { counterparty } = plan([income], 1000).rows.find((r) => r.direction === "in")!;
      const got = (id: string, amount: number, link = {}) => move({ id, amount, counterparty, ...link });
      const moves = [got("a", 30_000, { campaignId: "c1", moneySlot: "deposit" }), got("b", 15_000), got("c", 35_000)];
      const row = plan([income], 1000, [], moves).rows.find((r) => r.campaignId && r.direction === "in");
      expect(row).toMatchObject({ amount: 50_000, seenInBank: "2026-03-09" });

      const member = { groupId: "g", groupName: "가상묶음" };
      const group = [{ ...open, ...member }, { ...open, ...member, id: "b" }];
      expect(plan(group, 100_000, [], [part, { ...last, id: "g1" }, { ...last, id: "g2", amount: -30_000 }]).soon.amount).toBe(0);
    });

    it("원천세와 끝자리 차이가 겹쳐도 다 보낸 것으로 본다", () => {
      const big = { ...closed, sellerExpense: 1_000_000 };
      const moves = [{ ...part, amount: -500_000, balance: 1_000_000 }, { ...last, amount: -466_500, balance: 533_500 }];
      expect(run(big, moves).balance).toBe(533_500);
      expect(remainderOf(1_000_000, 966_500)).toBe(0);
      expect(remainderOf(1_000_000, 960_000)).toBe(40_000);
    });

    it("같은 이름의 두 대금이 거래 하나를 함께 쓰지 않고, 처리한 대금이 먼저 쓴다", () => {
      const other = { ...open, id: "c2" };
      const result = plan([other, closed], 100_000, [], [part, { ...part, id: "p2", campaignId: "c2" }, last]);
      expect(result.balance).toBe(80_000);
      expect(result.soon.amount).toBe(20_000);
    });

    it("지난 거래 하나를 두 대금에 붙이지 않는다", () => {
      const other = campaign({ ...NO_SUPPLIER, id: "c2", sellerExpense: 20_000, expectedPayoutDate: "2026-03-12" });
      const result = plan([open, other], 100_000, [], [part], [], [{ ...last, at: "2026-02-25T01:00:00Z" }]);
      expect(result.rows.filter((r) => r.campaignId).map((r) => r.seenInBank).sort()).toEqual(["2026-02-25", null]);
      expect(result.soon.amount).toBe(20_000);
    });

    it("대금 칸마다 이어 둔 거래를 모두 더하고 돌려받은 돈은 뺀다", () => {
      const { targets } = buildMoneyTargets([open], TODAY);
      const back = { ...part, id: "m3", amount: 3_000 };
      expect(paidByKey([part, { ...part, id: "m2" }, back, last], targets)).toEqual(new Map([["c1:payout", 17_000]]));
    });

    it("묶음도 합계에서 남은 돈을 구한다", () => {
      const member = { groupId: "g", groupName: "가상묶음" };
      const result = plan([{ ...open, ...member }, { ...open, ...member, id: "b" }], 100_000, [], [part]);
      expect(slot(result)).toMatchObject({ amount: 50_000, partial: { total: 60_000, paid: 10_000 } });
    });
  });
});
