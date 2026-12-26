import { safeEqual } from "@/lib/cron-auth";

/**
 * 구글 시트 스크립트가 통장 거래를 보내는 창구(`/api/ledger/sheet-sync`)의 인증.
 * 시트에 두는 비밀값이라 CRON_SECRET·INGEST_TOKEN 과 섞지 않는다 — 새어도 할 수 있는 일은 거래 추가뿐이다.
 * 비밀값이 없으면 아무도 통과하지 못한다.
 */
export function verifyLedgerSyncAuth(request: Request): boolean {
  const secret = process.env.LEDGER_SYNC_TOKEN?.trim();
  if (!secret) return false;
  return safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`);
}
