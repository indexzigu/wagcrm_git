import { toKstYmd } from "@/lib/date-utils";
import { parseBankPaste } from "@/lib/ledger-book";
import { FIRST_LEDGER_YEAR } from "@/lib/ledger-year";
import { ledgerRepository } from "@/repositories/ledgerRepository";
import { autoClassifyLedger } from "@/services/ledgerAutoClassifyService";

/** 은행DB 탭의 글을 장부에 넣고 확인 전 거래를 자동으로 분류한다. 이미 넣은 거래는 건너뛴다. 읽을 거래가 없으면 null. */
export async function importBankRows(text: string, createdBy: string) {
  const paste = parseBankPaste(text);
  if (paste.rows.length === 0) return null;
  const yearOf = (row: { occurredAt: Date }) => Number(toKstYmd(row.occurredAt).slice(0, 4));
  const rows = paste.rows.filter((row) => yearOf(row) >= FIRST_LEDGER_YEAR);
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
    skipped: rows.length - added + paste.repeated,
    /** 장부를 시작하기 전 해의 거래 — 볼 화면이 없어 넣지 않는다 */
    tooOld: paste.rows.length - rows.length,
    years: [...new Set(rows.map(yearOf))].sort(),
    unreadable: paste.unreadable,
  };
}
