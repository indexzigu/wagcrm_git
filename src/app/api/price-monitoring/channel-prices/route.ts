import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api-auth";
import { parseChannelPriceInput } from "@/lib/price-monitor/channel-prices";
import { channelPriceRecordRepository } from "@/repositories/channelPriceRecordRepository";

/**
 * 채널별 판매 가격 기록(오너가 직접 보고 적은 값 + 공식몰 자동 확인값).
 * GET ?dealIds=a,b · POST { dealId, channel, mall, price, shippingFee, url } · DELETE { dealId, id }
 */
const MAX_DEAL_IDS = 200;

export async function GET(request: Request) {
  const auth = await requireAuth();
  if (!auth.authenticated) return auth.response;

  const raw = new URL(request.url).searchParams.get("dealIds") ?? "";
  const dealIds = [...new Set(raw.split(",").map((id) => id.trim()).filter(Boolean))].slice(0, MAX_DEAL_IDS);
  const [records, officialMallUrls] = await Promise.all([
    channelPriceRecordRepository.findLatestByDealIds(dealIds),
    channelPriceRecordRepository.findOfficialMallUrls(dealIds),
  ]);
  return NextResponse.json({ records, officialMallUrls });
}

export async function POST(request: Request) {
  const auth = await requireAuth();
  if (!auth.authenticated) return auth.response;

  const body = await request.json().catch(() => null);
  const parsed = parseChannelPriceInput(body);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const dealId = typeof body.dealId === "string" ? body.dealId : "";
  if (!dealId || !(await channelPriceRecordRepository.dealExists(dealId))) {
    return NextResponse.json({ error: "판매 조건을 찾을 수 없습니다." }, { status: 404 });
  }
  await channelPriceRecordRepository.create(dealId, parsed.input);
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  const auth = await requireAuth();
  if (!auth.authenticated) return auth.response;

  const body = await request.json().catch(() => null);
  if (typeof body?.dealId !== "string" || typeof body?.id !== "string") {
    return NextResponse.json({ error: "지울 기록을 찾을 수 없습니다." }, { status: 400 });
  }
  const removed = await channelPriceRecordRepository.remove(body.dealId, body.id);
  if (removed === 0) return NextResponse.json({ error: "지울 기록을 찾을 수 없습니다." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
