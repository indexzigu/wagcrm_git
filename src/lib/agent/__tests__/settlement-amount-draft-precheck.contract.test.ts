// 정산 금액 수정 기안 시점 사전 점검(봇 작업 실행기가 부른다)의 소스 계약.
//  - 사전 점검과 승인 실행기가 **같은** 판정 함수 두 개를 호출 노드로 부른다(손으로 다시 만들지 않는다).
//  - 사전 점검에는 거절 문구 리터럴이 없다(문구도 판정 함수가 소유한다).
//  - 사전 점검의 import 그래프는 승인 실행기·파생 계산·쓰기 함수에 닿지 않는다(봇은 읽기와 기안 INSERT 만 한다).
//  - 봇 작업 실행기가 사전 점검을 실제로 호출한다(연결이 빠지면 「승인해도 실패할 기안」이 다시 쌓인다).
// 소스는 TypeScript 컴파일러로 읽는다 — 주석에 인용된 이름이 위반·충족으로 잡히지 않는다.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const ENTRY = "src/lib/agent/settlement-amount-draft-precheck.ts";
const APPROVAL_HANDLER = "src/lib/agent/write-actions/update-settlement-amount.ts";
const EXECUTOR = "src/lib/agent-worker/executor.ts";
const SHARED_GUARDS = ["lineItemGrossSalesRejection", "expectedMismatchRejection"] as const;
const FORBIDDEN_MODULES = [
  APPROVAL_HANDLER,
  "src/lib/agent/write-executor.ts",
  "src/services/campaignFinancialDerivation.ts",
  "src/services/campaignGroupService.ts",
];
const FORBIDDEN_NAMES = new Set(["executeWriteAction", "deriveCampaignFinancialsForUpdate", "lockCampaignGroup"]);
const REJECTION_PREFIX = "정산 금액 수정 불가";

type Scan = { importSpecifiers: string[]; importedNames: string[]; calledNames: string[]; stringLiterals: string[] };

function scanSource(fileName: string, source: string): Scan {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const scan: Scan = { importSpecifiers: [], importedNames: [], calledNames: [], stringLiterals: [] };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      scan.importSpecifiers.push(node.moduleSpecifier.text);
      const named = node.importClause?.namedBindings;
      if (named && ts.isNamedImports(named)) {
        for (const element of named.elements) scan.importedNames.push((element.propertyName ?? element.name).text);
      }
      return;
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      scan.importSpecifiers.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression)) scan.calledNames.push(node.expression.text);
      else if (ts.isPropertyAccessExpression(node.expression)) scan.calledNames.push(node.expression.name.text);
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      scan.stringLiterals.push(node.text);
    } else if (ts.isTemplateExpression(node)) {
      scan.stringLiterals.push(node.head.text, ...node.templateSpans.map((span) => span.literal.text));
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
function analyze(entry: string, read: (file: string) => string, resolve = resolveLocal) {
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
      const resolved = resolve(file, specifier);
      if (resolved) queue.push(resolved);
    }
  }
  return { reached: seen, forbiddenModules, forbiddenNames };
}

const readReal = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

describe("settlement-amount-draft-precheck 소스 계약", () => {
  it("사전 점검과 승인 실행기가 같은 판정 함수 두 개를 호출 노드로 부른다", () => {
    const precheck = scanSource(ENTRY, readReal(ENTRY));
    const handler = scanSource(APPROVAL_HANDLER, readReal(APPROVAL_HANDLER));
    for (const guard of SHARED_GUARDS) {
      expect(precheck.calledNames, `precheck ${guard}`).toContain(guard);
      expect(handler.calledNames, `approval handler ${guard}`).toContain(guard);
    }
    // 두 곳 모두 같은 모듈에서 가져온다.
    expect(precheck.importSpecifiers).toContain("./settlement-amount-guards");
    expect(handler.importSpecifiers).toContain("../settlement-amount-guards");
  });

  it("사전 점검에는 거절 문구 리터럴이 없다 — 문구는 판정 함수가 소유한다", () => {
    const precheck = scanSource(ENTRY, readReal(ENTRY));
    expect(precheck.stringLiterals.filter((text) => text.includes(REJECTION_PREFIX))).toEqual([]);
  });

  it("import 그래프가 승인 실행기·파생 계산·쓰기 함수에 닿지 않는다", () => {
    const result = analyze(ENTRY, readReal);
    expect(result.reached.has("src/lib/agent/settlement-amount-guards.ts")).toBe(true);
    expect(result.forbiddenModules).toEqual([]);
    expect(result.forbiddenNames).toEqual([]);
  });

  it("봇 작업 실행기가 사전 점검을 호출 노드로 부른다", () => {
    const executor = scanSource(EXECUTOR, readReal(EXECUTOR));
    expect(executor.importSpecifiers).toContain("@/lib/agent/settlement-amount-draft-precheck");
    expect(executor.calledNames).toContain("precheckSettlementAmountDraft");
  });

  // 양성·음성 대조군 — 스캐너가 죽으면 위 단언은 조용히 초록이 된다.
  describe("탐지기 반례 프로브", () => {
    it("주석·문자열에만 있는 판정 함수 이름은 호출로 잡히지 않는다", () => {
      const scan = scanSource(
        "probe.ts",
        `// lineItemGrossSalesRejection(field, n);\nconst note = "expectedMismatchRejection(f, c, e)";\nexport const x = note;`,
      );
      expect(scan.calledNames).not.toContain("lineItemGrossSalesRejection");
      expect(scan.calledNames).not.toContain("expectedMismatchRejection");
    });

    it("호출 노드는 정상 스니펫에서 잡힌다", () => {
      const scan = scanSource("ok.ts", `import { expectedMismatchRejection } from "./g"; expectedMismatchRejection(a, b, c);`);
      expect(scan.calledNames).toContain("expectedMismatchRejection");
    });

    it("손으로 다시 적은 거절 문구(템플릿 포함)는 리터럴로 잡힌다", () => {
      const scan = scanSource("dup.ts", "const d = `정산 금액 수정 불가: ${label}의 현재 값이 다릅니다`;");
      expect(scan.stringLiterals.some((text) => text.includes(REJECTION_PREFIX))).toBe(true);
    });

    it("그래프 순회는 한 단계 건넌 금지 모듈·금지 이름도 잡는다", () => {
      const fake: Record<string, string> = {
        [ENTRY]: `import { x } from "./settlement-amount-guards"; x();`,
        "src/lib/agent/settlement-amount-guards.ts": `import { lockCampaignGroup } from "@/services/campaignGroupService"; export const x = lockCampaignGroup;`,
        "src/services/campaignGroupService.ts": `export const lockCampaignGroup = 1;`,
      };
      const resolveFake = (from: string, specifier: string) => {
        const resolved = resolveLocal(from, specifier);
        return resolved && resolved in fake ? resolved : null;
      };
      const result = analyze(ENTRY, (file) => fake[file] ?? "", resolveFake);
      expect(result.forbiddenModules).toEqual(["src/services/campaignGroupService.ts"]);
      expect(result.forbiddenNames).toEqual(["src/lib/agent/settlement-amount-guards.ts:lockCampaignGroup"]);
    });
  });
});
