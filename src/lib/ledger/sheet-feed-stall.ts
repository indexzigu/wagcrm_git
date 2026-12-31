import { toKstYmd } from "@/lib/date-utils";

/**
 * 구글 시트 → 장부 연동이 끊겼는지 판정한다(순수 함수).
 *
 * 건수가 아니라 **마지막 도착의 나이**로 본다(`kakao/collection-stall.ts` 와 같은 원칙) — 같은 날 다시 보내면
 * 새 거래가 0건이어도 정상이라 「새 거래 0건」으로 판정하면 헛알림이 난다.
 * 도착 기록이 아예 없으면 판정하지 않는다(`cron-staleness.ts` 의 「모르면 판정하지 않는다」).
 */

/** 레이더 상태 키 — 마지막 도착 시각이 판정 근거다. `KNOWN_JOBS` 에는 넣지 않는다(크론이 아니라 시트가 밀어 넣는다). */
export const LEDGER_SHEET_SYNC_KEY = "ledger-sheet-sync";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** 48시간 + 예약 창 + 여유. 하루를 걸러도 다음 날 3,000행 재전송이 메우므로 그 정도는 울리지 않는다. */
export const NO_ARRIVAL_HOURS = 50;
/** 거래 없는 날이 이어진 지난 기록 중 가장 긴 공백을 기준으로 골랐다. */
export const STALE_DATA_DAYS = 7;

export type SheetFeedStall = { kind: "no-arrival"; since: Date } | { kind: "stale-data"; latest: Date };

export function judgeSheetFeedStall(input: { lastArrivalAt: Date | null; latestOccurredAt: Date | null; now: Date }): SheetFeedStall | null {
  const { lastArrivalAt, latestOccurredAt, now } = input;
  if (!lastArrivalAt) return null;
  if (now.getTime() - lastArrivalAt.getTime() > NO_ARRIVAL_HOURS * HOUR_MS) return { kind: "no-arrival", since: lastArrivalAt };
  if (!latestOccurredAt) return null;
  const days = Math.round((Date.parse(toKstYmd(now)) - Date.parse(toKstYmd(latestOccurredAt))) / DAY_MS);
  return days > STALE_DATA_DAYS ? { kind: "stale-data", latest: latestOccurredAt } : null;
}
