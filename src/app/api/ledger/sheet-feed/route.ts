import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api-auth";
import { judgeSheetFeedStall, LEDGER_SHEET_SYNC_KEY } from "@/lib/ledger/sheet-feed-stall";
import { getPrisma } from "@/lib/prisma";
import { parseStoredJsonObject } from "@/lib/stored-json";

/**
 * 홈 「오늘 처리할 일」의 시트 연동 끊김 줄 원천. 마지막 도착 시각은 레이더 상태 행, 최신 거래일은 마지막 SUCCESS 이력의
 * details 에서 읽는다. 읽기 전용 — 판정은 순수 함수(`judgeSheetFeedStall`)가 한다.
 */
export async function GET() {
  const auth = await requireRole("admin");
  if (!auth.authenticated) return auth.response;
  try {
    const prisma = getPrisma();
    const [status, log] = await Promise.all([
      prisma.systemTaskStatus.findUnique({ where: { jobKey: LEDGER_SHEET_SYNC_KEY }, select: { lastRunAt: true } }),
      prisma.systemTaskLog.findFirst({
        where: { jobKey: LEDGER_SHEET_SYNC_KEY, status: "SUCCESS" },
        orderBy: { createdAt: "desc" },
        select: { details: true },
      }),
    ]);
    // SQLite stores Json columns as strings, so casting the raw value would silently drop the date there.
    const raw = parseStoredJsonObject(log?.details).latestOccurredAt;
    const latest = typeof raw === "string" && !Number.isNaN(Date.parse(raw)) ? new Date(raw) : null;
    const stall = judgeSheetFeedStall({ lastArrivalAt: status?.lastRunAt ?? null, latestOccurredAt: latest, now: new Date() });
    const at = stall ? (stall.kind === "no-arrival" ? stall.since : stall.latest) : null;
    return NextResponse.json({ stall: stall && at ? { kind: stall.kind, at: at.toISOString() } : null });
  } catch (error) {
    console.error("[LedgerSheetFeedAPI] 조회 실패:", error);
    return NextResponse.json({ error: "시트 연동 상태를 불러오지 못했습니다." }, { status: 500 });
  }
}
