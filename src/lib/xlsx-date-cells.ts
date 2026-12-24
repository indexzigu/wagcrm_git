import type { WorkBook } from "xlsx";

/** xlsx 0.20.3 이 시간대 없는 벽시계 시각으로 바르게 읽는 표기(YYYY-MM-DD, 뒤에 시각이 붙을 수 있음). */
const ISO_WALL_CLOCK = /^\d+-\d+-\d+(?:[T ]\d+:\d+(?::\d+)?(?:\.\d+)?)?$/;
/** `12-24-2026` — 0.20.3 이 연-월-일로 잘못 읽어 엉뚱한 날짜가 되는 표기. */
const DASHED_YEAR_LAST = /^\d{1,2}-\d{1,2}-\d{4}/;
const MINUTES_PER_DAY = 24 * 60;

/**
 * HTML 표(.xls 로 저장된 웹페이지 표)의 날짜 칸을 엑셀 날짜 숫자로 되돌린다. `XLSX.read` 직후,
 * `sheet_to_json` 전에 부른다. 시트를 그 자리에서 고친다.
 *
 * xlsx 0.20.3 은 HTML 해석에서만 숫자 칸에 날짜 서식(`z`)을 남기고, `sheet_to_json` 은 그 칸을
 * `cellDates: false` 여도 Date 로 돌려준다. 날짜 숫자를 기대하는 파서는 그 줄을 버린다. 게다가
 * `2026/12/24` 처럼 ISO 가 아닌 표기는 로컬 시각을 UTC 로 잘못 세어 한국에서 9시간 앞당겨진다.
 * ODS·SYLK 등도 `z` 를 남기지만 그 값은 바르므로, HTML 로 읽힌 통합문서만 고친다.
 */
export function restoreHtmlDateSerials(workbook: WorkBook): void {
  if (workbook.bookType !== "html") return;
  for (const sheet of Object.values(workbook.Sheets)) {
    for (const [address, cell] of Object.entries(sheet)) {
      if (address.startsWith("!") || cell?.t !== "n" || !cell.z || typeof cell.v !== "number") continue;
      const text = typeof cell.w === "string" ? cell.w.trim() : "";
      if (DASHED_YEAR_LAST.test(text)) {
        sheet[address] = { t: "s", v: text };
        continue;
      }
      if (text && !ISO_WALL_CLOCK.test(text)) {
        const offsetMinutes = new Date(text).getTimezoneOffset();
        if (Number.isFinite(offsetMinutes)) cell.v -= offsetMinutes / MINUTES_PER_DAY;
      }
      delete cell.z;
    }
  }
}
