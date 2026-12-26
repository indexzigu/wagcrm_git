import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/api-auth";
import { LEDGER_CATEGORY_KEYS, LEDGER_EVIDENCE_KEYS } from "@/lib/ledger-book";
import { ledgerRepository } from "@/repositories/ledgerRepository";

const bodySchema = z.object({
  items: z
    .array(z.object({ id: z.string().min(1), category: z.enum(LEDGER_CATEGORY_KEYS), evidence: z.enum(LEDGER_EVIDENCE_KEYS).nullable() }))
    .min(1)
    .max(2000),
});

/**
 * 자동 분류가 맞다고 확인한다. 이때부터 장부에 실리고, 같은 거래처의 다음 거래가 따라간다.
 * 화면에서 본 분류를 함께 받아, 그사이 바뀐 거래는 확인하지 않는다.
 */
export async function PATCH(request: Request) {
  const auth = await requireRole("admin");
  if (!auth.authenticated) return auth.response;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "확인할 거래를 다시 골라 주세요." }, { status: 400 });
  return NextResponse.json({ updated: await ledgerRepository.confirm(parsed.data.items) });
}
