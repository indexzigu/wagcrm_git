/**
 * Brand order-list file → order lines (pure). Owner uploads the file a brand sends at
 * settlement (design docs/private/specs/2026-12-06-brand-order-upload-buyer-identity-design.md).
 *
 * Formats differ per brand (design §11): an own-mall export (recipient columns only, returns in a
 * separate 「반품내역」 sheet) and a Naver order-sheet export (buyer phone, status column). So the
 * header is detected by a synonym table and the owner confirms the mapping in a preview.
 *
 * ⛔ PII: the rows carry names, phones and addresses. Nothing here logs, and failures are fixed
 * codes only — never a cell value, sheet text or library error message (library messages can
 * quote cells). Callers encrypt `identity` before storing (match-keys.ts).
 */
import * as XLSX from "xlsx";
import { restoreHtmlDateSerials } from "@/lib/xlsx-date-cells";
import type { IdentityInput } from "@/lib/buyer-identity/match-keys";
import { normalizePhone } from "@/lib/buyer-identity/normalize";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_DATA_ROWS = 5000;
export const HEADER_SCAN_ROWS = 15;

export type OrderColumn =
  | "orderedAt"
  | "orderKey"
  | "lineKey"
  | "product"
  | "option"
  | "quantity"
  | "amount"
  | "status"
  | "buyerName"
  | "buyerPhone"
  | "recipientName"
  | "recipientPhone"
  | "address"
  | "addressDetail"
  | "zipCode";

/** Column index (0-based) per field. */
export type ColumnMapping = Partial<Record<OrderColumn, number>>;

export type OrderSheetGrid = { sheetName: string; rows: unknown[][] };

export type OrderSheetSelection = {
  sheetName: string;
  headerRow: number;
  mapping: ColumnMapping;
  /** Sheets listing returned/cancelled orders with the same columns (e.g. 「반품내역」). */
  returnSheets: string[];
};

export type ParseFailureCode =
  | "FILE_UNREADABLE"
  | "FILE_ENCRYPTED"
  | "HEADER_NOT_FOUND"
  | "MAPPING_INCOMPLETE"
  | "TOO_MANY_ROWS"
  | "NO_ROWS";

export type ParsedOrderLine = {
  orderKey: string;
  lineKey: string;
  orderedAt: Date;
  optionLabel: string;
  quantity: number;
  amount: number | null;
  rawStatus: string | null;
  excluded: boolean;
  identity: IdentityInput;
};

/**
 * Header synonyms, matched after removing whitespace. Order matters inside a list only for
 * readability — the first column whose header matches any synonym wins, and a column is
 * claimed by one field only. Exact titles from real brand files come first.
 */
const SYNONYMS: ReadonlyArray<readonly [OrderColumn, readonly string[]]> = [
  ["lineKey", ["상품주문번호", "품목별주문번호", "주문상세번호"]],
  ["orderKey", ["주문번호"]],
  ["orderedAt", ["결제일시(입금확인일)", "결제일시", "결제일", "주문일시", "주문일자", "주문일", "구매일시", "구매일"]],
  ["product", ["주문상품명", "상품명", "판매상품"]],
  ["option", ["상품옵션", "옵션정보", "옵션명", "옵션"]],
  ["quantity", ["수량", "주문수량", "구매수량"]],
  ["amount", ["최종상품별총주문금액", "결제금액", "주문금액", "총주문금액", "판매금액", "판매가"]],
  ["status", ["주문상태", "처리상태", "상태"]],
  ["buyerName", ["구매자명", "구매자", "주문자명", "주문자"]],
  ["buyerPhone", ["구매자연락처", "구매자휴대전화", "구매자전화번호", "주문자연락처", "주문자휴대전화", "연락처"]],
  ["recipientName", ["수취인명", "수취인", "수령인명", "수령인", "받는분"]],
  ["recipientPhone", ["수취인연락처1", "수취인연락처", "수령인휴대전화", "수령인연락처", "받는분연락처"]],
  ["address", ["통합배송지", "수령인주소(전체)", "배송지주소", "배송지", "주소", "기본주소"]],
  ["addressDetail", ["상세주소"]],
  ["zipCode", ["수령인우편번호", "우편번호"]],
];

