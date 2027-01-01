import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyLedgerSyncAuth } from "@/lib/ledger-sync-auth";
import { LEDGER_SHEET_SYNC_KEY } from "@/lib/ledger/sheet-feed-stall";
import { recordSystemTaskRun } from "@/lib/system-task-status";
import { importBankRows } from "@/services/bankRowImportService";

const bodySchema = z.object({ text: z.string().min(1).max(2_000_000) });

/** 구글 시트 스크립트가 매일 은행DB 탭의 최근 거래를 보낸다. 새 거래만 들어가므로 여러 번 보내도 된다. 답에는 건수만 담는다. */
export async function POST(request: Request) {
  if (!verifyLedgerSyncAuth(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  const result = parsed.success ? await importBankRows(parsed.data.text, "SHEET") : null;
  if (!result) return NextResponse.json({ error: "통장 내역을 찾지 못했습니다." }, { status: 400 });

  const { added, skipped, classified, aiFailed, tooOld, unreadable, latestOccurredAt } = result;
  // 도착 기록 — 건수와 최신 거래일만 남긴다(거래처·금액·적요 금지). 기록이 실패해도 넣기 응답은 그대로다.
  await recordSystemTaskRun(LEDGER_SHEET_SYNC_KEY, "SUCCESS", null, {
    added,
    skipped,
    classified,
    aiFailed,
    tooOld,
    unreadable: unreadable.length,
    latestOccurredAt: latestOccurredAt?.toISOString() ?? null,
  }).catch((error) => console.warn("[ledger] 시트 도착 기록 실패", error));
  if (unreadable.length > 0) console.warn(`[ledger] 시트에서 읽지 못한 줄 ${unreadable.length}건`);
  return NextResponse.json({ added, skipped, classified, aiFailed, tooOld, unreadable: unreadable.length });
}
