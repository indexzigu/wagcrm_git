import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  detectOrderSheet,
  parseOrderRows,
  readOrderWorkbook,
  summarizeForPreview,
  MAX_DATA_ROWS,
} from "./parse-order-sheet";

// Synthetic fixtures only — column titles mirror the two real brand formats seen 2026-12-06
// (design §11); every value below is invented.
function workbook(sheets: Record<string, unknown[][]>): Buffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

const OWN_MALL_HEADER = [
  "주문번호",
  "주문상품명",
  "상품옵션",
  "수량",
  "수령인",
  "수령인 휴대전화",
  "수령인 우편번호",
  "수령인 주소(전체)",
  "판매가",
  "결제일시(입금확인일)",
];

const NAVER_HEADER = [
  "상품주문번호",
  "수취인명",
  "상품명",
  "옵션정보",
  "수량",
  "수취인연락처1",
  "통합배송지",
  "구매자명",
  "구매자연락처",
  "결제일",
  "주문번호",
  "주문상태",
  "최종 상품별 총 주문금액",
];

function load(buffer: Buffer) {
  const wb = readOrderWorkbook(buffer);
  if (!wb.ok) throw new Error(wb.code);
  return wb.sheets;
}

describe("detectOrderSheet", () => {
  it("finds the order sheet and maps own-mall columns, recipient-only", () => {
    const sheets = load(
      workbook({
        정산내역: [["정산 요약"], ["합계", 1000]],
        전체배송내역: [OWN_MALL_HEADER, ["A-1", "테스트상품", "기본", 2, "가나다", "010-1111-2222", "01234", "서울 테스트로 1", 20000, "2026-09-01 10:00"]],
        반품내역: [OWN_MALL_HEADER],
      }),
    );
    const det = detectOrderSheet(sheets);
    expect(det.ok).toBe(true);
    if (!det.ok) return;
    expect(det.sheetName).toBe("전체배송내역");
    expect(det.returnSheets).toEqual(["반품내역"]);
    expect(det.mapping.orderKey).toBe(0);
    expect(det.mapping.option).toBe(2);
    expect(det.mapping.recipientPhone).toBe(5);
    expect(det.mapping.buyerPhone).toBeUndefined();
    expect(det.mapping.orderedAt).toBe(9);
    expect(det.mapping.amount).toBe(8);
  });

  it("finds a header below title rows (within the scan window)", () => {
    const sheets = load(
      workbook({
        주문서원본: [["브랜드 주문 내역"], [], ["기간: 테스트"], NAVER_HEADER, ["P-1", "가", "상품", "옵션A", 1, "010-1", "주소", "나", "010-2222-3333", "2026-09-01", "O-1", "배송완료", 15000]],
      }),
    );
    const det = detectOrderSheet(sheets);
    expect(det.ok && det.headerRow).toBe(3);
    if (!det.ok) return;
    expect(det.mapping.lineKey).toBe(0);
    expect(det.mapping.orderKey).toBe(10);
    expect(det.mapping.buyerPhone).toBe(8);
    expect(det.mapping.amount).toBe(12);
    expect(det.mapping.status).toBe(11);
  });

  it("reports HEADER_NOT_FOUND for a summary-only statement", () => {
    const sheets = load(workbook({ 정산서: [["판매상품", "총 금액"], ["상품", 1000]] }));
    expect(detectOrderSheet(sheets)).toEqual({ ok: false, code: "HEADER_NOT_FOUND" });
  });
});

describe("readOrderWorkbook", () => {
  it("returns FILE_UNREADABLE for garbage without echoing content", () => {
    expect(readOrderWorkbook(Buffer.from("not a spreadsheet \u0000\u0001"))).toEqual({
      ok: false,
      code: "FILE_UNREADABLE",
    });
  });
});