const REQUIRED: readonly OrderColumn[] = ["orderedAt", "quantity"];
const RETURN_SHEET = /반품|취소|환불/;
const EXCLUDED_STATUS = /취소|반품|환불/;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);

const compact = (value: unknown) => String(value ?? "").replace(/\s+/g, "");

export function readOrderWorkbook(
  buffer: Buffer,
): { ok: true; sheets: OrderSheetGrid[] } | { ok: false; code: "FILE_UNREADABLE" | "FILE_ENCRYPTED" } {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: "buffer", cellDates: false });
  } catch (error) {
    // Message text is inspected, never surfaced (it can quote cells).
    const message = error instanceof Error ? error.message : "";
    return { ok: false, code: /password/i.test(message) ? "FILE_ENCRYPTED" : "FILE_UNREADABLE" };
  }
  restoreHtmlDateSerials(wb);
  const sheets = wb.SheetNames.map((sheetName) => ({
    sheetName,
    rows: XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], { header: 1, raw: true, defval: null }),
  }));
  // A non-spreadsheet buffer can "parse" as a one-cell CSV; treat a file with no table as unreadable.
  if (!sheets.some((sheet) => sheet.rows.length > 1)) return { ok: false, code: "FILE_UNREADABLE" };
  return { ok: true, sheets };
}

function mapHeaderRow(row: unknown[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const claimed = new Set<number>();
  for (const [field, words] of SYNONYMS) {
    for (const word of words) {
      const index = row.findIndex((cell, i) => !claimed.has(i) && compact(cell) === word);
      if (index >= 0) {
        mapping[field] = index;
        claimed.add(index);
        break;
      }
    }
  }
  return mapping;
}

function hasRequired(mapping: ColumnMapping): boolean {
  return REQUIRED.every((field) => mapping[field] !== undefined) && (mapping.option !== undefined || mapping.product !== undefined);
}

export function detectOrderSheet(
  sheets: OrderSheetGrid[],
): ({ ok: true; headers: string[] } & OrderSheetSelection) | { ok: false; code: "HEADER_NOT_FOUND" } {
  let best: { sheetName: string; headerRow: number; mapping: ColumnMapping; headers: string[]; score: number } | null = null;
  for (const sheet of sheets) {
    if (RETURN_SHEET.test(sheet.sheetName)) continue;
    const limit = Math.min(sheet.rows.length, HEADER_SCAN_ROWS);
    for (let r = 0; r < limit; r += 1) {
      const row = sheet.rows[r] ?? [];
      const mapping = mapHeaderRow(row);
      if (!hasRequired(mapping)) continue;
      const score = Object.keys(mapping).length;
      if (!best || score > best.score) {
        best = { sheetName: sheet.sheetName, headerRow: r, mapping, score, headers: row.map((cell) => String(cell ?? "").trim()) };
      }
      break;
    }
  }
  if (!best) return { ok: false, code: "HEADER_NOT_FOUND" };
  const returnSheets = sheets
    .filter((sheet) => RETURN_SHEET.test(sheet.sheetName))
    .filter((sheet) => sheet.rows.slice(0, HEADER_SCAN_ROWS).some((row) => hasRequired(mapHeaderRow(row ?? []))))
    .map((sheet) => sheet.sheetName);
  return { ok: true, sheetName: best.sheetName, headerRow: best.headerRow, mapping: best.mapping, headers: best.headers, returnSheets };
}

/** KST wall-clock parts → UTC instant. */
function kstDate(y: number, m: number, d: number, hh = 0, mm = 0, ss = 0): Date | null {
  const ms = Date.UTC(y, m - 1, d, hh, mm, ss) - KST_OFFSET_MS;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) || m < 1 || m > 12 || d < 1 || d > 31 ? null : date;
}

/** `Dec 24, 2026` · `24-Dec-26` · `12-24-2026`(월-일-연, 뒤에 시각 가능) — xlsx 0.20.3 이 날짜로 바꾸지 않고 글자로 넘기는 표기. */
const LOOSE_TEXT_DATE =
  /^(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}[-\s](?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[-\s](?:\d{4}|\d{2})|\d{1,2}-\d{1,2}-\d{4})(?:,?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?)?$/i;

