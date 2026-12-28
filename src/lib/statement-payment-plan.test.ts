// 정산서 대금 → 캠페인 대조. 이름·금액은 지어낸 값이다(공개 레포).
import { describe, expect, it } from "vitest";
import { planStatementPayments, statementPaymentFingerprint, type PaymentUnit, type StatementForPlan } from "./statement-payment-plan";

let seq = 0;
function unit(over: Partial<PaymentUnit> & { sales?: Array<[number | null, number | null]>; goods?: number | null } = {}): PaymentUnit {
  const key = `u${++seq}`;
  const { sales = [[1_000_000, 450_000]], goods = null, ...rest } = over;
  return {
    unitKey: key,
    groupId: sales.length > 1 ? key : null,
    partnerName: "브랜드A",
    sellerLabels: ["가나다"],
    periodStart: new Date("2026-09-05T00:00:00Z"),
    periodEnd: new Date("2026-09-12T00:00:00Z"),
    payoutDate: "2026-10-20",
    payoutCompleted: false,
    ended: true,
    members: sales.map(([actualSales, settlementSales], i) => ({
      campaignId: `${key}-${i}`, name: `상품${i}`, actualSales, settlementSales, goodsCost: goods,
    })),
    ...rest,
  };
}

function statement(amount: number, over: Partial<StatementForPlan> & { month?: string; due?: string | null; seller?: string } = {}): StatementForPlan {
  const { month = "2026-09", due = "2026-10-20", seller = "가나다", ...rest } = over;
  return {
    promotionLabel: `${Number(month.slice(5))}월 ${seller}님 공구`,
    subject: `[브랜드A] 26년 ${Number(month.slice(5))}월 ${seller}님 마감정산서`,
    counterpartyLabel: "브랜드A",
    receivedAt: `${month}-28T00:00:00.000Z`,
    outgoingPayment: { yearMonth: month, amount, dueDate: due },
    ...rest,
  };
}

