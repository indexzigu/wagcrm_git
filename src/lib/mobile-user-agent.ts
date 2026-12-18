/**
 * UA 기반 모바일(폰) 판정의 서버·클라이언트 공용 정본.
 *
 * 클라이언트 분기(`useIsMobile`, src/hooks/use-mobile.ts · `useWebAppEnvironment`)와
 * 서버 분기(/ · /pipeline · /schedule)가 반드시 같은 집합을 판정해야 한다 — 서버는
 * 모바일로 봤는데 클라이언트가 데스크톱 뷰를 그리면 데스크톱 UI가 빈
 * 마스터데이터(딜·셀러 픽커)를 받는 사고가 된다. 판정은 이 파일 하나만 쓴다.
 *
 * 태블릿은 모바일이 아니다(오너 요청 2026-12-18): 태블릿 브라우저로 접속하면 PC 화면을
 * 그대로 쓴다. iPad UA 는 "Mobile/15E148" 토큰을 달고 오므로 일반 Mobile 매칭보다
 * 먼저 태블릿을 걸러낸다. Android 는 폰만 "Mobile" 을 붙인다(태블릿은 안 붙임).
 */
export const TABLET_USER_AGENT_REGEX = /iPad|Tablet|PlayBook|Silk|Kindle/i;

export const MOBILE_USER_AGENT_REGEX =
  /iPhone|iPod|Android.*Mobile|Mobile.*Android|webOS|BlackBerry|IEMobile|Opera Mini|Windows Phone/i;

export function isTabletUserAgent(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  if (TABLET_USER_AGENT_REGEX.test(userAgent)) return true;
  // Android 인데 Mobile 토큰이 없으면 태블릿(Chrome·삼성 인터넷 태블릿 UA 규약).
  return /Android/i.test(userAgent) && !/Mobile/i.test(userAgent);
}

export function isMobileUserAgent(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  if (isTabletUserAgent(userAgent)) return false;
  return MOBILE_USER_AGENT_REGEX.test(userAgent);
}
