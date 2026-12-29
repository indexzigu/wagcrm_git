'use client';

import { useSyncExternalStore } from 'react';

/** 주문 관리 보기 — 카드가 기본이고, 고른 보기는 이 브라우저에 남는다. */
export type OrderViewMode = 'card' | 'list';

export const ORDER_VIEW_MODE_STORAGE_KEY = 'wag-crm-order-view-mode';
const CHANGE_EVENT = 'wag-crm-order-view-mode-change';

function subscribe(callback: () => void) {
  window.addEventListener('storage', callback);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

const getSnapshot = (): OrderViewMode =>
  window.localStorage.getItem(ORDER_VIEW_MODE_STORAGE_KEY) === 'list' ? 'list' : 'card';

function setOrderViewMode(next: OrderViewMode) {
  window.localStorage.setItem(ORDER_VIEW_MODE_STORAGE_KEY, next);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function useOrderViewMode(): [OrderViewMode, (next: OrderViewMode) => void] {
  return [useSyncExternalStore(subscribe, getSnapshot, () => 'card' as const), setOrderViewMode];
}
