"use client";

import { useSyncExternalStore } from "react";

/** 목록 옆에 정보 칸(352px)을 붙여도 표가 읽히는 최소 창 너비. 더 좁으면 종전처럼 창으로 연다. */
const QUERY = "(min-width: 1280px)";

function subscribe(onChange: () => void) {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export function useWideScreen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => false,
  );
}
