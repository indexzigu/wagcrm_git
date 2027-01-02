"use client";

import * as React from "react";
import { isMobileUserAgent } from "@/lib/mobile-user-agent";

const subscribe = () => () => {};
const getSnapshot = () => isMobileUserAgent(navigator.userAgent);
const getServerSnapshot = () => false;

/** 서버와 첫 화면 맞추기에서는 false 다. 앱 안에서 화면을 옮길 때는 처음부터 맞는 값이라 PC 화면이 스치지 않는다. */
export function useIsMobile() {
  return React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
