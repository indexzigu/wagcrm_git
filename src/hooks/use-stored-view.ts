"use client";

import { useCallback, useSyncExternalStore } from "react";

const CHANGE_EVENT = "wag-crm:stored-view-change";

function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

/**
 * 마지막에 고른 보기(칸반/목록 등)를 이 브라우저에 남긴다. 저장된 값이 없거나 목록에 없으면
 * `views` 의 첫 값이 기본이다. 검색어·필터는 대상이 아니다 — 남으면 줄이 사라진 것처럼 보인다.
 * `views` 는 렌더마다 새로 만들지 말고 모듈 상수로 넘긴다.
 */
export function useStoredView<T extends string>(
  storageKey: string,
  views: readonly [T, ...T[]],
): [T, (next: T) => void] {
  const view = useSyncExternalStore(
    subscribe,
    () => {
      const stored = window.localStorage.getItem(storageKey);
      return views.find((candidate) => candidate === stored) ?? views[0];
    },
    () => views[0],
  );
  const setView = useCallback(
    (next: T) => {
      window.localStorage.setItem(storageKey, next);
      window.dispatchEvent(new Event(CHANGE_EVENT));
    },
    [storageKey],
  );
  return [view, setView];
}
