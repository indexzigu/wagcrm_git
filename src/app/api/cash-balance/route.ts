import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/api-auth";
import { cashBalanceRepository } from "@/repositories/cashBalanceRepository";

// 마이너스 통장이 있을 수 있어 음수도 받는다. 상한은 저장 열(14자리)보다 좁게 둔다.
const bodySchema = z.object({ amount: z.number().int().min(-99_999_999_999).max(99_999_999_999) });

/** 자금 일정의 시작 금액 — 오너가 은행 앱에서 보고 적은 잔액을 지금 시각으로 저장한다. */
export async function POST(request: Request) {
  const auth = await requireRole("admin");
  if (!auth.authenticated) return auth.response;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "잔액을 숫자로 적어 주세요." }, { status: 400 });
  await cashBalanceRepository.create(parsed.data.amount, auth.context.email);
  return NextResponse.json({ ok: true });
}
