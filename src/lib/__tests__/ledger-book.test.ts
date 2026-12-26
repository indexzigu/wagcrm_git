import { describe, expect, it } from "vitest";
import {
  groupUnconfirmed,
  parseBankPaste,
  summarizeBook,
  toBookLines,
  toJournal,
  type LedgerRow,
} from "@/lib/ledger-book";
import { buildLedgerSheets } from "@/lib/ledger-workbook";
import { parseLedgerYear } from "@/lib/ledger-year";

const line = (...cells: string[]) => cells.join("\t");
const row = (over: Partial<LedgerRow>): LedgerRow => ({
  id: "a", date: "2027-01-05", amount: -11000, counterparty: "가나상사", method: "체크", category: null, evidence: null, ...over,
});

describe("parseBankPaste", () => {
  it("시트에서 복사한 줄을 읽고 표기 차이를 지운다", () => {
    const { rows, repeated, unreadable } = parseBankPaste(
      [
        line("거래일자", "거래시간", "출금액", "입금액", "잔액", "거래내용", "거래구분", "거래점", "적요"),
        line("2026-12-01", "9:05:07", "12,000", "", "88,000", "", "체크", "", "가나（상사）+본점"),
        line("26-12-02", "10:00:00", "0", "5000", "93000", "다라상회", "타행이체", "", ""),
        "",
      ].join("\n"),
    );
    expect({ repeated, unreadable }).toEqual({ repeated: 0, unreadable: [] });
    expect(rows.map(({ bankKey, amount, counterparty }) => ({ bankKey, amount, counterparty }))).toEqual([
      { bankKey: "2026-12-01|09:05:07|12000|0|88000", amount: -12000, counterparty: "가나(상사) 본점" },
      { bankKey: "2026-12-02|10:00:00|0|5000|93000", amount: 5000, counterparty: "다라상회" },
    ]);
    expect(rows[0].occurredAt.toISOString()).toBe("2026-12-01T00:05:07.000Z");
  });

  it("같은 거래는 한 번만, 잔액이 다른 같은 금액 거래는 둘 다 남긴다", () => {
    const first = line("2026-12-01", "09:00:00", "2000", "0", "8000", "가", "체크", "", "가");
    const second = line("2026-12-01", "09:00:00", "2000", "0", "6000", "가", "체크", "", "가");
    const { rows, repeated } = parseBankPaste([first, second, first].join("\n"));
    expect(rows).toHaveLength(2);
    expect(repeated).toBe(1);
  });

  it("금액·날짜·잔액을 알 수 없는 줄은 추측하지 않고 그대로 돌려준다", () => {
    const { rows, unreadable } = parseBankPaste(
      [
        line("2026-02-30", "09:00:00", "100", "0", "1", "가", "체크", "", ""),
        line("2026-12-01", "09:00:00", "약 100", "0", "1", "가", "체크", "", ""),
        line("2026-12-01", "09:00:00", "100", "0", "", "가", "체크", "", ""),
        line("2026-12-01", "09:00:00", "100", "0"),
      ].join("\n"),
    );
    expect(rows).toEqual([]);
    expect(unreadable).toHaveLength(4);
    expect(unreadable[3]).toBe(line("2026-12-01", "09:00:00", "100", "0"));
  });
});

