import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/api-auth";
import { LEDGER_CATEGORY_KEYS, LEDGER_EVIDENCE_KEYS, needsEvidence } from "@/lib/ledger-book";
import { autoClassifyLedger } from "@/services/ledgerAutoClassifyService";
import { ledgerRepository } from "@/repositories/ledgerRepository";

const bodySchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(2000),
  category: z.enum(LEDGER_CATEGORY_KEYS).nullable(),
  evidence: z.enum(LEDGER_EVIDENCE_KEYS).nullable(),
});

/** 통장 거래의 분류와 증빙을 적는다. 증빙은 나중에 골라도 되고, 그때까지 내려받는 장부에서 빠진다. `category: null` 은 분류를 지운다.
 * 확인하지 않은 같은 거래처의 거래는 방금 고른 분류를 따라간다. */
export async function PATCH(request: Request) {
  const auth = await requireRole("admin");
  if (!auth.authenticated) return auth.response;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "분류를 다시 골라 주세요." }, { status: 400 });
  const { ids, category } = parsed.data;
  const evidence = category && needsEvidence(category) ? parsed.data.evidence : null;
  const updated = await ledgerRepository.classify(ids, category, evidence);
  return NextResponse.json({ updated, followed: category ? await autoClassifyLedger({ ai: false }) : 0 });
}
