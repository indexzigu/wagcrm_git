import { safeEqual } from "@/lib/cron-auth";

/**
 * 구글 시트 스크립트가 통장 거래를 보내는 창구(`/api/ledger/sheet-sync`)의 인증.
 * 구글 쪽에 두는 비밀값이라 CRON_SECRET·INGEST_TOKEN 과 섞지 않는다 — 새면 가짜 거래와 잔액을 넣을 수 있으므로,
 * 누구나 여는 시트에 딸린 스크립트가 아니라 따로 만든 스크립트의 속성에만 둔다(`scripts/bank-sheet-to-crm.gs`).
 * 비밀값이 없으면 아무도 통과하지 못한다.
 */
export function verifyLedgerSyncAuth(request: Request): boolean {
  const secret = process.env.LEDGER_SYNC_TOKEN?.trim();
  if (!secret) return false;
  return safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`);
}
