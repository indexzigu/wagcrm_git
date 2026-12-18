"use client";

import { useState, useEffect } from "react";
import { isMobileUserAgent } from "@/lib/mobile-user-agent";

type WebAppEnvironment = {
  isReady: boolean;
  isMobile: boolean;
  isStandalone: boolean;
  isIos: boolean;
};

function detectEnvironment(): Omit<WebAppEnvironment, "isReady"> {
  const userAgent = window.navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(userAgent);
  // 폰만 모바일 — 태블릿 브라우저는 PC 화면·스탠드얼론 게이트 미적용(서버 분기와 같은 정본).
  const isMobile = isMobileUserAgent(userAgent);
  const standaloneMedia = window.matchMedia("(display-mode: standalone)").matches;
  const navigatorStandalone =
    "standalone" in window.navigator &&
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;

  return {
    isMobile,
    isStandalone: standaloneMedia || navigatorStandalone,
    isIos,
  };
}

export function useWebAppEnvironment(): WebAppEnvironment {
  const [env, setEnv] = useState<WebAppEnvironment>({
    isReady: false,
    isMobile: false,
    isStandalone: false,
    isIos: false,
  });

  useEffect(() => {
    setEnv({
      ...detectEnvironment(),
      isReady: true,
    });
  }, []);

  return env;
}
