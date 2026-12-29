import { describe, expect, it } from 'vitest';
import { resolveOrderListStage, sortForOrderList } from './order-list-stage';

describe('resolveOrderListStage — 앞 단계 버튼 하나만 앞세운다', () => {
  const full = { newOrderBeforeCount: 3, newOrderAfterCount: 2, pendingCount: 4, shippingCount: 5, completedCount: 6 };

  it('미확인 → 발주대기 → 배송대기 → 배송중 → 배송완료 순으로 내려간다', () => {
    expect(resolveOrderListStage(full)).toEqual({ group: 'todo', action: 'confirm', status: { label: '미확인', count: 3 } });
    expect(resolveOrderListStage({ ...full, newOrderBeforeCount: 0 })).toMatchObject({ group: 'todo', action: 'request-po', status: { count: 2 } });
    expect(resolveOrderListStage({ pendingCount: 4, shippingCount: 5 })).toMatchObject({ group: 'waiting', action: 'fetch-invoice', status: { count: 4 } });
    expect(resolveOrderListStage({ shippingCount: 5, completedCount: 6 })).toMatchObject({ group: 'idle', action: null, status: { label: '배송중' } });
    expect(resolveOrderListStage({ completedCount: 6 })).toMatchObject({ group: 'idle', status: { label: '배송완료' } });
    expect(resolveOrderListStage({})).toEqual({ group: 'idle', action: null, status: null });
  });

  it('송장 회신이 와 있으면 기다리는 일이 아니라 지금 할 일이다', () => {
    expect(resolveOrderListStage({ pendingCount: 4, invoiceReply: {} })).toMatchObject({ group: 'todo', action: 'fetch-invoice' });
  });

  it('마감 캠페인은 남은 건수가 있어도 버튼을 앞세우지 않는다', () => {
    expect(resolveOrderListStage({ ...full, isActive: false })).toEqual({ group: 'closed', action: null, status: null });
  });

  it('정렬은 묶음 순서이고 같은 묶음 안 순서와 개수를 지킨다', () => {
    const rows = [
      { id: 'closed', isActive: false },
      { id: 'idle' },
      { id: 'todo-1', newOrderBeforeCount: 1 },
      { id: 'waiting', pendingCount: 1 },
      { id: 'todo-2', newOrderAfterCount: 1 },
    ];
    expect(sortForOrderList(rows).map((r) => r.id)).toEqual(['todo-1', 'todo-2', 'waiting', 'idle', 'closed']);
  });
});
