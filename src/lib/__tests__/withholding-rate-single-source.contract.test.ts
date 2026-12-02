import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";

/**
 * 개인 셀러 원천징수율(3.3%)은 `WITHHOLDING_RATE`(seller-tax-utils.ts) 한 곳에서만 정의한다.
 * 소스 전체를 AST 로 훑어 0.033 숫자 리터럴과 "3.3%" 문자열(주석 제외)이 정의 밖에 없음을 고정한다.
 */

const SRC_ROOT = join(__dirname, "..", "..");
const DEFINITION_MODULE = join("lib", "seller-tax-utils.ts");

type Hit = { kind: "number" | "text"; line: number };

function scanSourceForRateLiterals(fileName: string, text: string): Hit[] {
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind);
  const hits: Hit[] = [];
  const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const visit = (node: ts.Node) => {
    if (ts.isNumericLiteral(node) && Number(node.text) === 0.033) {
      hits.push({ kind: "number", line: lineOf(node) });
    } else if (
      (ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node) ||
        ts.isJsxText(node)) &&
      node.text.includes("3.3%")
    ) {
      hits.push({ kind: "text", line: lineOf(node) });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue;
      out.push(...listSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

describe("원천징수율 단일 정의 — 소스 스캔", () => {
  it("양성 프로브: 스캐너가 숫자·문자열·템플릿·JSX 텍스트를 실제로 잡는다", () => {
    const probe = [
      "export const a = 0.033;",
      "export const b = '세금 3.3%';",
      "export const c = `세금 3.3% ${a}`;",
      "export const d = `${a} 3.3%`;",
      "export const e = `${a} 3.3% ${a}`;",
      "// 주석의 0.033 · 3.3% 는 대상이 아니다",
      "export const f = <p>원천징수 3.3%</p>;",
    ].join("\n");
    const hits = scanSourceForRateLiterals("probe.tsx", probe);
    expect(hits.filter((h) => h.kind === "number").map((h) => h.line)).toEqual([1]);
    expect(hits.filter((h) => h.kind === "text").map((h) => h.line)).toEqual([2, 3, 4, 5, 7]);
  });

  it("음성 프로브: 주석과 무관한 숫자는 잡지 않는다", () => {
    const hits = scanSourceForRateLiterals("probe.ts", "// 0.033 3.3%\nexport const x = 0.03 + 0.0033 + 33;");
    expect(hits).toEqual([]);
  });

  it("정의 모듈 밖 src 어디에도 0.033 · \"3.3%\" 리터럴이 없다", { timeout: 60_000 }, () => {
    const files = listSourceFiles(SRC_ROOT);
    expect(files.length).toBeGreaterThan(100); // 스캔이 비어 초록이 되는 일 방지
    const offenders: string[] = [];
    for (const file of files) {
      const rel = relative(SRC_ROOT, file);
      if (rel === DEFINITION_MODULE) continue;
      for (const hit of scanSourceForRateLiterals(file, readFileSync(file, "utf8"))) {
        offenders.push(`${rel.split(sep).join("/")}:${hit.line} (${hit.kind})`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("원천징수율 소비처 — AST 단언", () => {
  const hasRateAccess = (file: string, fnName: string, prop: string): boolean => {
    const full = join(SRC_ROOT, "lib", file);
    const sf = ts.createSourceFile(full, readFileSync(full, "utf8"), ts.ScriptTarget.Latest, true);
    let found = false;
    let fnSeen = false;
    const visit = (node: ts.Node) => {
      if (ts.isFunctionDeclaration(node) && node.name?.text === fnName && node.body) {
        fnSeen = true;
        const inner = (n: ts.Node) => {
          if (
            ts.isPropertyAccessExpression(n) &&
            ts.isIdentifier(n.expression) &&
            n.expression.text === "WITHHOLDING_RATE" &&
            n.name.text === prop
          ) {
            found = true;
          }
          ts.forEachChild(n, inner);
        };
        inner(node.body);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    expect(fnSeen, `${fnName} 선언을 찾지 못함`).toBe(true);
    return found;
  };

  it("splitWithholdingTax 본문이 WITHHOLDING_RATE.incomeTax 를 읽는다", () => {
    expect(hasRateAccess("withholding-report.ts", "splitWithholdingTax", "incomeTax")).toBe(true);
  });

  it("calcIndividualIncomeTax 본문이 WITHHOLDING_RATE.total 을 읽는다", () => {
    expect(hasRateAccess("seller-tax-utils.ts", "calcIndividualIncomeTax", "total")).toBe(true);
  });

  it("음성 대조: 읽지 않는 함수는 거짓으로 판정된다", () => {
    expect(hasRateAccess("seller-tax-utils.ts", "calcBusinessVatBreakdown", "total")).toBe(false);
  });
});
