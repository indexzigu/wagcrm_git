import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/api-auth";
import { LEDGER_CATEGORY_KEYS, LEDGER_EVIDENCE_KEYS, needsEvidence } from "@/lib/ledger-book";
import { ledgerRepository } from "@/repositories/ledgerRepository";

const bodySchema = z
  .object({
    ids: z.array(z.string().min(1)).min(1).max(2000),
    category: z.enum(LEDGER_CATEGORY_KEYS).nullable(),
    evidence: z.enum(LEDGER_EVIDENCE_KEYS).nullable(),
  })
  .refine(({ category, evidence }) => category == null || !needsEvidence(category) || evidence != null);

/** 통장 거래의 분류를 확정한다. `category: null` 은 확인을 되돌린다. */
export async function PATCH(request: Request) {
  const auth = await requireRole("admin");
  if (!auth.authenticated) return auth.response;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "분류와 증빙을 골라 주세요." }, { status: 400 });
  const { ids, category } = parsed.data;
  const evidence = category && needsEvidence(category) ? parsed.data.evidence : null;
  return NextResponse.json({ updated: await ledgerRepository.classify(ids, category, evidence) });
}
