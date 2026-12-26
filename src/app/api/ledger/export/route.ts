import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api-auth";
import { parseLedgerYear } from "@/lib/ledger-year";
import { buildLedgerWorkbook } from "@/lib/ledger-workbook";
import { ledgerRepository } from "@/repositories/ledgerRepository";

/** 확인한 거래만 담은 장부 파일. */
export async function GET(request: Request) {
  const auth = await requireRole("admin");
  if (!auth.authenticated) return auth.response;

  const year = parseLedgerYear(new URL(request.url).searchParams.get("year"), new Date());
  const file = await buildLedgerWorkbook(year, await ledgerRepository.listYear(year));
  return new NextResponse(file, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="ledger-${year}.xlsx"; filename*=UTF-8''${encodeURIComponent(`${year}년 장부.xlsx`)}`,
      "Cache-Control": "no-store",
    },
  });
}
