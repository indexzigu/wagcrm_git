/**
 * 역할(role) 어휘와 operator 접근 경계 — **순수 모듈**(env·Prisma·next 무의존).
 *
 * edge(미들웨어) · node(라우트) · 브라우저(사이드바) 세 런타임이 같은 판정을 공유해야
 * 하므로 여기엔 부수효과가 있는 것을 두지 않는다. 이메일→역할 해석처럼 env를 읽는 부분은
 * `auth-allowlist.ts`(인가 신원 SSOT)가 소유한다.
 *
 * ## operator 가 무엇인가
 * 캠페인 등록까지의 일을 전부 하는 직원 계정이다. 되돌리기 어려운 수정(정산·입금/지급 처리,
 * 캠페인 삭제, 결재, 설정)만 관리자에게 남는다. 어디까지 여는지는 두 곳이 정한다 —
 * 라우트는 `operator-routes.ts`(화이트리스트), 한 라우트 안의 칸은 `operator-limits.ts`.
 */

export type UserRole = "admin" | "operator";

const ROLE_VALUES: readonly UserRole[] = ["admin", "operator"];

/**
 * operator 가 막힌 화면으로 들어오면 되돌리는 곳.
 * `operator-routes.ts` 에 반드시 포함돼 있어야 한다(리다이렉트 루프 방지).
 */
export const OPERATOR_HOME = "/";

/** operator 가 관리자 전용 작업을 시도했을 때의 403 — 화면이 `error` 를 그대로 보여준다. */
export const ADMIN_ONLY_REASON = "admin-only";
export const ADMIN_ONLY_MESSAGE = "관리자만 할 수 있는 작업입니다.";

/**
 * 승인되지 않은 사용자(대기·거절)가 착지하는 화면. 아래 `isPendingAllowedPath` 에
 * 반드시 포함돼 있어야 한다(리다이렉트 루프 방지).
 *
 * ⚠️ 같은 이유로 **역할 게이트도** 이 경로를 통과시켜야 한다 — 미승인 사용자의 역할은
 * 거의 항상 operator 라, 역할 게이트가 여기를 가로채면 `/pending` ↔ `OPERATOR_HOME`
 * 무한 리다이렉트가 된다. 집행은 `supabase/middleware.ts` 의 역할 게이트에서
 * `!isPendingAllowedPath(pathname)` 로 한다.
 */
export const PENDING_HOME = "/pending";

/**
 * 미승인 사용자가 열 수 있는 유일한 경로들. operator 화이트리스트와 같은 이유로
 * 화이트리스트다 — 새 라우트가 기본 공개가 되면 안 된다.
 * 로그아웃(`/auth/`)을 막으면 대기 상태에서 계정을 바꿀 수 없다.
 */
export function isPendingAllowedPath(pathname: string): boolean {
  if (pathname === PENDING_HOME || pathname === "/login") return true;
  return pathname.startsWith("/auth/") || pathname.startsWith("/api/auth/");
}

/**
 * 미들웨어가 심는 **표시용** 역할 쿠키. httpOnly 가 아니다 — 사이드바가 첫 렌더에서
 * 동기적으로 읽어 내비게이션을 그리기 위한 것이다.
 *
 * ⚠️ **권한 경계가 아니다.** 위조해도 얻는 것은 자기 화면의 메뉴 표시뿐이고, 실제 접근은
 * 미들웨어가 Supabase 세션에서 다시 판정한다. 이 쿠키로 서버 판정을 하지 말 것.
 * 매 요청마다 미들웨어가 덮어쓰므로 역할 변경 시 자동으로 따라온다.
 */
export const ROLE_COOKIE = "wag_crm_role";

/** 알 수 없는 값은 null — 호출부가 폴백 규칙을 적용한다(임의 문자열을 역할로 승격 금지). */
export function parseRole(value: unknown): UserRole | null {
  return typeof value === "string" && (ROLE_VALUES as readonly string[]).includes(value)
    ? (value as UserRole)
    : null;
}
