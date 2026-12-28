import { toKstYmd } from "@/lib/date-utils";
import { isSheetPaste, parseBankPaste, parseSheetPaste } from "@/lib/ledger-book";
import { FIRST_LEDGER_YEAR } from "@/lib/ledger-year";
import { ledgerRepository } from "@/repositories/ledgerRepository";
import { autoClassifyLedger } from "@/services/ledgerAutoClassifyService";

/**
 * 붙인 글에서 넣을 거래를 고른다. 「은행DB」 탭은 통장 거래 그대로고, 「거래내역」 탭은 통장 거래가 시작되기 전의 옛 거래만 쓴다.
 * ⛔ 같은 거래도 두 탭에서 식별값이 다르다(「거래내역」에는 시각과 잔액이 없다) — 날짜로 나누지 않으면 두 번 들어간다.
 */
async function readRows(text: string) {
  const dayOf = (row: { occurredAt: Date }) => toKstYmd(row.occurredAt);
  const { firstBankDay, lastSheetDay } = await ledgerRepository.sourceEdges();
  if (isSheetPaste(text)) {
    const { rows, unreadable } = parseSheetPaste(text);
    return { read: rows, usable: rows, rows: rows.filter((row) => firstBankDay && dayOf(row) < firstBankDay), repeated: 0, unreadable };
  }
  const { rows, repeated, unreadable } = parseBankPaste(text);
  const usable = rows.filter((row) => yearOf(row) >= FIRST_LEDGER_YEAR);
  return { read: rows, usable, rows: usable.filter((row) => !lastSheetDay || dayOf(row) > lastSheetDay), repeated, unreadable };
}

const yearOf = (row: { occurredAt: Date }) => Number(toKstYmd(row.occurredAt).slice(0, 4));

/** 시트에서 복사한 글을 장부에 넣고 확인 전 거래를 자동으로 분류한다. 이미 넣은 거래는 건너뛴다. 읽을 거래가 없으면 null. */
export async function importBankRows(text: string, createdBy: string) {
  const { read, usable, rows, repeated, unreadable } = await readRows(text);
  if (read.length === 0) return null;
  const added = await ledgerRepository.addNew(rows, createdBy);
  // 거래는 이미 들어갔다 — 분류를 못 해도 넣기는 성공이고, 다음에 넣을 때 다시 분류한다.
  const { classified, aiFailed } = await autoClassifyLedger().catch((error) => {
    console.error("[ledger] 자동 분류 실패", error);
    return { classified: 0, aiFailed: true };
  });
  return {
    added,
    classified,
    aiFailed,
    skipped: usable.length - added + repeated,
    /** 장부를 시작하기 전 해의 거래 — 볼 화면이 없어 넣지 않는다 */
    tooOld: read.length - usable.length,
    years: [...new Set(rows.map(yearOf))].sort(),
    unreadable,
  };
}
