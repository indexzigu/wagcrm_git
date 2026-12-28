import { describe, expect, it } from "vitest";
import {
  LEDGER_CATEGORIES,
  isReadyForBook,
  isSheetPaste,
  parseBankPaste,
  parseSheetPaste,
  suggestCategory,
  usualEvidence,
  evidenceOf,
  spenderOf,
  toBookLines,
  toJournal,
  type LedgerRow,
} from "@/lib/ledger-book";
import { buildLedgerSheets } from "@/lib/ledger-workbook";
import { parseLedgerYear } from "@/lib/ledger-year";

const line = (...cells: string[]) => cells.join("\t");
const row = (over: Partial<LedgerRow>): LedgerRow => ({
  id: "a", date: "2027-01-05", amount: -11000, counterparty: "가나상사", method: "체크", category: null, evidence: null, confirmed: true, ...over,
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

describe("suggestCategory", () => {
  it("병원과 약국은 장부에서 빼는 분류를 추천한다", () => {
    expect(suggestCategory(row({ counterparty: "튼튼의원" }), [])).toMatchObject({ category: "PERSONAL" });
  });

  it("같은 거래처에 지난번 고른 분류가 이름보다 먼저다. 들어온 돈과 나간 돈은 따로 본다", () => {
    const learned = [{ counterparty: "튼튼의원", deposit: false, category: "GOODS", evidence: "TAX_INVOICE", method: "체크" }] as const;
    expect(suggestCategory(row({ counterparty: "튼튼의원" }), learned)).toEqual({ category: "GOODS", evidence: "TAX_INVOICE" });
    expect(suggestCategory(row({ counterparty: "튼튼의원", amount: 3000 }), learned)).toBeNull();
  });

  it("하이패스 충전은 차량이고, 증권 계좌에서 온 돈은 매출이 아니다", () => {
    expect(suggestCategory({ amount: -1, counterparty: "예시하이플러스", method: "체크" }, [])?.category).toBe("VEHICLE");
    expect(suggestCategory({ amount: 1, counterparty: "(주)카카오페이증권", method: "타행이체" }, [])).toBeNull();
  });

  it("해외 카드 결제의 증빙은 해외 결제다", () => {
    const evidence = (counterparty: string, method = "체크") => usualEvidence({ counterparty, method });
    expect([evidence("EXAMPLE*VIDEO TOKYO JP"), evidence("EXAMPLE COFFEE CO"), evidence("예시상점"), evidence("EXAMPLE US", "인터넷")]).toEqual([
      "OVERSEAS", "CARD", "CARD", null,
    ]);
  });

  it("카드 결제와 그 취소는 분류 전에도 카드가 증빙이다. 가게를 알 수 없는 취소는 비워 둔다. 고른 증빙이 먼저고, 개인 지출과 이체에는 넣지 않는다", () => {
    const evidence = (over: Partial<LedgerRow>) => evidenceOf(row(over));
    expect([
      evidence({}),
      evidence({ amount: 11000, method: "취소", category: "GOODS" }),
      evidence({ amount: 11000, method: "정정", counterparty: "260101체크취소" }),
      evidence({ category: "GOODS", evidence: "TAX_INVOICE" }),
      evidence({ category: "PERSONAL" }),
      evidence({ amount: 11000, method: "정정" }),
      evidence({ method: "인터넷" }),
    ]).toEqual(["CARD", "CARD", null, "TAX_INVOICE", null, null, null]);
  });

  it("온라인·자동 결제는 대표가 쓴 것으로 두고, 매장 결제는 짐작하지 않는다. 고른 것이 먼저다", () => {
    const spender = (counterparty: string, method = "체크", spentBy: "OWNER" | "STAFF" | null = null) =>
      spenderOf({ amount: method === "체크" ? -1000 : 1000, counterparty, method, spentBy });
    expect([
      spender("쿠팡 주식회사"),
      spender("쿠팡 주식회사", "체크", "STAFF"),
      spender("EXAMPLE*VIDEO TOKYO JP"),
      spender("예시편의점"),
      spender("쿠팡 주식회사", "취소"),
      spender("예시편의점", "취소", "STAFF"),
      spender("260101체크취소", "정정", "STAFF"),
      spender("홍길동", "타행이체", "STAFF"),
    ]).toEqual(["OWNER", "STAFF", "OWNER", null, null, "STAFF", "STAFF", null]);
  });

  it("모르는 거래처는 추천하지 않는다", () => {
    expect(suggestCategory(row({}), [])).toBeNull();
  });
});

const totals = (lines: ReturnType<typeof toBookLines>) =>
  lines.reduce(
    (sum, { category, supply }) => {
      const { kind } = LEDGER_CATEGORIES[category];
      return kind === "excluded" ? sum : { ...sum, [kind]: sum[kind] + supply };
    },
    { income: 0, expense: 0 },
  );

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
    expect(totals(toBookLines(rows))).toEqual({ income: 100000, expense: 10000 - 1000 + 5000 });
  });

  it("증빙을 고르지 않은 거래는 장부에 넣지 않는다", () => {
    expect(isReadyForBook({ category: "GOODS", evidence: null, confirmed: true })).toBe(false);
    expect(isReadyForBook({ category: "PERSONAL", evidence: null, confirmed: true })).toBe(true);
    expect(isReadyForBook({ category: "GOODS", evidence: "CARD", confirmed: false })).toBe(false);
    expect(toBookLines([row({ category: "GOODS" })])).toEqual([]);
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
    const [book] = toBookLines([row({ counterparty: "OPENAI", ...suggestCategory(row({ counterparty: "OPENAI" }), []) })]);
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
    expect(totals(lines).expense).toBe(1000000);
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

describe("parseSheetPaste", () => {
  const HEAD = "구분\t내용\t적요\t분개\t결제수단\t입금기관\t입금정보\t이체일자\t금액\t출금기관";
  const line = (kind: string, note: string, party: string, pay: string, day: string, price: string, bank = "") =>
    [kind, note, party, "", pay, "", "", day, price, bank].join("\t");

  it("나간 돈은 음수로, 들어온 돈은 양수로 읽고 시트 순서를 지킨다", () => {
    const text = [HEAD, line("출금", "가상상품 1차", "가상셀러", "현금", "25-08-07", "1,234"), line("입금", "", "（주）가상+상사", "", "25-08-07", "-5,678")].join("\n");
    expect(isSheetPaste(text)).toBe(true);
    const { rows, unreadable } = parseSheetPaste(text);
    expect(unreadable).toEqual([]);
    expect(rows.map((row) => [row.amount, row.counterparty, row.method])).toEqual([
      [-1234, "가상셀러 (가상상품 1차)", "현금"],
      [5678, "(주)가상 상사", ""],
    ]);
    expect(rows.map((row) => row.occurredAt.toISOString())).toEqual(["2025-08-06T15:00:00.000Z", "2025-08-06T15:00:01.000Z"]);
  });

  it("같은 날 같은 금액은 따로 두고, 이름을 고쳐도 식별값은 그대로다", () => {
    const keys = (name: string) => parseSheetPaste([line("출금", name, "", "카드", "26-06-27", "100"), line("출금", name, "", "카드", "26-06-27", "100")].join("\n")).rows.map((row) => row.bankKey);
    expect(new Set(keys("가")).size).toBe(2);
    expect(keys("나")).toEqual(keys("가"));
  });

  it("다른 은행이 적힌 카드는 사업용 카드로 치지 않고, 카드 거래는 가게 이름만 남긴다", () => {
    const [business, other] = parseSheetPaste([line("출금", "식대", "가상식당", "카드", "26-06-27", "100"), line("출금", "식대", "가상식당", "카드", "26-06-27", "200", "신한")].join("\n")).rows;
    expect([business.method, business.counterparty]).toEqual(["체크", "가상식당"]);
    expect([other.method, usualEvidence(other)]).toEqual(["카드 신한", null]);
    // 가게 이름이 없는 카드 줄의 메모는 분류를 묻는 곳으로 보내지 않는다.
    expect(parseSheetPaste(line("출금", "가상인 식대", "", "카드", "26-06-27", "100")).rows[0].method).toBe("카드");
  });

  it("날짜나 금액이 없거나 구분과 부호가 어긋난 줄은 넣지 않고 남긴다", () => {
    const bad = [line("출금", "가", "", "", "", "100"), line("출금", "가", "", "", "26-02-30", "100"), line("출금", "가", "", "", "26-02-01", "-100"), line("입금", "가", "", "", "26-02-01", "0")];
    expect(parseSheetPaste(bad.join("\n"))).toEqual({ rows: [], unreadable: bad });
  });
});
