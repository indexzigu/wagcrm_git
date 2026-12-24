import type { CellObject, WorkBook } from "xlsx";

/** xlsx 0.20.3 이 시간대 없는 벽시계 시각으로 바르게 읽는 표기(YYYY-MM-DD, 뒤에 시각이 붙을 수 있음). */
const ISO_WALL_CLOCK = /^\d{4}-\d+-\d+(?:[T ]\d+:\d+(?::\d+)?(?:\.\d+)?)?$/;
/** 연·월·일 세 숫자로 시작하는 표기(`2026/12/24 08:05`, `12-24-2026`). */
const THREE_PART_DATE = /^\d{1,4}([-/.])\d{1,2}\1\d{1,4}(?!\d)/;
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

/**
 * HTML 표(.xls 로 저장된 웹페이지 표)의 날짜 칸을 엑셀 날짜 숫자로 되돌린다. `XLSX.read` 직후,
 * `sheet_to_json` 전에 부른다. 시트를 그 자리에서 고친다.
 *
 * xlsx 0.20.3 은 HTML 해석에서 날짜로 본 칸에 서식(`z`)을 남기고, `sheet_to_json` 은 그 칸을
 * `cellDates: false` 여도 Date 로 돌려준다. 날짜 숫자를 기대하는 파서는 그 줄을 버린다. 게다가
 * `2026/12/24` 처럼 ISO 가 아닌 표기는 한국에서 9시간 앞당겨지고, `1:1`·`5 PM` 같은 글자까지 날짜로 본다.
 * 날짜 모양이 아닌 칸은 원문 글자로 돌린다. ODS 등도 `z` 를 남기지만 값이 바르므로 HTML 만 고친다.
 */
export function restoreHtmlDateSerials(workbook: WorkBook): void {
  if (workbook.bookType !== "html") return;
  for (const sheet of Object.values(workbook.Sheets)) {
    for (const [address, cell] of Object.entries(sheet)) {
      if (address.startsWith("!") || cell?.t !== "n" || !cell.z || typeof cell.w !== "string") continue;
      sheet[address] = restoreCell(cell.v as number, cell.w.trim());
    }
  }
}

function restoreCell(value: number, text: string): CellObject {
  if (ISO_WALL_CLOCK.test(text)) return { t: "n", v: value };
  const parsed = new Date(text);
  if (!THREE_PART_DATE.test(text) || Number.isNaN(parsed.getTime())) return { t: "s", v: text };
  const wallClockMs = parsed.getTime() - parsed.getTimezoneOffset() * MS_PER_MINUTE;
  return { t: "n", v: (wallClockMs - EXCEL_EPOCH_MS) / MS_PER_DAY };
}
