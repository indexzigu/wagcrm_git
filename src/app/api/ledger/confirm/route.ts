import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/api-auth";
import { ledgerRepository } from "@/repositories/ledgerRepository";

const bodySchema = z.object({ ids: z.array(z.string().min(1)).min(1).max(2000) });

/** 자동 분류가 맞다고 확인한다. 이때부터 장부에 실리고, 같은 거래처의 다음 거래가 따라간다. */
export async function PATCH(request: Request) {
  const auth = await requireRole("admin");
  if (!auth.authenticated) return auth.response;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "확인할 거래를 다시 골라 주세요." }, { status: 400 });
  return NextResponse.json({ updated: await ledgerRepository.confirm(parsed.data.ids) });
}
