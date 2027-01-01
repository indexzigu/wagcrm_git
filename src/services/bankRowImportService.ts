import { toKstYmd } from "@/lib/date-utils";
import { parseBankPaste, parseSheetPaste, type BankRow } from "@/lib/ledger-book";
import { FIRST_LEDGER_MONTH, FIRST_LEDGER_YEAR } from "@/lib/ledger-year";
import { ledgerRepository } from "@/repositories/ledgerRepository";
import { autoClassifyLedger } from "@/services/ledgerAutoClassifyService";

const dayOf = (row: BankRow) => toKstYmd(row.occurredAt);
const yearOf = (row: BankRow) => Number(dayOf(row).slice(0, 4));

/** 가장 늦은 거래 시각. 내일보다 먼 날짜(시트 오타)는 최신으로 치지 않는다 — 치면 멈춘 연동이 정상으로 가려진다. */
function latestPlausible(rows: BankRow[]): Date | null {
  const limit = Date.now() + 24 * 60 * 60 * 1000;
  return rows.reduce<Date | null>((max, row) => (row.occurredAt.getTime() > limit || (max && row.occurredAt <= max) ? max : row.occurredAt), null);
}

async function addAndClassify(rows: BankRow[], createdBy: string) {
  const added = await ledgerRepository.addNew(rows, createdBy);
  // 거래는 이미 들어갔다 — 분류를 못 해도 넣기는 성공이고, 다음에 넣을 때 다시 분류한다.
  const { classified, aiFailed } = await autoClassifyLedger().catch((error) => {
    console.error("[ledger] 자동 분류 실패", error);
    return { classified: 0, aiFailed: true };
  });
  return { added, classified, aiFailed, years: [...new Set(rows.map(yearOf))].sort() };
}

/**
 * 은행DB 탭의 글을 장부에 넣고 확인 전 거래를 자동으로 분류한다. 이미 넣은 거래는 건너뛴다. 읽을 거래가 없으면 null.
 * ⛔ 거래내역 탭에서 옮긴 날짜는 다시 넣지 않는다 — 두 탭은 식별값이 달라 같은 거래가 두 번 들어간다.
 */
export async function importBankRows(text: string, createdBy: string) {
  const paste = parseBankPaste(text);
  if (paste.rows.length === 0) return null;
  const { lastSheetDay } = await ledgerRepository.sourceEdges();
  const inYears = paste.rows.filter((row) => yearOf(row) >= FIRST_LEDGER_YEAR);
  const rows = inYears.filter((row) => !lastSheetDay || dayOf(row) > lastSheetDay);
  const result = await addAndClassify(rows, createdBy);
  return {
    ...result,
    skipped: rows.length - result.added + paste.repeated,
    /** 거래내역 탭에서 이미 옮긴 날짜의 거래 */
    overlapped: inYears.length - rows.length,
    /** 장부를 만들지 않는 해의 거래 */
    tooOld: paste.rows.length - inYears.length,
    unreadable: paste.unreadable,
    /** 읽은 거래(건너뛴 것 포함) 중 가장 늦은 거래 시각 — 시트 연동이 멈췄는지 보는 단서. */
    latestOccurredAt: latestPlausible(paste.rows),
  };
}

/**
 * 거래내역 탭의 글에서 통장 거래가 시작되기 전날까지만 넣는다.
 * 못 읽는 줄이 하나라도 있으면 아무것도 넣지 않는다 — 같은 날 같은 금액을 순서로 구별하므로, 일부만 다시 넣으면 거래가 빠진다.
 */
export async function importOldRows(text: string, createdBy: string) {
  const paste = parseSheetPaste(text);
  const { firstBankDay } = await ledgerRepository.sourceEdges();
  if (!firstBankDay) return { error: "은행DB 탭을 먼저 넣어 주세요. 그 앞의 거래만 거래내역 탭에서 옮깁니다." };
  const tooEarly = paste.rows.filter((row) => dayOf(row).slice(0, 7) < FIRST_LEDGER_MONTH).length;
  const bad = paste.unreadable.length + tooEarly;
  if (bad > 0) {
    const first = paste.unreadable[0]?.replace(/\t+/g, " ").trim().slice(0, 40);
    return { error: `날짜나 금액이 맞지 않는 줄이 ${bad}개 있어 넣지 않았습니다. 시트에서 고친 뒤 탭 전체를 다시 붙여 넣어 주세요.${first ? ` (${first})` : ""}` };
  }
  const rows = paste.rows.filter((row) => dayOf(row) < firstBankDay);
  const result = await addAndClassify(rows, createdBy);
  return { ...result, skipped: rows.length - result.added, overlapped: paste.rows.length - rows.length, tooOld: 0, unreadable: [] };
}