describe("parseOrderRows", () => {
  it("parses dates in several formats as KST and marks returns", () => {
    const sheets = load(
      workbook({
        전체배송내역: [
          OWN_MALL_HEADER,
          ["A-1", "상품", "옵션A", 2, "가", "010-1111-2222", "", "서울 테스트로 1", 20000, "2026-09-01 10:00"],
          ["A-2", "상품", "옵션B", 1, "나", "010-3333-4444", "", "부산 예시로 2", 10000, "2026.09.02"],
          ["A-3", "상품", "옵션A", 1, "다", "010-5555-6666", "", "대구 샘플로 3", 10000, 46268.5],
          ["", "", "", "", "", "", "", "", "", ""],
        ],
        반품내역: [OWN_MALL_HEADER, ["A-2", "상품", "옵션B", 1, "나", "010-3333-4444", "", "부산 예시로 2", 10000, "2026.09.02"]],
      }),
    );
    const det = detectOrderSheet(sheets);
    if (!det.ok) throw new Error("detect");
    const res = parseOrderRows(sheets, det);
    if (!res.ok) throw new Error(res.code);
    expect(res.lines).toHaveLength(3);
    const [a1, a2, a3] = res.lines;
    expect(a1.orderedAt.toISOString()).toBe("2026-09-01T01:00:00.000Z");
    expect(a2.orderedAt.toISOString()).toBe("2026-09-01T15:00:00.000Z");
    // Excel serial 46268.5 = 2026-09-03 12:00 wall clock, read as KST
    expect(a3.orderedAt.toISOString()).toBe("2026-09-03T03:00:00.000Z");
    expect(a1.optionLabel).toBe("상품 · 옵션A");
    expect(a1.amount).toBe(20000);
    expect(a2.excluded).toBe(true);
    expect(a1.excluded).toBe(false);
    expect(a1.identity.recipientPhone).toBe("010-1111-2222");
    expect(a1.identity.buyerPhone).toBeUndefined();
    expect(res.skipped).toBe(0);
  });

  it("excludes cancelled statuses and synthesizes stable keys when order numbers are missing", () => {
    const header = ["주문일", "옵션", "수량", "주문자", "연락처", "상태"];
    const rows = [header, ["2026-09-01", "옵션A", 1, "가", "010-1111-2222", "취소완료"], ["2026-09-01", "옵션A", 1, "나", "010-3333-4444", "배송완료"]];
    const sheets = load(workbook({ 주문: rows }));
    const det = detectOrderSheet(sheets);
    if (!det.ok) throw new Error("detect");
    const first = parseOrderRows(sheets, det);
    const second = parseOrderRows(load(workbook({ 주문: rows })), det);
    if (!first.ok || !second.ok) throw new Error("parse");
    expect(first.lines[0].excluded).toBe(true);
    expect(first.lines[1].excluded).toBe(false);
    expect(first.lines.map((l) => l.lineKey)).toEqual(second.lines.map((l) => l.lineKey));
    expect(new Set(first.lines.map((l) => l.orderKey)).size).toBe(2);
  });

  it("falls back to the date in the order number and excludes rows whose date cell says 반품", () => {
    const sheets = load(
      workbook({
        전체배송내역: [
          OWN_MALL_HEADER,
          ["20260831-0000001", "상품", "옵션A", 1, "가", "010-1111-2222", "", "서울 테스트로 1", 10000, null],
          ["20260901-0000002", "상품", "옵션A", 1, "나", "010-3333-4444", "", "서울 테스트로 2", 10000, "반품"],
        ],
      }),
    );
    const det = detectOrderSheet(sheets);
    if (!det.ok) throw new Error("detect");
    const res = parseOrderRows(sheets, det);
    if (!res.ok) throw new Error(res.code);
    expect(res.lines.map((l) => l.orderedAt.toISOString())).toEqual(["2026-08-30T15:00:00.000Z", "2026-08-31T15:00:00.000Z"]);
    expect(res.lines.map((l) => l.excluded)).toEqual([false, true]);
  });

  it("skips rows without date or quantity", () => {
    const sheets = load(workbook({ 주문: [["주문일", "옵션", "수량"], ["", "옵션A", 1], ["2026-09-01", "옵션A", ""], ["2026-09-01", "옵션A", 3]] }));
    const det = detectOrderSheet(sheets);
    if (!det.ok) throw new Error("detect");
    const res = parseOrderRows(sheets, det);
    expect(res.ok && res.lines.length).toBe(1);
    expect(res.ok && res.skipped).toBe(2);
  });

  it("rejects files above the row limit", () => {
    const rows: unknown[][] = [["주문일", "옵션", "수량"]];
    for (let i = 0; i <= MAX_DATA_ROWS; i += 1) rows.push(["2026-09-01", "옵션A", 1]);
    const sheets = load(workbook({ 주문: rows }));
    const det = detectOrderSheet(sheets);
    if (!det.ok) throw new Error("detect");
    expect(parseOrderRows(sheets, det)).toEqual({ ok: false, code: "TOO_MANY_ROWS" });
  });

  it("fails with MAPPING_INCOMPLETE when required columns are not mapped", () => {
    const sheets = load(workbook({ 주문: [["주문일", "옵션", "수량"], ["2026-09-01", "옵션A", 1]] }));
    expect(
      parseOrderRows(sheets, { sheetName: "주문", headerRow: 0, mapping: { option: 1 }, returnSheets: [] }),
    ).toEqual({ ok: false, code: "MAPPING_INCOMPLETE" });
  });
});

