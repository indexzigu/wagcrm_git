import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/api-auth";
import { SPENDER_KEYS } from "@/lib/ledger-book";
import { ledgerRepository } from "@/repositories/ledgerRepository";

const bodySchema = z.object({ id: z.string().min(1), spentBy: z.enum(SPENDER_KEYS).nullable() });

/** 카드 거래를 누가 썼는지 적는다. `spentBy: null` 은 고른 것을 지운다. */
export async function PATCH(request: Request) {
  const auth = await requireRole("admin");
  if (!auth.authenticated) return auth.response;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "카드 사용자를 다시 골라 주세요." }, { status: 400 });
  const updated = await ledgerRepository.setSpender(parsed.data.id, parsed.data.spentBy);
  if (updated === 0) return NextResponse.json({ error: "거래를 찾지 못했습니다." }, { status: 404 });
  return NextResponse.json({ updated });
}
