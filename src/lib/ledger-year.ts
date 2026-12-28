import { toKstYmd } from "@/lib/date-utils";

/** 장부를 내려받을 수 있는 첫 해. */
export const FIRST_LEDGER_YEAR = 2026;
/** 거래를 볼 수 있는 첫 달 — 비용 시트에 남아 있는 가장 오래된 거래의 달이다. */
export const FIRST_LEDGER_MONTH = "2024-11";

/** 주소의 연도를 읽는다. 없거나 범위를 벗어나면 올해(한국 시간)다. */
export function parseLedgerYear(value: string | null | undefined, now: Date): number {
  const thisYear = Number(toKstYmd(now).slice(0, 4));
  const year = Number(value);
  return Number.isInteger(year) && year >= FIRST_LEDGER_YEAR && year <= thisYear ? year : thisYear;
}
