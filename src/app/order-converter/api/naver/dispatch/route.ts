import { NextRequest, NextResponse } from 'next/server';
import { withProxySource } from '@/lib/order-converter/proxy-usage';
import { dispatchNaverProductOrders } from '@/lib/order-converter/naver-dispatch-core';

// 발송 처리 — 본체는 `naver-dispatch-core.ts`(송장 회신 자동 등록과 공유).
// 이 요청 안에서 나가는 프록시(Fixie) 요청을 경로별 일 집계에서 dispatch 로 센다(proxy-usage.ts).
export const POST = withProxySource('dispatch', handleDispatchPost);

async function handleDispatchPost(request: NextRequest) {
  try {
    const { dispatchRequests } = await request.json();

    if (!dispatchRequests || !Array.isArray(dispatchRequests) || dispatchRequests.length === 0) {
      return NextResponse.json({ error: 'dispatchRequests is required and must be a non-empty array' }, { status: 400 });
    }

    const result = await dispatchNaverProductOrders(dispatchRequests);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    const { ok: _ok, ...outcome } = result;
    return NextResponse.json(outcome);
  } catch (error: any) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    console.error('Dispatch API Error:', errorMsg);
    return NextResponse.json({ error: errorMsg }, { status: 500 });
  }
}
