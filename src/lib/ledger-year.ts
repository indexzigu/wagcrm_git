import { toKstYmd } from "@/lib/date-utils";

export const FIRST_LEDGER_YEAR = 2026;

/** 주소의 연도를 읽는다. 없거나 범위를 벗어나면 올해(한국 시간)다. */
export function parseLedgerYear(value: string | null | undefined, now: Date): number {
  const thisYear = Number(toKstYmd(now).slice(0, 4));
  const year = Number(value);
  return Number.isInteger(year) && year >= FIRST_LEDGER_YEAR && year <= thisYear ? year : thisYear;
}
