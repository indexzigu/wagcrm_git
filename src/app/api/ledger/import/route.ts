import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/api-auth";
import { importBankRows } from "@/services/bankRowImportService";

const bodySchema = z.object({ text: z.string().min(1).max(2_000_000) });

/** 시트에서 복사한 통장 내역을 장부에 넣는다. */
export async function POST(request: Request) {
  const auth = await requireRole("admin");
  if (!auth.authenticated) return auth.response;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  const result = parsed.success ? await importBankRows(parsed.data.text, auth.context.email) : null;
  if (!result) {
    return NextResponse.json({ error: "통장 내역을 찾지 못했습니다. 은행DB 탭이나 거래내역 탭의 내용을 그대로 붙여 넣어 주세요." }, { status: 400 });
  }
  return NextResponse.json(result);
}
