"use client";

import * as React from "react";
import { isMobileUserAgent } from "@/lib/mobile-user-agent";

export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState(false);

  React.useEffect(() => {
    const userAgent = typeof window.navigator === "undefined" ? "" : navigator.userAgent;
    setIsMobile(isMobileUserAgent(userAgent));
  }, []);

  return isMobile;
}
