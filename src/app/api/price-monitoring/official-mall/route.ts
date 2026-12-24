import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api-auth";
import {
  fetchOfficialMallProduct,
  normalizeOfficialMallUrl,
  type OfficialMallProduct,
} from "@/lib/price-monitor/official-mall";
import { channelPriceRecordRepository } from "@/repositories/channelPriceRecordRepository";

/**
 * 뉴트리원 공식몰 상품 연결. 연결할 때 한 번 읽어 상품명·가격을 돌려준다 — 읽히지 않는 주소는 저장하지 않는다.
 * PUT { dealId, url } · DELETE { dealId }
 */
async function readDealId(body: { dealId?: unknown } | null): Promise<string | null> {
  const dealId = typeof body?.dealId === "string" ? body.dealId : "";
  return dealId && (await channelPriceRecordRepository.dealExists(dealId)) ? dealId : null;
}

export async function PUT(request: Request) {
  const auth = await requireAuth();
  if (!auth.authenticated) return auth.response;

  const body = await request.json().catch(() => null);
  const url = normalizeOfficialMallUrl(body?.url);
  if (!url) {
    return NextResponse.json(
      { error: "뉴트리원 공식몰의 상품 화면 주소를 넣어 주세요. (예: https://www.nutrione.co.kr/item/dtl/상품번호)" },
      { status: 400 },
    );
  }
  const dealId = await readDealId(body);
  if (!dealId) return NextResponse.json({ error: "판매 조건을 찾을 수 없습니다." }, { status: 404 });

  let product: OfficialMallProduct;
  try {
    product = await fetchOfficialMallProduct(url);
  } catch (error) {
    console.error("[price-monitoring/official-mall] read failed", error);
    const reason = error instanceof Error && error.name === "Error" ? error.message : "공식몰에 접속하지 못했습니다.";
    return NextResponse.json({ error: reason }, { status: 502 });
  }
  await channelPriceRecordRepository.linkOfficialMall(dealId, url);
  await channelPriceRecordRepository.saveOfficial(dealId, url, product);
  return NextResponse.json({ product });
}

export async function DELETE(request: Request) {
  const auth = await requireAuth();
  if (!auth.authenticated) return auth.response;

  const dealId = await readDealId(await request.json().catch(() => null));
  if (!dealId) return NextResponse.json({ error: "판매 조건을 찾을 수 없습니다." }, { status: 404 });
  await channelPriceRecordRepository.unlinkOfficialMall(dealId);
  return NextResponse.json({ ok: true });
}
