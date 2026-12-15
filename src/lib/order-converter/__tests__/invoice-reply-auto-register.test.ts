import { describe, expect, it, vi } from 'vitest';
import { autoRegisterInvoiceReply, autoRegisterInvoiceReplies } from '../invoice-reply-auto-register';

/** 송장 회신 자동 등록 — 네이버·DB 는 가짜. 주문번호·송장번호는 허구. */

const ok = (over: Record<string, unknown> = {}) => ({
  ok: true as const,
  successCount: 0,
  failCount: 0,
  skipCount: 0,
  skipped: [],
  failed: [],
  firstFailReason: null,
  dispatchResponse: null,
  ...over,
});

function makeDb(campaignId = 'oc-1') {
  return {
    orderFulfillmentState: {
      findMany: vi.fn(async ({ where }: any) =>
        (where.productOrderId.in as string[]).map((productOrderId) => ({ productOrderId, campaignId })),
      ),
    },
    orderActionLog: { create: vi.fn(async (_args: any) => ({})) },
  };
}

const map = (n: number, extra: Record<string, { 택배사: string; 송장번호: string }> = {}) => ({
  ...Object.fromEntries(
    Array.from({ length: n }, (_, i) => [`20261215${String(i).padStart(8, '0')}`, { 택배사: 'CJ대한통운', 송장번호: `9${i}` }]),
  ),
  ...extra,
});

describe('autoRegisterInvoiceReply', () => {
  it('사은품 가상 번호는 빼고, 20건씩 나눠 보내고, 합계를 기록한다', async () => {
    const db = makeDb();
    const dispatch = vi.fn(async (reqs: any[]) => ok({ successCount: reqs.length }));
    const out = await autoRegisterInvoiceReply(
      { orderCampaignId: 'oc-1', campaignName: 'c', trackingMap: map(25, { '2026121500000000_02G': { 택배사: 'CJ대한통운', 송장번호: '1' } }) },
      { db, dispatch },
    );
    expect(out).toEqual({ kind: "dispatched", successCount: 25, failCount: 0, skipCount: 0, excludedCount: 0 });
    expect(dispatch.mock.calls.map((c) => c[0].length)).toEqual([20, 5]);
    const log = (db.orderActionLog.create.mock.calls[0] as any[])[0].data;
    expect(log).toMatchObject({ status: 'OK', successCount: 25, skipCount: 1, actor: 'AUTO:scan-invoice-replies' });
  });

  it('네이버 오류(던짐)는 그 청크를 실패로 세고 기록한다', async () => {
    const db = makeDb();
    const dispatch = vi.fn(async () => {
      throw new Error('boom');
    });
    const out = await autoRegisterInvoiceReply({ orderCampaignId: 'oc-1', campaignName: 'c', trackingMap: map(2) }, { db, dispatch });
    expect(out).toEqual({ kind: 'error', reason: 'boom' });
    expect((db.orderActionLog.create.mock.calls[0] as any[])[0].data).toMatchObject({ status: 'ERROR', failCount: 2 });
  });

  it('여러 회신 중 하나가 실패해도 나머지는 진행한다', async () => {
    const db = makeDb();
    const dispatch = vi
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockImplementation(async (reqs: any[]) => ok({ successCount: reqs.length }));
    const summary = await autoRegisterInvoiceReplies(
      [
        { orderCampaignId: 'oc-1', campaignName: 'a', trackingMap: map(1) },
        { orderCampaignId: 'oc-1', campaignName: 'b', trackingMap: map(2) },
      ],
      { db, dispatch },
    );
    expect(summary).toMatchObject({ attempted: 2, erroredReplies: 1, dispatchedReplies: 1, successCount: 2 });
  });
});

describe('formatAutoRegisterSlackReport', () => {
  it('완료·부분 실패·멈춤을 한 통에 쉬운 말로 적는다', async () => {
    const { formatAutoRegisterSlackReport } = await import('../invoice-reply-auto-register');
    const text = formatAutoRegisterSlackReport([
      { campaignName: '캠페인A', outcome: { kind: 'dispatched', successCount: 3, failCount: 0, skipCount: 0, excludedCount: 0 } },
      { campaignName: '캠페인B', outcome: { kind: 'dispatched', successCount: 2, failCount: 1, skipCount: 0, excludedCount: 0 } },
      { campaignName: '캠페인C', outcome: { kind: 'blocked', reason: '택배사를 인식하지 못했습니다' } },
      { campaignName: '캠페인<D>', outcome: { kind: 'dispatched', successCount: 0, failCount: 0, skipCount: 2, excludedCount: 0 } },
    ])!;
    expect(text.split('\n')).toEqual([
      '*송장 회신 자동 등록 결과*',
      ':white_check_mark: *캠페인A* 송장 3건 네이버 발송처리 완료',
      ':warning: *캠페인B* 송장 2건 네이버 발송처리 완료 (실패 1건). 남은 건은 「송장회신」 버튼으로 확인해 주세요',
      ':no_entry: *캠페인C* 송장 자동 등록 멈춤: 택배사를 인식하지 못했습니다. 「송장회신」 버튼으로 직접 처리해 주세요',
      ':warning: *캠페인&lt;D&gt;* 송장 0건 네이버 발송처리 완료 (네이버가 건너뛴 주문 2건(이미 발송됨 등)). 남은 건은 「송장회신」 버튼으로 확인해 주세요',
    ]);
    expect(formatAutoRegisterSlackReport([])).toBeNull();
  });
});
