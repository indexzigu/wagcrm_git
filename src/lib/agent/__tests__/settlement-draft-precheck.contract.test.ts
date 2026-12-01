// 기안 경로(봇 작업 실행기가 부르는 사전 점검)의 소스 계약.
//  - 상태기계 판정은 `isValidSettlementAction` 을 **직접 호출**한다(손으로 다시 만들지 않는다).
//  - 그 모듈의 import 그래프는 플래그 쓰기·승인 실행 함수에 닿지 않는다(봇은 읽기와 기안 INSERT 만 한다).
// 소스는 TypeScript 컴파일러로 읽는다 — 주석에 인용된 이름이 위반으로 잡히지 않는다.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const ENTRY = "src/lib/agent/settlement-draft-precheck.ts";
const FORBIDDEN_MODULES = [
  "src/lib/settlement-flag-write.ts",
  "src/lib/agent/write-executor.ts",
  "src/lib/agent/write-actions/confirm-settlement.ts",
];
const FORBIDDEN_NAMES = new Set(["writeSettlementFlags", "executeWriteAction"]);

type Scan = { importSpecifiers: string[]; importedNames: string[]; calledNames: string[] };

function scanSource(fileName: string, source: string): Scan {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const scan: Scan = { importSpecifiers: [], importedNames: [], calledNames: [] };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      scan.importSpecifiers.push(node.moduleSpecifier.text);
      const named = node.importClause?.namedBindings;
      if (named && ts.isNamedImports(named)) {
        for (const element of named.elements) scan.importedNames.push((element.propertyName ?? element.name).text);
      }
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      scan.importSpecifiers.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression)) scan.calledNames.push(node.expression.text);
      else if (ts.isPropertyAccessExpression(node.expression)) scan.calledNames.push(node.expression.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return scan;
}

function resolveLocal(fromFile: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith("@/")) base = path.join("src", specifier.slice(2));
  else if (specifier.startsWith(".")) base = path.join(path.dirname(fromFile), specifier);
  else return null;
  for (const candidate of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
    if (existsSync(path.join(ROOT, candidate))) return candidate;
  }
  return null;
}

/** 진입 모듈에서 닿는 로컬 모듈 전체와, 그중 금지된 것·금지된 이름. */
function analyze(entry: string, read: (file: string) => string) {
  const seen = new Set<string>();
  const forbiddenModules: string[] = [];
  const forbiddenNames: string[] = [];
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    if (FORBIDDEN_MODULES.includes(file)) forbiddenModules.push(file);
    const scan = scanSource(file, read(file));
    for (const name of scan.importedNames) if (FORBIDDEN_NAMES.has(name)) forbiddenNames.push(`${file}:${name}`);
    for (const specifier of scan.importSpecifiers) {
      const resolved = resolveLocal(file, specifier);
      if (resolved) queue.push(resolved);
    }
  }
  return { reached: seen, forbiddenModules, forbiddenNames };
}

const readReal = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

describe("settlement-draft-precheck 소스 계약", () => {
  it("상태기계 판정 isValidSettlementAction 을 호출 노드로 직접 부른다", () => {
    const scan = scanSource(ENTRY, readReal(ENTRY));
    expect(scan.calledNames).toContain("isValidSettlementAction");
    expect(scan.calledNames).toContain("resolveSettlementFlagSnapshot");
  });

  it("import 그래프가 플래그 쓰기·승인 실행 함수에 닿지 않는다", () => {
    const result = analyze(ENTRY, readReal);
    expect(result.reached.has("src/lib/settlement-flag-snapshot.ts")).toBe(true);
    expect(result.forbiddenModules).toEqual([]);
    expect(result.forbiddenNames).toEqual([]);
  });

  it("스냅샷 모듈은 쓰기 모듈을 import 하지 않고, 쓰기 모듈은 같은 함수를 재노출만 한다", () => {
    const snapshot = scanSource("src/lib/settlement-flag-snapshot.ts", readReal("src/lib/settlement-flag-snapshot.ts"));
    expect(snapshot.importSpecifiers.some((s) => s.includes("settlement-flag-write"))).toBe(false);
    const write = readReal("src/lib/settlement-flag-write.ts");
    expect(write).not.toMatch(/export function resolveSettlementFlagSnapshot/);
    // 재노출은 `export { … }` 선언 노드로 확인한다 — import 줄만으로도 이름이 등장하므로 문자열 매치는 삭제를 못 잡는다.
    const sf = ts.createSourceFile("settlement-flag-write.ts", write, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const reexported = sf.statements.flatMap((statement) =>
      ts.isExportDeclaration(statement) && !statement.moduleSpecifier && statement.exportClause && ts.isNamedExports(statement.exportClause)
        ? statement.exportClause.elements.map((element) => element.name.text)
        : [],
    );
    expect(reexported).toContain("resolveSettlementFlagSnapshot");
  });

  it("봇 작업 실행기(executor.ts)가 쓰기 모듈·쓰기 함수를 직접 import 하지 않는다", () => {
    const executor = scanSource("executor.ts", readReal("src/lib/agent-worker/executor.ts"));
    expect(executor.importSpecifiers.filter((s) => s.includes("settlement-flag-write"))).toEqual([]);
    expect(executor.importedNames.filter((n) => FORBIDDEN_NAMES.has(n))).toEqual([]);
  });

  // 양성·음성 대조군 — 스캐너가 죽으면 위 단언은 조용히 초록이 된다.
  describe("탐지기 반례 프로브", () => {
    const violating = `
      import { writeSettlementFlags } from "@/lib/settlement-flag-write";
      // isValidSettlementAction(flags, target);
      export function precheck() { return { ok: true }; }
    `;
    it("위반 스니펫에서는 호출 노드가 없고 금지 이름·모듈이 잡힌다", () => {
      const scan = scanSource("probe.ts", violating);
      expect(scan.calledNames).not.toContain("isValidSettlementAction");
      expect(scan.importedNames.filter((n) => FORBIDDEN_NAMES.has(n))).toEqual(["writeSettlementFlags"]);
      expect(scan.importSpecifiers).toEqual(["@/lib/settlement-flag-write"]);
    });

    it("그래프 순회는 한 단계 건넌 금지 모듈도 잡는다", () => {
      const fake: Record<string, string> = {
        "src/lib/agent/settlement-draft-precheck.ts": `import { x } from "@/lib/settlement-flag-snapshot"; x();`,
        "src/lib/settlement-flag-snapshot.ts": `import { y } from "@/lib/settlement-flag-write"; export const x = y;`,
        "src/lib/settlement-flag-write.ts": `export const y = 1;`,
      };
      const result = analyze("src/lib/agent/settlement-draft-precheck.ts", (file) => fake[file] ?? "");
      expect(result.forbiddenModules).toEqual(["src/lib/settlement-flag-write.ts"]);
    });

    it("호출 노드는 정상 스니펫에서 잡힌다", () => {
      const scan = scanSource("ok.ts", `import { isValidSettlementAction } from "@/lib/settlement-status"; isValidSettlementAction(a, b);`);
      expect(scan.calledNames).toContain("isValidSettlementAction");
    });
  });
});
