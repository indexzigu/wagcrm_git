import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { classifyCronError, graphAccountErrorConfidence } from "../cron-error-kind";
import { matchPlaybook } from "../cron-incident-playbook";
import {
  graphAccountCodeConfidence,
  isGraphAuthCode,
  isGraphRateLimitCode,
  parseGraphErrorCode,
} from "../instagram-graph-codes";

const g = (code: number | string, sub?: number) => `Graph BD failed: synthetic message (code ${code}${sub ? `/${sub}` : ""})`;
const playbook = (msg: string) =>
  matchPlaybook({ jobKey: "collect-campaign-posts", kind: "A", errorKind: classifyCronError(msg), lastMessage: msg });

describe("Graph 오류 코드 → 크론 분류", () => {
  it.each([4, 17, 32, 613, 80001, 80999])("code %i → rate_limit", (c) => {
    expect(classifyCronError(g(c))).toBe("rate_limit");
  });
  it.each([10, 200, 190])("code %i → auth", (c) => {
    expect(classifyCronError(g(c))).toBe("auth");
  });
  it("code 4 + 하위코드 2207051 은 rate_limit 가 아니다", () => {
    expect(classifyCronError(g(4, 2207051))).not.toBe("rate_limit");
  });
  it("하위코드 2207051 예외는 code 4 에만 — 17/2207051 은 rate_limit", () => {
    expect(classifyCronError(g(17, 2207051))).toBe("rate_limit");
  });
  it("기존 규칙이 잡던 문구는 Graph 코드 때문에 뒤집히지 않는다", () => {
    expect(classifyCronError("fetch failed (code 10)")).toBe("network");
    expect(classifyCronError("인스타 토큰 미설정 (code 4)")).toBe("config");
    expect(classifyCronError("request rejected (code 4)", 401)).toBe("auth");
  });
  it("code 4 + 다른 하위코드는 rate_limit", () => {
    expect(classifyCronError(g(4, 1234))).toBe("rate_limit");
  });
  it.each([1, 2, 110, 100])("code %i 은 errorKind 를 새로 만들지 않고 재시도 대상도 아니다", (c) => {
    expect(classifyCronError(g(c))).toBe("unknown");
  });
  it("Graph 표기가 아닌 문구의 code 10 은 auth·rate_limit 로 접히지 않는다", () => {
    for (const s of ["other api failed code 10", "process exited (exit code 10)", "status: code 10", "(code 1900)", "(code 10"]) {
      expect(["auth", "rate_limit"]).not.toContain(classifyCronError(s));
    }
    expect(classifyCronError("other api failed (code: 4)")).toBe("unknown");
  });
});

describe("계정 오류 플레이북", () => {
  it("code 110 → 후보(공식 문서 미등재라 확정하지 않는다)", () => {
    expect(graphAccountErrorConfidence(g(110))).toBe("candidate");
    const m = playbook(g(110));
    expect(m?.id).toBe("ig-account");
    expect(m?.confidence).toBe("후보");
    expect(m?.ownerAction).toContain("인스타 핸들");
  });
  it("code 100 → 후보(확정 아님)", () => {
    expect(graphAccountErrorConfidence(g(100))).toBe("candidate");
    const m = playbook(g(100));
    expect(m?.id).toBe("ig-account");
    expect(m?.confidence).toBe("후보");
  });
  it("code 1·2·4 는 계정 오류가 아니다", () => {
    for (const c of [1, 2, 4, 190]) expect(graphAccountErrorConfidence(g(c))).toBeNull();
    expect(playbook(g(1))).toBeNull();
    expect(playbook(g(2))).toBeNull();
  });
  it("토큰 만료 플레이북은 190 만", () => {
    expect(playbook(g(190))?.id).toBe("ig-token");
    expect(playbook(g(110))?.id).not.toBe("ig-token");
  });
  it("토큰 교환 실패(code 100)는 계정 플레이북이 아니다", () => {
    const msg = "토큰 교환 실패: Invalid parameter (code 100)";
    const input = {
      jobKey: "refresh-instagram-token",
      kind: "A" as const,
      errorKind: classifyCronError(msg),
      lastMessage: msg,
    };
    expect(matchPlaybook(input)).toBeNull();
    expect(playbook("Graph BD failed: x (code 110)")?.id).toBe("ig-account");
  });
  it("문구에 섞인 핸들·이름은 오너 문장에 새지 않는다", () => {
    const m = playbook("Graph BD failed: user @synthetic_handle not found (code 110)");
    expect(JSON.stringify(m)).not.toContain("synthetic_handle");
  });
});

