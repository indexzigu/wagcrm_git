import { existsSync, readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 네이버 커머스 OAuth 토큰 발급 요청의 "형태" 계약.
 *
 * 발급 경로는 둘이다(`naver-commerce-api.ts` · `naver-commerce-client.ts`). 둘 다
 * POST + form-urlencoded 본문(쿼리스트링 없음)으로 보낸다 — 이 형태가 바뀌거나(예: 값을
 * URL 쿼리로 이동) 알려진 모양의 제3 발급 경로가 생기면 이 테스트가 깨진다.
 * 값은 전부 가짜다.
 *
 * 소스 스캔의 범위: `src/` · `scripts/` · `prisma/` · `e2e/` · `infra/` 와 레포 루트 최상위 파일
 * (`generated`·`node_modules`·점 시작 항목 제외). **모든 제3 발급 경로를 잡는다는 보증이 아니다.**
 * 알려진 한계: 별칭(`const f = fetch`) · axios / https.request / got.post 같은 다른 클라이언트 ·
 * 객체 맵에 담은 URL · `+=` 재할당 · 낱말 쪼개기(`"o"+"auth"`) · 8진 이스케이프 ·
 * 해석 깊이 8 제한 · 다른 파일에서 import 한 상수.
 */

const proxyFetchMock = vi.fn();
vi.mock('./fetch-client', () => ({
  proxyFetch: (...args: unknown[]) => proxyFetchMock(...args),
}));
vi.mock('bcrypt', () => ({ default: { hashSync: () => 'signed' } }));
vi.mock('./naver-api-usage', () => ({
  getNaverCallTally: () => undefined,
  noteNaverHttpAttempt: vi.fn(),
  noteNaverRateLimitRetry: vi.fn(),
  noteNaverTokenRefresh: vi.fn(),
  toNaverEndpointLabel: (p: string) => p,
  recordNaverCallFailure: vi.fn(),
}));

const ISSUERS = [
  {
    file: 'src/lib/order-converter/naver-commerce-api.ts',
    issue: async () => (await import('./naver-commerce-api')).getNaverToken(),
  },
  {
    file: 'src/lib/order-converter/naver-commerce-client.ts',
    issue: async () => (await import('./naver-commerce-client')).getAccessToken(true),
  },
] as const;

beforeEach(() => {
  vi.resetModules();
  proxyFetchMock.mockReset();
  proxyFetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ access_token: 'tok', expires_in: 7200 }),
  });
  vi.stubGlobal('fetch', () => {
    throw new Error('unmocked fetch');
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  process.env.NAVER_CLIENT_ID = 'id';
  process.env.NAVER_CLIENT_SECRET = 'secret';
  delete process.env.NAVER_CLIENT_SECRET_BASE64;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each(ISSUERS)('토큰 발급 요청 형태: $file', ({ issue }) => {
  async function capture() {
    await issue();
    expect(proxyFetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = proxyFetchMock.mock.calls[0] as [string, RequestInit];
    return { url, init };
  }

  it('POST + form-urlencoded, URL 에 쿼리스트링 없음', async () => {
    const { url, init } = await capture();
    expect(init.method).toBe('POST');
    const headers = new Headers(init.headers as HeadersInit);
    expect(headers.get('content-type')).toBe('application/x-www-form-urlencoded');
    expect(headers.has('authorization')).toBe(false);
    expect(String(url)).toContain('oauth2/token');
    expect(String(url)).not.toContain('?');
  });

  it('본문 파라미터: 필수 5종, account_id 없음', async () => {
    const { init } = await capture();
    expect(typeof init.body).toBe('string');
    const params = new URLSearchParams(init.body as string);
    expect(params.get('client_id')).toBe('id');
    expect(params.get('timestamp')).toMatch(/^\d+$/);
    expect(params.get('grant_type')).toBe('client_credentials');
    expect(params.get('client_secret_sign')).toBeTruthy();
    expect(params.get('type')).toBe('SELF');
    expect(params.has('account_id')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 소스 스캔: "oauth2/token" 을 URL 로 호출하는 곳은 정확히 발급 경로 둘뿐이다.
// ---------------------------------------------------------------------------

// 알려진 한계: `const f = fetch` 같은 별칭 호출, axios / https.request 등 다른 HTTP 클라이언트, `oauth` 낱말 중간을 쪼개 잇는 URL 은 다루지 않는다.
const FETCH_CALLEES = new Set(['fetch', 'proxyFetch', 'got', 'gotScraping', 'nodeFetch']);

function calleeName(expr: ts.Expression): string | null {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text; // e.g. undici.fetch
  return null;
}

/** 파일 전체(스코프 무관)의 `const X = <식>` 초기화식을 이름으로 모은 지도(참조 해석용). */
function collectInitializers(sf: ts.SourceFile): Map<string, ts.Expression[]> {
  const inits = new Map<string, ts.Expression[]>();
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      inits.set(node.name.text, [...(inits.get(node.name.text) ?? []), node.initializer]);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return inits;
}

/**
 * URL 인자식이 취할 수 있는 문자열 후보들을 돌려준다 — 리터럴·템플릿·`+`·`new URL(a, b)`
 * (`.toString()` / `.href` 포함)·상수 참조(초기화식 재귀 해석, 같은 이름이 여럿이면 전부 후보).
 * 후보 폭발·순환은 깊이 8 · 개수 32 로 제한한다.
 */
function urlTexts(expr: ts.Expression, inits: Map<string, ts.Expression[]>, depth = 0): string[] {
  if (depth > 8) return [''];
  const rec = (e: ts.Expression) => urlTexts(e, inits, depth + 1);
  const cross = (parts: string[][]) =>
    parts.reduce<string[]>((acc, opts) => acc.flatMap((x) => opts.map((o) => x + o)).slice(0, 32), ['']);
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return [expr.text];
  if (ts.isIdentifier(expr)) {
    const list = inits.get(expr.text);
    return list ? list.flatMap(rec).slice(0, 32) : [''];
  }
  if (ts.isTemplateExpression(expr)) {
    return cross([[expr.head.text], ...expr.templateSpans.flatMap((sp) => [rec(sp.expression), [sp.literal.text]])]);
  }
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return cross([rec(expr.left), rec(expr.right)]);
  }
  if (ts.isNewExpression(expr) && ts.isIdentifier(expr.expression) && expr.expression.text === 'URL') {
    return cross((expr.arguments ?? []).map(rec));
  }
  // `<식>.href` / `<식>.toString()` 은 식 자체와 같은 문자열로 본다.
  if (ts.isPropertyAccessExpression(expr) && expr.name.text === 'href') return rec(expr.expression);
  if (
    ts.isCallExpression(expr) &&
    ts.isPropertyAccessExpression(expr.expression) &&
    expr.expression.name.text === 'toString' &&
    expr.arguments.length === 0
  ) {
    return rec(expr.expression.expression);
  }
  if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr)) return rec(expr.expression);
  return [''];
}

/** 소스에 fetch 계열 호출 중 URL 인자가 oauth2/token 을 담은 것이 있는가(AST 기준). */
function callsTokenEndpoint(source: string, fileName = 'probe.ts'): boolean {
  // 비용 절감: 호출 이름이 아예 없을 수 없는 파일은 파싱하지 않는다. `\\u` 는 유니코드 이스케이프로
  // 쓴 식별자(`\\u0066etch`)도 파싱 대상에 남기려는 것 — 등가성을 지름길이 깨지 않게 한다.
  if (!/fetch|got|\\u/i.test(source)) return false;
  // 2단계: 엔드포인트 문자열은 `oauth` 조각(또는 \\u·\\x 이스케이프)을 한 덩어리로 담아야 한다.
  // (낱말 중간을 쪼개 잇는 방식은 알려진 한계.) 이 단계가 파싱 대상을 수십 건으로 줄인다.
  if (!/oauth|\\[ux]/i.test(source)) return false;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false);
  const inits = collectInitializers(sf);
  let found = false;
  const visit = (node: ts.Node) => {
    if (found) return;
    if (ts.isCallExpression(node)) {
      const name = calleeName(node.expression);
      if (name && FETCH_CALLEES.has(name) && node.arguments[0]) {
        if (urlTexts(node.arguments[0], inits).some((t) => t.includes('oauth2/token'))) found = true;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

const SCAN_EXT = /\.[cm]?[jt]sx?$/;
const EXTRA_DIRS = ['prisma', 'e2e', 'infra'];

function walk(dir: string, out: string[] = []): string[] {
  const abs = join(process.cwd(), dir);
  if (!existsSync(abs)) return out;
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'generated' || entry.name.startsWith('.')) continue;
    const rel = join(dir, entry.name);
    if (entry.isDirectory()) walk(rel, out);
    else if (SCAN_EXT.test(entry.name)) out.push(rel);
  }
  return out;
}

/** 레포 루트 최상위 파일(설정 파일 등). */
function rootFiles(): string[] {
  return readdirSync(process.cwd(), { withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith('.') && SCAN_EXT.test(e.name))
    .map((e) => e.name);
}

describe('oauth2/token 호출 지점 계약(소스 스캔)', () => {
  it('스캔 범위(src·scripts·prisma·e2e·infra·루트 파일) 안에서 토큰 엔드포인트를 호출하는 파일은 발급 경로 둘뿐이다', () => {
    const files = [...walk('src'), ...walk('scripts'), ...EXTRA_DIRS.flatMap((d) => walk(d)), ...rootFiles()];
    expect(files.length).toBeGreaterThan(100); // 스캔이 실제로 코퍼스를 읽었다는 양성 대조
    const hits = files
      .filter((f) => callsTokenEndpoint(readFileSync(join(process.cwd(), f), 'utf8'), f))
      .map((f) => relative('.', f))
      .sort();
    expect(hits).toEqual(ISSUERS.map((i) => i.file).sort());
  });

  describe('스캐너 반증 프로브(같은 함수)', () => {
    it('scripts 에서 템플릿 URL 로 직접 호출하면 잡는다', () => {
      expect(callsTokenEndpoint('fetch(`${BASE}/oauth2/token?client_id=x`)')).toBe(true);
    });

    it('초기화식이 템플릿·연결인 상수 참조와 new URL 도 잡는다', () => {
      expect(callsTokenEndpoint('const url = `${BASE}/v1/oauth2/token`; await proxyFetch(url, {})')).toBe(true);
      expect(callsTokenEndpoint('const url = BASE + "/v1/oauth2/token"; fetch(url)')).toBe(true);
      expect(callsTokenEndpoint('fetch(new URL("/v1/oauth2/token", BASE))')).toBe(true);
      expect(callsTokenEndpoint('await got("https://h/v1/oauth2/token")')).toBe(true);
    });

    it('유니코드 이스케이프 식별자도 사전 필터를 통과해 잡는다', () => {
      expect(callsTokenEndpoint('\\u0066etch("https://h/v1/oauth2/token")')).toBe(true);
    });

    it('같은 이름 const 가 여러 함수에 있어도 하나라도 엔드포인트면 잡는다(양쪽 순서)', () => {
      const tok = 'async function a(){ const url = `${B}/v1/oauth2/token`; return fetch(url) }';
      const other = 'async function b(){ const url = `${B}/v1/products`; return fetch(url) }';
      expect(callsTokenEndpoint(`${tok} ${other}`)).toBe(true);
      expect(callsTokenEndpoint(`${other} ${tok}`)).toBe(true);
      expect(callsTokenEndpoint(other)).toBe(false);
    });

    it('new URL(...).toString() · .href 와 식별자의 .href 도 잡는다', () => {
      expect(callsTokenEndpoint('fetch(new URL("/v1/oauth2/token", B).toString())')).toBe(true);
      expect(callsTokenEndpoint('const u = new URL("/v1/oauth2/token", B); fetch(u.href)')).toBe(true);
    });

    it('상수 참조·proxyFetch·문자열 연결도 잡는다', () => {
      expect(callsTokenEndpoint('const U = "https://h/v1/oauth2/token"; await proxyFetch(U, {})')).toBe(true);
      expect(callsTokenEndpoint('await proxyFetch("https://h/v1/" + "oauth2/token")')).toBe(true);
      expect(callsTokenEndpoint('await undici.fetch("https://h/v1/oauth2/token")')).toBe(true);
    });

    it('주석·단순 문자열 상수·경로 분류 호출은 잡지 않는다', () => {
      expect(callsTokenEndpoint('// fetch("https://h/oauth2/token")\n/* proxyFetch("/oauth2/token") */')).toBe(false);
      expect(callsTokenEndpoint('const P = "/oauth2/token"; if (path.includes("/oauth2/token")) return 1;')).toBe(false);
      expect(callsTokenEndpoint('fetch("https://h/v1/products/search")')).toBe(false);
    });
  });
});
