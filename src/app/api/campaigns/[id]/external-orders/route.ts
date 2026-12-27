import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api-auth";
import { denyOrderFileReplace } from "@/lib/operator-guard";
import { getExternalOrderSummary, replaceCampaignExternalOrders } from "@/lib/external-orders/store";
import { parseUploadRequest } from "@/lib/external-orders/upload-request";

type Context = { params: Promise<{ id: string }> };

/** GET — summary of the stored brand order upload for this campaign (null when none). No PII. */
export async function GET(_request: Request, context: Context) {
  const auth = await requireAuth();
  if (!auth.authenticated) return auth.response;
  const { id } = await context.params;
  return NextResponse.json({ summary: await getExternalOrderSummary(id) });
}

/**
 * POST — save a brand order-list file (multipart `file` + owner-confirmed `selection` JSON).
 * Replaces this campaign's previous upload. Settlement figures are not touched.
 */
export async function POST(request: Request, context: Context) {
  const auth = await requireAuth();
  if (!auth.authenticated) return auth.response;
  const { id } = await context.params;
  const denied = await denyOrderFileReplace(auth.context.role, id);
  if (denied) return denied;
  const parsed = await parseUploadRequest(request, id);
  if (!parsed.ok) return parsed.response;
  try {
    await replaceCampaignExternalOrders(id, parsed.upload.lines);
  } catch (error) {
    // Prisma errors can echo row values — log the class only.
    console.error("[external-orders] save failed:", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ code: "SAVE_FAILED" }, { status: 500 });
  }
  return NextResponse.json({ summary: await getExternalOrderSummary(id), skipped: parsed.upload.skipped });
}
