/**
 * 주문 관리 「목록」 보기의 묶음·다음 버튼 판정(순수 함수).
 *
 * 한 캠페인에는 여러 단계의 주문이 섞여 있다. 목록은 그중 **가장 앞 단계**의 버튼 하나만 앞세운다 —
 * 앞 단계를 처리하지 않으면 뒤 단계 주문이 생기지 않기 때문이다.
 * 송장 회신이 이미 와 있으면(`invoiceReply`) 기다리는 일이 아니라 지금 할 일이다.
 * 마감 캠페인은 발주가 끝났으므로 버튼을 앞세우지 않는다(펼친 카드에는 그대로 있다).
 */
export type OrderListAction = 'confirm' | 'request-po' | 'fetch-invoice';
export type OrderListGroup = 'todo' | 'waiting' | 'idle' | 'closed';

export const ORDER_LIST_GROUP_LABELS: Record<OrderListGroup, string> = {
  todo: '지금 할 일',
  waiting: '송장 회신 기다리는 중',
  idle: '할 일 없음',
  closed: '마감',
};

export type OrderListStageInput = {
  isActive?: boolean;
  newOrderBeforeCount?: number;
  newOrderAfterCount?: number;
  pendingCount?: number;
  shippingCount?: number;
  completedCount?: number;
  invoiceReply?: unknown;
};

export type OrderListStage = {
  group: OrderListGroup;
  action: OrderListAction | null;
  /** 지금 단계 낱말과 건수. 주문이 없거나 마감이면 null. */
  status: { label: string; count: number } | null;
};

export function resolveOrderListStage(camp: OrderListStageInput): OrderListStage {
  if (camp.isActive === false) return { group: 'closed', action: null, status: null };
  const unconfirmed = camp.newOrderBeforeCount ?? 0;
  const awaitingPo = camp.newOrderAfterCount ?? 0;
  const pending = camp.pendingCount ?? 0;
  if (unconfirmed > 0) return { group: 'todo', action: 'confirm', status: { label: '미확인', count: unconfirmed } };
  if (awaitingPo > 0) return { group: 'todo', action: 'request-po', status: { label: '발주대기', count: awaitingPo } };
  if (pending > 0) {
    return {
      group: camp.invoiceReply ? 'todo' : 'waiting',
      action: 'fetch-invoice',
      status: { label: camp.invoiceReply ? '회신도착' : '배송대기', count: pending },
    };
  }
  const shipping = camp.shippingCount ?? 0;
  if (shipping > 0) return { group: 'idle', action: null, status: { label: '배송중', count: shipping } };
  const completed = camp.completedCount ?? 0;
  return { group: 'idle', action: null, status: completed > 0 ? { label: '배송완료', count: completed } : null };
}

const GROUP_ORDER: OrderListGroup[] = ['todo', 'waiting', 'idle', 'closed'];

/** 묶음 순서로 다시 세운다. 같은 묶음 안에서는 받은 순서를 지킨다. */
export function sortForOrderList<T extends OrderListStageInput>(campaigns: readonly T[]): T[] {
  return GROUP_ORDER.flatMap((group) => campaigns.filter((camp) => resolveOrderListStage(camp).group === group));
}
