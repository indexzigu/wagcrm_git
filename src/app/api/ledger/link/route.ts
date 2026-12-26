import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/api-auth";
import { getPrisma } from "@/lib/prisma";
import { SETTLEMENT_TARGETS } from "@/lib/settlement-status";
import { ledgerRepository } from "@/repositories/ledgerRepository";

const bodySchema = z.object({
  id: z.string().min(1),
  campaignId: z.string().min(1).nullable(),
  slot: z.enum(SETTLEMENT_TARGETS).nullable(),
});

/**
 * 통장 거래를 캠페인에 잇는다(`campaignId: null` 은 연결을 지운다).
 * 정산 완료 표시는 여기서 바꾸지 않는다 — 그 쓰기는 `settlement-status` 라우트가 소유한다.
 */
export async function PATCH(request: Request) {
  const auth = await requireRole("admin");
  if (!auth.authenticated) return auth.response;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "캠페인을 다시 골라 주세요." }, { status: 400 });
  const { id, campaignId, slot } = parsed.data;
  if (campaignId && !(await getPrisma().salesCampaign.findUnique({ where: { id: campaignId }, select: { id: true } }))) {
    return NextResponse.json({ error: "캠페인을 찾지 못했습니다." }, { status: 404 });
  }
  const updated = await ledgerRepository.link(id, campaignId, campaignId ? slot : null);
  if (updated === 0) return NextResponse.json({ error: "거래를 찾지 못했습니다." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
