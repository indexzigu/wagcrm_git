"use client";

import { useEffect } from "react";

/**
 * 주소의 `?section=<값>` 에 해당하는 구역(`id="<prefix>-<값>"`)으로 내려 준다.
 * 패널 안 구역은 저마다 따로 불러와 높이가 뒤늦게 자라므로 몇 번 다시 맞춘다. 그 사이 사용자가
 * 직접 스크롤하거나 누르면 바로 그만둔다.
 */
export function useScrollToQuerySection(prefix: string, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const section = new URLSearchParams(window.location.search).get("section");
    if (!section) return;
    const timers = [100, 600, 1500].map((delay) =>
      setTimeout(() => document.getElementById(`${prefix}-${section}`)?.scrollIntoView({ block: "start" }), delay),
    );
    const cancel = () => timers.forEach(clearTimeout);
    const events = ["wheel", "pointerdown", "keydown", "touchstart"] as const;
    events.forEach((name) => window.addEventListener(name, cancel, { passive: true }));
    return () => {
      cancel();
      events.forEach((name) => window.removeEventListener(name, cancel));
    };
  }, [prefix, active]);
}
