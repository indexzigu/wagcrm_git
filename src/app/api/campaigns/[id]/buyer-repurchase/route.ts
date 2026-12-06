import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api-auth";
import { getCampaignRepurchase } from "@/lib/buyer-identity/campaign-repurchase";

type Context = { params: Promise<{ id: string }> };

/** GET — this campaign's buyers and how many bought in our earlier campaigns. Counts only (owner screen). */
export async function GET(_request: Request, context: Context) {
  const auth = await requireAuth();
  if (!auth.authenticated) return auth.response;
  const { id } = await context.params;
  const result = await getCampaignRepurchase(id);
  if (!result) return NextResponse.json({ error: "캠페인을 찾을 수 없습니다." }, { status: 404 });
  return NextResponse.json(result);
}