describe("공유 모듈 계약", () => {
  it("계정 코드는 명시 목록 — 알 수 없는 코드를 계정으로 접지 않는다", () => {
    expect(graphAccountCodeConfidence(1)).toBeNull();
    expect(graphAccountCodeConfidence(999999)).toBeNull();
    expect(parseGraphErrorCode("x (code 4/2207051)")).toEqual({ code: 4, subcode: 2207051 });
    expect(parseGraphErrorCode("x code 4")).toBeNull();
    expect(isGraphAuthCode(190) && isGraphRateLimitCode(80000)).toBe(true);
  });
});

/** 소스가 모듈 지정자로 대상 모듈을 import 하는가 — AST 판정(정규식 아님). */
function importsModule(source: string, specifier: string): boolean {
  const sf = ts.createSourceFile("scan.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let found = false;
  sf.forEachChild((n) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && n.moduleSpecifier.text === specifier) found = true;
  });
  return found;
}

/** 소스에 `name(...)` 호출 노드가 있는가 — import 만으로는 사용을 보장하지 못한다. */
function callsFunction(source: string, name: string): boolean {
  const sf = ts.createSourceFile("scan.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let found = false;
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name) found = true;
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

/** 숫자 표를 손으로 다시 적은 선언(Set/배열 리터럴에 80000 번대·613 포함)이 있는가 */
function redeclaresCodeTable(source: string): boolean {
  const sf = ts.createSourceFile("scan.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let found = false;
  const visit = (n: ts.Node) => {
    if (ts.isNumericLiteral(n) && (n.text === "613" || n.text === "80000")) found = true;
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

describe("소비처가 공유 모듈을 import 한다", () => {
  const SPEC = "@/lib/instagram-graph-codes";
  const read = (f: string) => readFileSync(resolve(__dirname, "..", f), "utf8");

  it("instagram-graph-error.ts · cron-error-kind.ts", () => {
    for (const f of ["instagram-graph-error.ts", "cron-error-kind.ts"]) {
      const src = read(f);
      expect(importsModule(src, SPEC), f).toBe(true);
      expect(redeclaresCodeTable(src), `${f} 가 숫자 표를 다시 선언`).toBe(false);
    }
  });

  it("소비처가 공유 헬퍼를 실제로 호출한다(호출 노드)", () => {
    const want: Record<string, string[]> = {
      "instagram-graph-error.ts": ["isGraphAuthCode", "isGraphRateLimitCode"],
      "cron-error-kind.ts": ["parseGraphErrorCode", "isGraphAuthCode", "isGraphRateLimitCode", "graphAccountCodeConfidence"],
    };
    for (const [f, names] of Object.entries(want)) {
      for (const n of names) expect(callsFunction(read(f), n), `${f} → ${n}()`).toBe(true);
    }
  });

  it("공유 모듈은 Prisma 를 import 하지 않는다", () => {
    const src = read("instagram-graph-codes.ts");
    expect(importsModule(src, "@/lib/prisma")).toBe(false);
    expect(importsModule(src, "@prisma/client")).toBe(false);
  });

  it("반례 프로브: 스캐너가 import 없음·표 재선언을 실제로 잡는다", () => {
    expect(importsModule(`import { x } from "./other";`, SPEC)).toBe(false);
    expect(importsModule(`import { x } from "${SPEC}";`, SPEC)).toBe(true);
    expect(importsModule(`// import "${SPEC}"\nconst a = 1;`, SPEC)).toBe(false);
    expect(callsFunction(`import { isGraphAuthCode } from "${SPEC}";`, "isGraphAuthCode")).toBe(false);
    expect(callsFunction(`const f = isGraphAuthCode;`, "isGraphAuthCode")).toBe(false);
    expect(callsFunction(`if (isGraphAuthCode(c)) {}`, "isGraphAuthCode")).toBe(true);
    expect(redeclaresCodeTable(`const S = new Set([4, 17, 613]);`)).toBe(true);
    expect(redeclaresCodeTable(`const S = new Set([4, 17]);`)).toBe(false);
  });
});
