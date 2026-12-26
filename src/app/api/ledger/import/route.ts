import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/api-auth";
import { toKstYmd } from "@/lib/date-utils";
import { parseBankPaste } from "@/lib/ledger-book";
import { FIRST_LEDGER_YEAR } from "@/lib/ledger-year";
import { autoClassifyLedger } from "@/services/ledgerAutoClassifyService";
import { ledgerRepository } from "@/repositories/ledgerRepository";

const bodySchema = z.object({ text: z.string().min(1).max(2_000_000) });

/** 시트에서 복사한 통장 내역을 장부에 넣는다. 이미 넣은 거래는 건너뛰고, 확인 전 거래를 자동으로 분류한다. */
export async function POST(request: Request) {
  const auth = await requireRole("admin");
  if (!auth.authenticated) return auth.response;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  const paste = parsed.success ? parseBankPaste(parsed.data.text) : null;
  if (!paste || paste.rows.length === 0) {
    return NextResponse.json({ error: "통장 내역을 찾지 못했습니다. 은행DB 탭의 내용을 그대로 붙여 넣어 주세요." }, { status: 400 });
  }
  const yearOf = (row: { occurredAt: Date }) => Number(toKstYmd(row.occurredAt).slice(0, 4));
  const rows = paste.rows.filter((row) => yearOf(row) >= FIRST_LEDGER_YEAR);
  const added = await ledgerRepository.addNew(rows, auth.context.email);
  // 거래는 이미 들어갔다 — 분류를 못 해도 넣기는 성공이고, 다음에 넣을 때 다시 분류한다.
  const { classified, aiFailed } = await autoClassifyLedger().catch((error) => {
    console.error("[ledger] 자동 분류 실패", error);
    return { classified: 0, aiFailed: true };
  });
  return NextResponse.json({
    added,
    classified,
    aiFailed,
    skipped: rows.length - added + paste.repeated,
    /** 장부를 시작하기 전 해의 거래 — 볼 화면이 없어 넣지 않는다 */
    tooOld: paste.rows.length - rows.length,
    years: [...new Set(rows.map(yearOf))].sort(),
    unreadable: paste.unreadable,
  });
}