/** 서버 시간대로 해석된 Date 의 벽시계 숫자를 KST 로 다시 읽는다. */
function kstWallClock(date: Date): Date | null {
  return kstDate(date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds());
}

export function parseKstDateCell(value: unknown): Date | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value) && value > 20000 && value < 80000) {
    // Excel serial = wall-clock days since 1899-12-30; the wall clock is KST.
    return new Date(EXCEL_EPOCH_MS + Math.round(value * 86400000) - KST_OFFSET_MS);
  }
  const text = String(value).trim();
  const match = text.match(
    /^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\.?(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/,
  );
  if (!match) return LOOSE_TEXT_DATE.test(text) ? kstWallClock(new Date(text)) : null;
  const [, y, m, d, hh, mm, ss] = match;
  return kstDate(Number(y), Number(m), Number(d), Number(hh ?? 0), Number(mm ?? 0), Number(ss ?? 0));
}

/** `20260831-0000123` style order numbers start with the order date (KST, date only). */
export function dateFromOrderKey(orderKey: string): Date | null {
  const match = orderKey.match(/^(20\d{2})(\d{2})(\d{2})-/);
  return match ? kstDate(Number(match[1]), Number(match[2]), Number(match[3])) : null;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/[,원\s]/g, "");
  if (text === "") return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

const cellText = (row: unknown[], index: number | undefined): string => {
  if (index === undefined) return "";
  const value = row[index];
  return value === null || value === undefined ? "" : String(value).trim();
};

function returnKeys(sheets: OrderSheetGrid[], selection: OrderSheetSelection): Set<string> {
  const keys = new Set<string>();
  for (const name of selection.returnSheets) {
    const sheet = sheets.find((s) => s.sheetName === name);
    if (!sheet) continue;
    const headerIndex = sheet.rows.slice(0, HEADER_SCAN_ROWS).findIndex((row) => hasRequired(mapHeaderRow(row ?? [])));
    if (headerIndex < 0) continue;
    const mapping = mapHeaderRow(sheet.rows[headerIndex] ?? []);
    for (const row of sheet.rows.slice(headerIndex + 1)) {
      const r = row ?? [];
      const line = cellText(r, mapping.lineKey);
      const order = cellText(r, mapping.orderKey);
      const option = cellText(r, mapping.option) || cellText(r, mapping.product);
      if (line) keys.add(`L:${line}`);
      if (order) keys.add(`O:${order}|${option}`);
    }
  }
  return keys;
}

