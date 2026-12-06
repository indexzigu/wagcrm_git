import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api-auth";
import { summarizeForPreview } from "@/lib/external-orders/parse-order-sheet";
import { parseUploadRequest } from "@/lib/external-orders/upload-request";

type Context = { params: Promise<{ id: string }> };

/**
 * POST /api/campaigns/[id]/external-orders/preview — parse a brand order-list file without
 * saving. Returns the detected column mapping, the header titles and a PII-free summary so the
 * owner can confirm before saving. The file is not stored.
 */
export async function POST(request: Request, context: Context) {
  const auth = await requireAuth();
  if (!auth.authenticated) return auth.response;
  const { id } = await context.params;
  const parsed = await parseUploadRequest(request, id);
  if (!parsed.ok) return parsed.response;
  const { selection, headers, lines, skipped } = parsed.upload;
  return NextResponse.json({ selection, headers, skipped, summary: summarizeForPreview(lines) });
}
