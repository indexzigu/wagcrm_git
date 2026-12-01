/**
 * Meta Graph(Instagram) 오류 코드 표 — **순수 모듈**(Prisma·I/O 없음).
 *
 * 두 소비처가 같은 표를 본다: `instagram-graph-error.ts`(BD 응답 분류, Prisma 를 끌어옴)와
 * `cron-error-kind.ts`(크론 오류 문구 분류, Prisma 를 끌어오면 안 됨). 숫자 표를 두 곳에 적으면
 * 모양이 갈라지므로 여기 한 곳에만 둔다(`instagram-graph-codes.contract.test.ts` 가 import 를 강제한다).
 *
 * ⚠️ 「그 밖의 코드는 전부 계정 문제」 기본값을 이 모듈에 두지 말 것. 그 기본값은 HTTP 상태 보정을 거친 뒤에만
 * 성립한다(`resolveKind` 의 마지막 줄). 크론 분류기는 HTTP 상태가 없고, Meta 일시 장애 코드(1·2)가 계정
 * 오류로 둔갑한다. 계정 코드는 명시 목록으로만 정한다.
 */

/**
 * 자격증명·권한 실패 코드. 전부 **토큰을 고쳐야** 풀린다.
 *  3=앱이 이 기능 권한 없음 · 10=권한 없음 · 102=세션 만료 · 190=OAuth 토큰 무효/만료 ·
 *  200=권한 오류 · 2500=유효한 액세스 토큰 필요
 */
export const GRAPH_AUTH_CODES: ReadonlySet<number> = new Set([3, 10, 102, 190, 200, 2500]);

/** 호출 한도 코드. 4=앱 한도 · 17=사용자 한도 · 32=페이지 한도 · 613=API 한도 */
export const GRAPH_RATE_LIMIT_CODES: ReadonlySet<number> = new Set([4, 17, 32, 613]);

/**
 * Instagram 플랫폼 전용 한도는 80000 번대에 몰려 있다(80001 이후로 계속 추가됨).
 * 개별 열거는 새 코드가 나올 때마다 조용히 새므로 **구간**으로 막는다.
 */
export const GRAPH_IG_RATE_LIMIT_MIN = 80000;
export const GRAPH_IG_RATE_LIMIT_MAX = 80999;

/** 조회 대상 계정 문제로 **확정**되는 코드. 110 = 잘못된 사용자 ID(핸들 변경·삭제·비즈니스 아님) */
export const GRAPH_ACCOUNT_CONFIRMED_CODES: ReadonlySet<number> = new Set([110]);

/**
 * 조회 대상 계정 문제**일 수도** 있는 코드 — 후보일 뿐 확정하지 않는다.
 * 100 = Invalid parameter 는 요청 쪽 결함에서도 난다.
 */
export const GRAPH_ACCOUNT_CANDIDATE_CODES: ReadonlySet<number> = new Set([100]);

/**
 * 크론이 남기는 Graph 오류 문구 — `<메시지> (code N)` 또는 `(code N/하위코드)`(graphScraper·BD 분류기 표기).
 * 괄호까지 닫혀 있어야 하고 숫자 앞뒤는 막는다(「(code 1900)」·「(exit code 10)」·「code 10」은 제외).
 * 한계: 다른 API 가 똑같이 `(code N)` 모양으로 쓰면 구별할 수 없다 — 문구에 접두를 요구하지 않는 이유는
 * 토큰 교환(`instagram-token.ts`)도 같은 모양으로 남기기 때문이다.
 */
const GRAPH_CODE_IN_TEXT = /\(code (\d{1,7})(?:\/(\d{1,9}))?\)/;

export type GraphErrorCode = { code: number; subcode: number | null };

/** 문구에서 Graph 오류 코드를 뽑는다. Graph 표기가 없으면 null. */
export function parseGraphErrorCode(text: string): GraphErrorCode | null {
  const m = GRAPH_CODE_IN_TEXT.exec(text);
  if (!m) return null;
  return { code: Number(m[1]), subcode: m[2] !== undefined ? Number(m[2]) : null };
}

export function isGraphAuthCode(code: number): boolean {
  return GRAPH_AUTH_CODES.has(code);
}

export function isGraphRateLimitCode(code: number): boolean {
  return (
    GRAPH_RATE_LIMIT_CODES.has(code) || (code >= GRAPH_IG_RATE_LIMIT_MIN && code <= GRAPH_IG_RATE_LIMIT_MAX)
  );
}

/** 코드 → 계정 문제 확신도. 명시 목록에 없으면 null(여기서 「그 밖은 계정」으로 접지 않는다). */
export function graphAccountCodeConfidence(code: number): "confirmed" | "candidate" | null {
  if (GRAPH_ACCOUNT_CONFIRMED_CODES.has(code)) return "confirmed";
  if (GRAPH_ACCOUNT_CANDIDATE_CODES.has(code)) return "candidate";
  return null;
}
