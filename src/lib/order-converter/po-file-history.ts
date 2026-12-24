import { PENDING_FULFILLMENT_STATUSES } from './order-fetch-window';
import type { OrderWrapper, PurchaseOrderRow } from './purchase-order-rows';
import { toKstYmd } from '@/lib/date-utils';

/**
 * 「주문확인」으로 내려받은 발주서에 **이미 발주한 주문이 다시 실렸는가** 판정(순수 — DB·네트워크 없음).
 *
 * 주문확인은 아직 발송 안 된 주문을 전부 싣는다(다시 받는 파일이라 전량이 맞다). 그래서 거래처가 이미
 * 보냈는데 네이버 송장 등록만 빠진 주문은 다음 발주서에 또 실리고, 그대로 보내면 상품이 두 번 나간다.
 * 메일로 보내는 「발주요청」은 발송 기록(poRequestedAt)으로 걸러지지만, 파일을 받아 CRM 밖에서 보내는
 * 흐름에는 그 기록이 없다. 그래서 파일을 만들 때마다 실린 상품주문번호를 남기고 다음 파일과 대조한다.
 *
 * 「전에 받은 파일에 있었다」만으로는 알리지 않는다 — 받아만 두고 보내지 않은 파일이 흔해서 다음 날 정상
 * 주문이 대부분 걸린다. **같은 파일의 다른 주문이 이미 발송된 파일**만 실제로 보낸 발주서로 본다.
 *
 * ⚠️ 알려진 한계: 한 파일의 송장이 통째로 등록되지 않았거나 파일에 주문이 하나뿐이면 「보낸 파일」과 「받아만
 * 둔 파일」을 가를 근거가 없어 알리지 않는다(결제 후 2일이 지나면 기존 발주 지연 경고가 뜬다).
 */

/** 발주서 파일 기록에 쓰는 OrderActionLog.action 값. 버튼 기록이 아니므로 `ORDER_ACTIONS` 에 넣지 않는다. */
export const PO_FILE_ISSUED_ACTION = 'PO_FILE_ISSUED';

/** 발송 전에 끝난 주문 — 발송 비율에서 뺀다. 반품·교환은 이미 나간 상품이라 여기 넣지 않는다. */
const NEVER_SHIPPED_STATUSES = ['PAYMENT_WAITING', 'CANCELED', 'CANCELED_BY_NOPAYMENT'];

/** 대조할 과거 파일 범위 — 이보다 오래 발송이 안 된 주문은 지연 경고가 이미 다룬다. */
export const PO_FILE_LOOKBACK_DAYS = 30;

/**
 * 파일의 주문 중 이 비율 이상이 발송됐으면 「실제로 보낸 발주서」로 본다. 받아만 둔 파일에서 한두 건만
 * 따로 발송한 경우에 나머지 전부를 경고하지 않기 위한 하한이다.
 */
export const SENT_FILE_MIN_SHIPPED_RATIO = 0.2;

export type IssuedPoFile = { issuedAt: Date; productOrderIds: string[] };

export type RepeatedOrder = {
  productOrderId: string;
  recipientName: string;
  optionName: string;
  quantity: number;
  /** 이 주문이 처음 실린 발주서의 날짜(KST `YYYY-MM-DD`). 그 파일을 실제로 보냈는지까지는 알 수 없다. */
  issuedOn: string;
};

export function findRepeatedOrders(args: {
  /** 이번 발주서에 실릴 행. */
  rows: readonly PurchaseOrderRow[];
  /** 이번에 네이버에서 읽은 주문 전부(상태 무관) — 과거 파일의 주문이 아직 미발송인지 여기서 본다. */
  wrappers: readonly OrderWrapper[];
  history: readonly IssuedPoFile[];
}): RepeatedOrder[] {
  const pending = new Set<string>();
  const neverShipped = new Set<string>();
  for (const { productOrder } of args.wrappers) {
    const id = String(productOrder?.productOrderId ?? '').trim();
    const status = String(productOrder?.productOrderStatus ?? '');
    if (!id) continue;
    if ((PENDING_FULFILLMENT_STATUSES as readonly string[]).includes(status)) pending.add(id);
    else if (NEVER_SHIPPED_STATUSES.includes(status)) neverShipped.add(id);
  }

  const firstIssued = new Map<string, Date>();
  const files = [...args.history].sort((a, b) => a.issuedAt.getTime() - b.issuedAt.getTime());
  for (const file of files) {
    // 조회에 안 나온 주문은 발송된 것으로 본다 — 미발송이 남은 날짜는 조회가 생략되지 않는다(order-fetch-window).
    // 전부 취소된 날짜도 생략돼 받아만 둔 파일이 보낸 파일로 보일 수 있다. 놓쳐서 두 번 나가는 것보다 한 번 더
    // 확인하는 편이 싸므로 알리는 쪽을 택한다.
    const valid = Array.from(new Set(file.productOrderIds)).filter((id) => !neverShipped.has(id));
    const shippedCount = valid.filter((id) => !pending.has(id)).length;
    if (shippedCount === 0 || shippedCount / valid.length < SENT_FILE_MIN_SHIPPED_RATIO) continue;
    for (const id of valid) {
      if (pending.has(id) && !firstIssued.has(id)) firstIssued.set(id, file.issuedAt);
    }
  }

  return args.rows.flatMap((row) => {
    const id = String(row.상품주문번호).trim();
    const issuedAt = firstIssued.get(id);
    return issuedAt
      ? [{
          productOrderId: id,
          recipientName: row.수취인명,
          optionName: row.옵션정보,
          quantity: Number(row.수량) || 1,
          issuedOn: toKstYmd(issuedAt),
        }]
      : [];
  });
}

/** OrderActionLog.details → 상품주문번호 목록. 모양이 다르면 빈 목록. */
export function readIssuedOrderIds(details: unknown): string[] {
  const ids = (details as { productOrderIds?: unknown } | null)?.productOrderIds;
  return Array.isArray(ids) ? ids.map((id) => String(id ?? '').trim()).filter(Boolean) : [];
}