export function parseOrderRows(
  sheets: OrderSheetGrid[],
  selection: OrderSheetSelection,
): { ok: true; lines: ParsedOrderLine[]; skipped: number } | { ok: false; code: "MAPPING_INCOMPLETE" | "TOO_MANY_ROWS" | "NO_ROWS" } {
  const { mapping } = selection;
  if (!hasRequired(mapping)) return { ok: false, code: "MAPPING_INCOMPLETE" };
  const sheet = sheets.find((s) => s.sheetName === selection.sheetName);
  if (!sheet) return { ok: false, code: "MAPPING_INCOMPLETE" };
  const body = sheet.rows.slice(selection.headerRow + 1);
  if (body.length > MAX_DATA_ROWS) return { ok: false, code: "TOO_MANY_ROWS" };

  const returned = returnKeys(sheets, selection);
  const lines: ParsedOrderLine[] = [];
  const seenLineKeys = new Map<string, number>();
  let skipped = 0;

  body.forEach((rawRow, index) => {
    const row = rawRow ?? [];
    if (row.every((cell) => cell === null || cell === "")) return;
    const dateCell = mapping.orderedAt === undefined ? null : row[mapping.orderedAt];
    const rawOrderKey = cellText(row, mapping.orderKey);
    // Own-mall exports leave 「결제일시」 empty for most rows (or write 「반품」 there) while the
    // order number carries the order date (`YYYYMMDD-…`, design §11) — fall back to it.
    const orderedAt = parseKstDateCell(dateCell) ?? dateFromOrderKey(rawOrderKey);
    const dateCellIsStatus = typeof dateCell === "string" && EXCLUDED_STATUS.test(dateCell);
    const quantity = toNumber(mapping.quantity === undefined ? null : row[mapping.quantity]);
    if (!orderedAt || quantity === null || quantity <= 0) {
      skipped += 1;
      return;
    }
    const product = cellText(row, mapping.product);
    const option = cellText(row, mapping.option);
    const optionLabel = product && option ? `${product} · ${option}` : product || option || "기타";
    const identity: IdentityInput = {
      buyerName: cellText(row, mapping.buyerName) || undefined,
      buyerPhone: cellText(row, mapping.buyerPhone) || undefined,
      recipientName: cellText(row, mapping.recipientName) || undefined,
      recipientPhone: cellText(row, mapping.recipientPhone) || undefined,
      address: [cellText(row, mapping.address), cellText(row, mapping.addressDetail)].filter(Boolean).join(" ") || undefined,
      zipCode: cellText(row, mapping.zipCode) || undefined,
    };
    // No order number in the file: the row position is enough — an upload always replaces the
    // campaign's previous one, so keys only need to be unique within this file. Never derive it
    // from phone/name: this key is stored in plain text (see match-keys.ts header).
    const orderKey = rawOrderKey || `row-${index + 1}`;
    const baseLineKey = cellText(row, mapping.lineKey) || `${orderKey}#${optionLabel}`;
    const dup = seenLineKeys.get(baseLineKey) ?? 0;
    seenLineKeys.set(baseLineKey, dup + 1);
    const lineKey = dup === 0 ? baseLineKey : `${baseLineKey}#${dup}`;
    const rawStatus = cellText(row, mapping.status) || null;
    const isReturned =
      returned.has(`L:${cellText(row, mapping.lineKey)}`) || (rawOrderKey !== "" && returned.has(`O:${rawOrderKey}|${option || product}`));
    lines.push({
      orderKey,
      lineKey,
      orderedAt,
      optionLabel,
      quantity: Math.round(quantity),
      amount: toNumber(mapping.amount === undefined ? null : row[mapping.amount]),
      rawStatus,
      excluded: isReturned || dateCellIsStatus || (rawStatus !== null && EXCLUDED_STATUS.test(rawStatus)),
      identity,
    });
  });

  if (lines.length === 0) return { ok: false, code: "NO_ROWS" };
  return { ok: true, lines, skipped };
}

export type OrderPreviewSummary = {
  rows: number;
  orders: number;
  quantity: number;
  amount: number;
  excludedRows: number;
  dateFrom: string;
  dateTo: string;
  byOption: { label: string; quantity: number }[];
  /** Which phone identifies the buyer: purchaser's, recipient's only, or none. */
  basis: "buyer" | "recipient" | "none";
};

export function kstDateKey(date: Date): string {
  return new Date(date.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export function identityBasis(lines: Pick<ParsedOrderLine, "identity">[]): OrderPreviewSummary["basis"] {
  if (lines.some((l) => normalizePhone(l.identity.buyerPhone))) return "buyer";
  if (lines.some((l) => normalizePhone(l.identity.recipientPhone))) return "recipient";
  return "none";
}

export function summarizeForPreview(lines: ParsedOrderLine[]): OrderPreviewSummary {
  const valid = lines.filter((l) => !l.excluded);
  const byOption = new Map<string, number>();
  for (const l of valid) byOption.set(l.optionLabel, (byOption.get(l.optionLabel) ?? 0) + l.quantity);
  const dates = lines.map((l) => kstDateKey(l.orderedAt)).sort();
  return {
    rows: lines.length,
    orders: new Set(valid.map((l) => l.orderKey)).size,
    quantity: valid.reduce((sum, l) => sum + l.quantity, 0),
    amount: valid.reduce((sum, l) => sum + (l.amount ?? 0), 0),
    excludedRows: lines.length - valid.length,
    dateFrom: dates[0] ?? "",
    dateTo: dates[dates.length - 1] ?? "",
    byOption: [...byOption].map(([label, quantity]) => ({ label, quantity })).sort((a, b) => b.quantity - a.quantity || a.label.localeCompare(b.label)),
    basis: identityBasis(lines),
  };
}
