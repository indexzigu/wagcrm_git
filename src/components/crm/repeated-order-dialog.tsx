'use client';

import React from 'react';
import { DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ShippingDialogFrame } from './shipping/modals/ShippingDialogFrame';
import type { RepeatedOrder } from '@/lib/order-converter/po-file-history';

// 「주문확인」으로 받은 발주서에 이미 발주한 주문이 다시 들어 있을 때 뜬다. 토스트로 두지 않는 이유:
// 발주서를 거래처에 보내기 전에 줄을 지워야 하는 일이라, 사라지는 알림이면 놓친 채 두 번 발송된다.

function formatIssuedOn(ymd: string): string {
  const [, month, day] = ymd.split('-');
  return `${Number(month)}월 ${Number(day)}일`;
}

export default function RepeatedOrderDialog({
  campaignName,
  orders,
  onClose,
}: {
  campaignName: string;
  orders: readonly RepeatedOrder[];
  onClose: () => void;
}) {
  return (
    <ShippingDialogFrame onClose={onClose} className="sm:max-w-md max-h-[85vh]">
      <div className="p-5 border-b border-slate-100 shrink-0">
        <DialogTitle className="text-lg font-bold text-slate-800">
          이미 발주한 주문 <span className="tabular-nums">{orders.length.toLocaleString('ko-KR')}</span>건이 또 들어 있습니다
        </DialogTitle>
        <p className="text-sm font-medium text-slate-700 mt-1 break-words">{campaignName}</p>
        <p className="text-sm text-slate-600 mt-1">
          전에 받은 발주서의 다른 주문은 발송됐는데, 아래 주문은 네이버에 송장이 등록되지 않았습니다. 이대로 보내면 같은
          상품이 두 번 나갈 수 있습니다.
        </p>
      </div>

      <ul className="p-5 overflow-y-auto [scrollbar-gutter:stable] space-y-3">
        {orders.map((order) => (
          <li key={order.productOrderId} className="text-sm text-slate-700">
            <p className="font-semibold text-slate-900">
              {order.recipientName || '—'}
              <span className="ml-2 text-xs font-medium text-status-caution-text">
                {formatIssuedOn(order.issuedOn)} 발주서부터 있음
              </span>
            </p>
            <p className="break-words">
              {order.optionName || '—'} · <span className="tabular-nums">{order.quantity.toLocaleString('ko-KR')}</span>개
            </p>
            <p className="text-xs text-slate-600 tabular-nums">상품주문번호 {order.productOrderId}</p>
          </li>
        ))}
      </ul>

      <div className="p-5 border-t border-slate-100 bg-slate-50 rounded-b-2xl shrink-0">
        <p className="text-sm text-slate-700">
          거래처에서 이미 보냈는지 확인하세요. 보냈다면 발주서에서 이 줄을 지우고 네이버에 송장번호를 등록하세요.
        </p>
        <div className="mt-3 flex justify-end">
          <Button type="button" onClick={onClose}>확인</Button>
        </div>
      </div>
    </ShippingDialogFrame>
  );
}