describe("summarizeForPreview", () => {
  it("summarizes without personal data", () => {
    const sheets = load(
      workbook({
        주문서원본: [
          NAVER_HEADER,
          ["P-1", "가", "상품", "옵션A", 2, "010-1", "주소", "나", "010-2222-3333", "2026-09-01", "O-1", "배송완료", 15000],
          ["P-2", "가", "상품", "옵션B", 1, "010-1", "주소", "나", "010-2222-3333", "2026-09-03", "O-1", "배송완료", 5000],
          ["P-3", "다", "상품", "옵션A", 1, "010-9", "주소", "라", "010-4444-5555", "2026-09-02", "O-2", "반품완료", 7000],
        ],
      }),
    );
    const det = detectOrderSheet(sheets);
    if (!det.ok) throw new Error("detect");
    const res = parseOrderRows(sheets, det);
    if (!res.ok) throw new Error("parse");
    const summary = summarizeForPreview(res.lines);
    expect(summary).toMatchObject({
      rows: 3,
      orders: 1,
      quantity: 3,
      amount: 20000,
      excludedRows: 1,
      dateFrom: "2026-09-01",
      dateTo: "2026-09-03",
      basis: "buyer",
    });
    expect(summary.byOption).toEqual([
      { label: "상품 · 옵션A", quantity: 2 },
      { label: "상품 · 옵션B", quantity: 1 },
    ]);
    expect(JSON.stringify(summary)).not.toMatch(/010-|가|나|라/);
  });
});

describe("HTML 표를 .xls 로 저장한 주문 파일", () => {
  // 0.20.3 은 HTML 날짜 칸을 Date 로 돌려주고, 빗금 표기는 시간대만큼 앞당긴다 — 줄이 빠지거나 하루 밀린다.
  const dates = [
    ["2026-12-24 13:30:15", "2026-12-24T04:30:15.000Z"],
    ["2026-12-24", "2026-12-23T15:00:00.000Z"],
    ["2026/12/24 08:05", "2026-12-23T23:05:00.000Z"],
    ["2026/12/24", "2026-12-23T15:00:00.000Z"],
    ["12/24/2026", "2026-12-23T15:00:00.000Z"],
    ["2026.12.24 23:10", "2026-12-24T14:10:00.000Z"],
    ["2026. 12. 24.", "2026-12-23T15:00:00.000Z"],
    ["2026. 12. 24. 13:30", "2026-12-24T04:30:00.000Z"],
    ["Dec 24, 2026", "2026-12-23T15:00:00.000Z"],
    ["24-Dec-2026 13:30", "2026-12-24T04:30:00.000Z"],
    ["24-Dec-26", "2026-12-23T15:00:00.000Z"],
    ["12-24-2026", "2026-12-23T15:00:00.000Z"],
  ] as const;

  it("날짜 표기와 상관없이 모든 줄을 같은 KST 시각으로 읽는다", () => {
    const row = (cells: string[]) => `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
    const html = `<html><body><table>${row(["주문번호", "상품명", "옵션정보", "수량", "결제일"])}${dates
      .map(([text], i) => row([`A-${i + 1}`, "상품", "옵션", "1,200", text]))
      .join("")}</table></body></html>`;
    const sheets = load(Buffer.from(html, "utf8"));
    const selection = detectOrderSheet(sheets);
    if (!selection.ok) throw new Error(selection.code);
    const parsed = parseOrderRows(sheets, selection);
    if (!parsed.ok) throw new Error(parsed.code);
    expect(parsed.skipped).toBe(0);
    expect(parsed.lines.map((line) => line.orderedAt.toISOString())).toEqual(dates.map(([, iso]) => iso));
    expect(parsed.lines.every((line) => line.quantity === 1200)).toBe(true);
  });

  it("날짜가 아닌 칸은 원문 글자 그대로 읽는다", () => {
    const texts = ["1:1", "12:30", "- 1", "5 PM", "1:30 PM"];
    const html = `<table><tr><td>옵션</td></tr>${texts.map((t) => `<tr><td>${t}</td></tr>`).join("")}</table>`;
    expect(load(Buffer.from(html, "utf8"))[0].rows.slice(1).map(([value]) => value)).toEqual(texts);
  });

  it("HTML 이 아닌 파일은 서식이 붙은 숫자 칸을 바꾸지 않는다", () => {
    const sheet = XLSX.utils.aoa_to_sheet([["주문번호", "상품명", "옵션정보", "수량", "결제일"], ["A-1", "상품", "옵션", 3, "2026-12-24"]]);
    sheet.D2.z = "00000";
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, "주문");
    expect(load(XLSX.write(wb, { type: "buffer", bookType: "ods" }) as Buffer)[0].rows[1][3]).toBe(3);
  });
});
