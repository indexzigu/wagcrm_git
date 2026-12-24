import { describe, expect, it } from 'vitest';
import { findRepeatedOrders, readIssuedOrderIds, type IssuedPoFile } from '../po-file-history';
import { buildPurchaseOrderRow, type OrderWrapper } from '../purchase-order-rows';

const wrap = (id: string, status = 'PAYED'): OrderWrapper => ({
  productOrder: { productOrderId: id, productOrderStatus: status, productOption: '옵션 A', quantity: 1, shippingAddress: { name: '홍길동' } },
});
const file = (iso: string, ids: string[]): IssuedPoFile => ({ issuedAt: new Date(iso), productOrderIds: ids });
const find = (wrappers: OrderWrapper[], history: IssuedPoFile[]) =>
  findRepeatedOrders({
    wrappers,
    history,
    rows: wrappers.filter((w) => w.productOrder.productOrderStatus === 'PAYED').map(buildPurchaseOrderRow),
  });
const range = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

describe('findRepeatedOrders', () => {
  it('어제 보낸 발주서에서 송장 등록만 빠진 주문 1건을 짚고, 받아만 둔 파일의 주문은 알리지 않는다', () => {
    const sent = range('a', 10);
    const lateOrders = range('b', 5);
    const missed = 'a9';
    const wrappers = [
      ...sent.map((id) => wrap(id, id === missed ? 'PAYED' : 'DELIVERING')),
      ...lateOrders.map((id) => wrap(id)),
      ...range('c', 5).map((id) => wrap(id)),
    ];
    const result = find(wrappers, [
      file('2026-12-15T01:00:00Z', sent),
      file('2026-12-15T07:00:00Z', [missed, ...lateOrders]), // 오후에 받아만 둔 파일
    ]);
    expect(result).toEqual([
      { productOrderId: missed, recipientName: '홍길동', optionName: '옵션 A', quantity: 1, issuedOn: '2026-12-15' },
    ]);
  });

  it('같은 날 다시 받은 파일이라도 아무것도 발송되지 않았으면 알리지 않는다', () => {
    const ids = range('a', 5);
    expect(find(ids.map((id) => wrap(id)), [file('2026-12-16T01:00:00Z', ids)])).toEqual([]);
  });

  it('취소된 주문은 발송으로 세지 않는다', () => {
    expect(find([wrap('a'), wrap('b', 'CANCELED')], [file('2026-12-16T01:00:00Z', ['a', 'b'])])).toEqual([]);
  });

  it('반품·교환된 주문은 이미 나간 상품이라 발송으로 센다', () => {
    for (const status of ['RETURNED', 'EXCHANGED']) {
      expect(find([wrap('a'), wrap('b', status)], [file('2026-12-16T01:00:00Z', ['a', 'b'])])).toHaveLength(1);
    }
  });

  it('조회에 안 나온 주문은 발송된 것으로 본다(미발송이 없는 날짜는 조회를 생략한다)', () => {
    expect(find([wrap('a')], [file('2026-12-15T00:00:00Z', ['a', 'b'])]).map((o) => o.productOrderId)).toEqual(['a']);
  });

  it('받아만 둔 파일에서 한 건만 따로 발송했으면 나머지를 알리지 않는다', () => {
    const ids = range('a', 10);
    const wrappers = ids.map((id, i) => wrap(id, i === 0 ? 'DELIVERING' : 'PAYED'));
    expect(find(wrappers, [file('2026-12-15T00:00:00Z', ids)])).toEqual([]);
  });

  it('여러 파일에 실렸으면 처음 보낸 날짜를 쓴다(KST)', () => {
    const result = find([wrap('a')], [
      file('2026-12-16T01:00:00Z', ['a', 'y']),
      file('2026-12-14T16:00:00Z', ['a', 'x']), // KST 15일 01시
    ]);
    expect(result[0].issuedOn).toBe('2026-12-15');
  });
});

describe('readIssuedOrderIds', () => {
  it('모양이 다른 기록은 빈 목록으로 읽는다', () => {
    expect(readIssuedOrderIds({ productOrderIds: ['1', ' 2 ', null] })).toEqual(['1', '2']);
    expect(readIssuedOrderIds(null)).toEqual([]);
    expect(readIssuedOrderIds('x')).toEqual([]);
  });
});
