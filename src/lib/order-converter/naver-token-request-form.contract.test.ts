import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';
import ts from 'typescript';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 네이버 커머스 OAuth 토큰 발급 요청의 "형태" 계약.
 *
 * 발급 경로는 둘이다(`naver-commerce-api.ts` · `naver-commerce-client.ts`). 둘 다
 * POST + form-urlencoded 본문(쿼리스트링 없음)으로 보낸다 — 이 형태가 바뀌거나(예: 값을
 * URL 쿼리로 이동) 제3의 발급 경로가 생기면 이 테스트가 깨진다.
 * 값은 전부 가짜다.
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
  vi.spyOn(console, 'log').mockImplementation(() => {});
  process.env.NAVER_CLIENT_ID = 'id';
  process.env.NAVER_CLIENT_SECRET = 'secret';
  delete process.env.NAVER_CLIENT_SECRET_BASE64;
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

const FETCH_CALLEES = new Set(['fetch', 'proxyFetch']);

function calleeName(expr: ts.Expression): string | null {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text; // e.g. undici.fetch
  return null;
}

/** 파일 최상위 `const X = "..."` 문자열 상수를 모은다(참조 해석용). */
function collectStringConsts(sf: ts.SourceFile): Map<string, string> {
  const consts = new Map<string, string>();
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer))
    ) {
      consts.set(node.name.text, node.initializer.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return consts;
}

/** URL 인자식에서 확정 가능한 문자열 조각을 이어 붙인다(리터럴·템플릿·상수 참조·`+`). */
function urlText(expr: ts.Expression, consts: Map<string, string>): string {
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return expr.text;
  if (ts.isIdentifier(expr)) return consts.get(expr.text) ?? '';
  if (ts.isTemplateExpression(expr)) {
    return (
      expr.head.text + expr.templateSpans.map((s) => urlText(s.expression, consts) + s.literal.text).join('')
    );
  }
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return urlText(expr.left, consts) + urlText(expr.right, consts);
  }
  if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr)) return urlText(expr.expression, consts);
  return '';
}

/** 소스에 fetch/proxyFetch 호출 중 URL 인자가 oauth2/token 을 담은 것이 있는가(AST 기준). */
function callsTokenEndpoint(source: string, fileName = 'probe.ts'): boolean {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const consts = collectStringConsts(sf);
  let found = false;
  const visit = (node: ts.Node) => {
    if (found) return;
    if (ts.isCallExpression(node)) {
      const name = calleeName(node.expression);
      if (name && FETCH_CALLEES.has(name) && node.arguments[0]) {
        if (urlText(node.arguments[0], consts).includes('oauth2/token')) found = true;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

const SCAN_EXT = /\.(ts|tsx|mjs|js)$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const rel = join(dir, entry.name);
    if (entry.isDirectory()) walk(rel, out);
    else if (SCAN_EXT.test(entry.name)) out.push(rel);
  }
  return out;
}

describe('oauth2/token 호출 지점 계약(소스 스캔)', () => {
  it('src/·scripts/ 에서 토큰 엔드포인트를 호출하는 파일은 발급 경로 둘뿐이다', () => {
    const files = [...walk('src'), ...walk('scripts')];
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