describe("planStatementPayments", () => {
  it("셀러·거래처·금액이 맞으면 정산서 금액과 날짜를 제안한다", () => {
    const { proposals } = planStatementPayments({ units: [unit()], statements: [statement(550_000)] });
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ totalKrw: 550_000, payoutDate: "2026-10-20", sellerMatched: true });
  });

  it("금액이 캠페인 매출과 맞지 않으면 제안하지 않는다", () => {
    expect(planStatementPayments({ units: [unit()], statements: [statement(560_000)] })).toEqual({ proposals: [], unmatched: 1, ambiguous: 0 });
  });

  it("그룹은 멤버별로 나누고, 100원 미만 차이는 가장 큰 멤버가 받아 합이 정산서 금액과 같다", () => {
    const u = unit({ sales: [[600_000, 300_000], [200_000, 100_000], [0, 0]] });
    const { proposals } = planStatementPayments({ units: [u], statements: [statement(399_950)] });
    expect(proposals[0].members.map((m) => m.goodsCostKrw)).toEqual([299_950, 100_000, 0]);
  });

  it("두 달에 나뉜 정산서는 합계로 맞추고 마지막 지급일을 쓰며 달별 내역을 남긴다", () => {
    const u = unit({ periodEnd: new Date("2026-10-03T00:00:00Z") });
    const { proposals } = planStatementPayments({
      units: [u],
      statements: [statement(350_000, { month: "2026-10", due: "2026-11-30" }), statement(200_000)],
    });
    expect(proposals[0]).toMatchObject({ totalKrw: 550_000, payoutDate: "2026-11-30" });
    expect(proposals[0].lines.map((l) => [l.yearMonth, l.amountKrw, l.dueDate])).toEqual([
      ["2026-09", 200_000, "2026-10-20"],
      ["2026-10", 350_000, "2026-11-30"],
    ]);
  });

  it("한 달 치만 온 상태면 합이 모자라 기다린다", () => {
    expect(planStatementPayments({ units: [unit()], statements: [statement(200_000)] }).unmatched).toBe(1);
  });

  it("셀러 이름이 달라도 원 단위까지 같은 정산서가 하나뿐이면 표시를 달아 제안한다", () => {
    const u = unit({ sellerLabels: ["새이름"] });
    expect(planStatementPayments({ units: [u], statements: [statement(550_000)] }).proposals[0].sellerMatched).toBe(false);
    expect(planStatementPayments({ units: [u], statements: [statement(550_010)] }).unmatched).toBe(1);
  });

  describe("활동명만 같은 두 셀러", () => {
    const a = (over: Parameters<typeof unit>[0] = {}) => unit({ sellerLabels: ["가나다 홍길동"], sellerLooseLabels: ["가나다 홍길동", "가나다"], ...over });
    const b = (over: Parameters<typeof unit>[0] = {}) => unit({ sellerLabels: ["가나다 김철수"], sellerLooseLabels: ["가나다 김철수", "가나다"], ...over });

    it("혼자면 활동명만 적힌 정산서도 이 셀러 것으로 본다", () => {
      expect(planStatementPayments({ units: [a()], statements: [statement(550_000)] }).proposals[0].sellerMatched).toBe(true);
    });

    it("다른 셀러의 통째 이름이 적힌 정산서는 금액이 같아도 제안하지 않는다", () => {
      const units = [a(), b({ sales: [[null, null]] })];
      expect(planStatementPayments({ units, statements: [statement(550_000, { seller: "가나다 김철수" })] })).toEqual({ proposals: [], unmatched: 0, ambiguous: 1 });
    });

    it("다른 셀러의 정산서가 섞여도 자기 이름이 적힌 두 달 치 합계는 그대로 맞는다", () => {
      const units = [a(), b({ sales: [[700_000, 400_000]] })];
      const own = { seller: "가나다 홍길동" };
      const { proposals } = planStatementPayments({
        units,
        statements: [statement(200_000, own), statement(350_000, { ...own, month: "2026-10" }), statement(300_000, { seller: "가나다 김철수" })],
      });
      expect(proposals.map((p) => [p.totalKrw, p.sellerMatched])).toEqual([[550_000, true], [300_000, true]]);
    });

    it("다른 셀러의 캠페인을 읽지 못했어도 그 통째 이름이 적힌 정산서는 우리 것으로 믿지 않는다", () => {
      const other = { seller: "가나다 김철수" };
      expect(planStatementPayments({ units: [a()], statements: [statement(550_000, other)] }).proposals[0].sellerMatched).toBe(false);
      expect(planStatementPayments({ units: [a()], statements: [statement(550_050, other)] }).proposals).toEqual([]);
    });

    it("통째 이름으로 합이 맞으면 활동명만 적힌 다른 회차 정산서가 와도 그대로 맞는다", () => {
      const own = { seller: "가나다 홍길동" };
      const { proposals } = planStatementPayments({
        units: [a()],
        statements: [statement(200_000, own), statement(350_000, { ...own, month: "2026-10" }), statement(90_000)],
      });
      expect(proposals.map((p) => [p.totalKrw, p.sellerMatched])).toEqual([[550_000, true]]);
    });

    it("활동명만 적혀 있어 누구 것인지 모르면 제안하지 않는다", () => {
      expect(planStatementPayments({ units: [a(), b({ sales: [[null, null]] })], statements: [statement(550_000)] }).proposals).toEqual([]);
    });
  });

  it("이미 금액을 넣은 캠페인의 정산서는 다른 캠페인에 제안하지 않는다", () => {
    const paid = unit({ goods: 550_000, payoutCompleted: true });
    const open = unit({ sellerLabels: ["다른셀러"] });
    expect(planStatementPayments({ units: [paid, open], statements: [statement(550_000)] })).toEqual({ proposals: [], unmatched: 0, ambiguous: 1 });
  });

  it("이미 넣은 캠페인과 같은 셀러의 다음 달 정산서는 금액이 맞는 쪽에만 붙는다", () => {
    const paid = unit({ goods: 700_000, sales: [[1_300_000, 600_000]], payoutCompleted: true });
    const open = unit({ sellerLabels: ["새이름"], periodEnd: new Date("2026-10-03T00:00:00Z") });
    const { proposals } = planStatementPayments({
      units: [paid, open],
      statements: [statement(700_000), statement(550_000, { month: "2026-10", due: "2026-11-30" })],
    });
    expect(proposals.map((p) => [p.unit.unitKey, p.totalKrw])).toEqual([[open.unitKey, 550_000]]);
  });

  it("정산서에 적힌 셀러의 캠페인이 아직 매출이 비어 있으면, 금액만 같은 다른 셀러에 제안하지 않는다", () => {
    const named = unit({ sales: [[null, null]] });
    const other = unit({ sellerLabels: ["다른셀러"] });
    expect(planStatementPayments({ units: [named, other], statements: [statement(550_000)] })).toEqual({ proposals: [], unmatched: 0, ambiguous: 1 });
  });

  it("두 캠페인에 똑같이 맞으면 어느 쪽에도 제안하지 않는다", () => {
    expect(planStatementPayments({ units: [unit(), unit()], statements: [statement(550_000)] })).toEqual({ proposals: [], unmatched: 0, ambiguous: 2 });
  });

  it("고쳐서 다시 보낸 정산서는 늦게 온 것만 쓴다", () => {
    const { proposals } = planStatementPayments({
      units: [unit()],
      statements: [statement(550_000, { receivedAt: "2026-10-02T00:00:00Z" }), statement(540_000, { receivedAt: "2026-10-01T00:00:00Z" })],
    });
    expect(proposals[0].totalKrw).toBe(550_000);
  });

  it.each([
    ["다른 거래처", { partnerName: "브랜드B" }],
    ["판매 중", { ended: false }],
    ["지급 완료", { payoutCompleted: true }],
    ["먼 달", { periodStart: new Date("2026-05-01T00:00:00Z"), periodEnd: new Date("2026-05-08T00:00:00Z") }],
    ["매출 모름", { sales: [[null, 450_000]] as Array<[number | null, number | null]> }],
    ["합산 이관(0)", { goods: 0 }],
  ])("%s 캠페인에는 제안하지 않는다", (_, over) => {
    expect(planStatementPayments({ units: [unit(over)], statements: [statement(550_000)] }).proposals).toEqual([]);
  });

  it("날짜를 못 읽은 정산서가 있으면 지급일을 비워 둔다", () => {
    expect(planStatementPayments({ units: [unit()], statements: [statement(550_000, { due: null })] }).proposals[0].payoutDate).toBeNull();
  });

  it("지문은 내용이 같으면 같고, 적힌 지급 예정일이 바뀌면 달라진다", () => {
    const u = unit();
    const of = (x: PaymentUnit) => statementPaymentFingerprint(planStatementPayments({ units: [x], statements: [statement(550_000)] }).proposals[0]);
    expect(of(u)).toBe(of({ ...u }));
    expect(of(u)).not.toBe(of({ ...u, payoutDate: null }));
  });
});