describe("groupUnconfirmed", () => {
  it("병원과 약국은 장부에서 빼는 분류를 추천한다", () => {
    const [group] = groupUnconfirmed([row({ counterparty: "튼튼의원" })]);
    expect(group).toMatchObject({ category: "PERSONAL", suggestedBy: "name" });
  });

  it("같은 거래처를 가장 최근에 확인한 분류를 따른다", () => {
    const groups = groupUnconfirmed([
      row({ id: "1", date: "2027-01-01", category: "SUPPLIES", evidence: "CARD" }),
      row({ id: "2", date: "2027-02-01", category: "GOODS", evidence: "TAX_INVOICE" }),
      row({ id: "3", date: "2027-03-01" }),
      row({ id: "4", date: "2027-03-02", amount: 3000 }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ category: "GOODS", evidence: "TAX_INVOICE", suggestedBy: "history", total: -11000 });
    expect(groups[1]).toMatchObject({ category: null, suggestedBy: null, deposit: true });
  });
});

describe("장부 행과 분개", () => {
  const rows = [
    row({ id: "1", amount: 110000, category: "COMMISSION", evidence: "TAX_INVOICE" }),
    row({ id: "2", amount: -11000, category: "GOODS", evidence: "TAX_INVOICE" }),
    row({ id: "3", amount: 1100, category: "GOODS", evidence: "TAX_INVOICE" }),
    row({ id: "4", amount: -5000, category: "ENTERTAIN", evidence: "CARD" }),
    row({ id: "5", amount: -7000, category: "PERSONAL" }),
    row({ id: "6", amount: -999999 }),
  ];

  it("확인한 줄만 더하고, 환불은 비용에서 빼고, 개인 지출은 넣지 않는다", () => {
    expect(summarizeBook(toBookLines(rows))).toEqual({ income: 100000, expense: 10000 - 1000 + 5000 });
  });

  it("차변과 대변의 합이 같고 통장 증감과 맞는다", () => {
    const journal = toJournal(toBookLines(rows));
    const sum = (key: "debit" | "credit", account?: string) =>
      journal.reduce((total, item) => (account && item.account !== account ? total : total + item[key]), 0);
    expect(sum("debit")).toBe(sum("credit"));
    expect(sum("debit", "보통예금") - sum("credit", "보통예금")).toBe(110000 - 11000 + 1100 - 5000 - 7000);
    expect(journal.every((item) => item.debit >= 0 && item.credit >= 0)).toBe(true);
  });

  it("해외 결제에서는 돌려받을 부가세를 만들지 않는다", () => {
    const [group] = groupUnconfirmed([row({ counterparty: "OPENAI" })]);
    const [book] = toBookLines([row({ counterparty: "OPENAI", category: group.category, evidence: group.evidence })]);
    expect(book).toMatchObject({ category: "SERVICE_FEE", supply: 11000, vat: 0 });
  });

  it("판매는 증빙이 없어도 부가세를 나누고, 면세면 나누지 않는다", () => {
    const [plain, exempt] = toBookLines([
      row({ amount: 110000, category: "SALES", evidence: "NONE" }),
      row({ amount: 110000, category: "SALES", evidence: "EXEMPT" }),
    ]);
    expect([plain.vat, exempt.vat]).toEqual([10000, 0]);
  });

  it("원천징수는 떼기 전 금액이 비용이고, 세금을 내면 예수금이 비워진다", () => {
    const lines = toBookLines([
      row({ amount: -967000, category: "SELLER_FEE", evidence: "WITHHOLDING" }),
      row({ date: "2027-02-10", amount: -33000, category: "WITHHOLDING_PAID" }),
    ]);
    expect(summarizeBook(lines).expense).toBe(1000000);
    const held = toJournal(lines).filter((item) => item.account === "예수금");
    expect(held.map((item) => item.debit - item.credit)).toEqual([-33000, 33000]);
  });

  it("2026년은 간편장부, 2027년부터는 통합장부 모양이다", () => {
    expect(buildLedgerSheets(2026, rows).map((sheet) => sheet.name)).toEqual(["간편장부"]);
    const sheets = buildLedgerSheets(2027, rows);
    expect(sheets.map((sheet) => sheet.name)).toEqual(["2_매출장", "3_매입_비용장", "분개장"]);
    expect(sheets.map((sheet) => sheet.rows.length)).toEqual([2, 4, expect.any(Number)]);
    for (const sheet of [...sheets, ...buildLedgerSheets(2026, rows)]) {
      expect(new Set(sheet.rows.map((cells) => cells.length)).size).toBe(1);
    }
  });
});

describe("parseLedgerYear", () => {
  it("한국 시간의 올해를 넘거나 2026년보다 앞이면 올해로 본다", () => {
    const now = new Date("2026-12-31T15:00:00Z"); // 한국은 이미 2027년
    expect(parseLedgerYear(null, now)).toBe(2027);
    expect(parseLedgerYear("2026", now)).toBe(2026);
    expect(parseLedgerYear("2028", now)).toBe(2027);
    expect(parseLedgerYear("2025", now)).toBe(2027);
  });
});
