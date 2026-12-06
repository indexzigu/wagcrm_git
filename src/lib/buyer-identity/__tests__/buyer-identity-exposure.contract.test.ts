/**
 * 구매자 신원 암호문 칸(`BuyerIdentity.*Enc`)을 만지는 소스 파일을 고정한다.
 *
 * 이 칸들은 주문자·받는 사람 이름·연락처·주소의 암호문이다(설계 2026-12-06 §5). 화면·응답에는
 * 개수만 나가야 하므로, 칸 이름이 새 파일에 등장하면 노출 경로가 생긴 것일 수 있다 — 그때는
 * 이 목록을 늘리기 전에 그 파일이 값을 응답·로그로 내보내지 않는지 확인할 것.
 * 판정은 문자열 grep 이 아니라 TypeScript AST 의 식별자로 한다(주석·문자열 속 언급은 세지 않는다).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ENC_FIELDS = new Set([
  "buyerNameEnc",
  "buyerPhoneEnc",
  "recipientNameEnc",
  "recipientPhoneEnc",
  "addressEnc",
  "zipCodeEnc",
  "naverMemberEnc",
]);

/** 암호문을 만들거나(암호화) 저장하는 곳만. 복호화해 화면에 보내는 곳은 없다. */
const ALLOWED = new Set(["src/lib/buyer-identity/match-keys.ts", "src/lib/external-orders/store.ts"]);

const ROOT = path.resolve(__dirname, "../../../..");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "node_modules" || name === "generated" || name === "__tests__") continue;
      out.push(...sourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

function encFieldIdentifiers(fileName: string, text: string): string[] {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const hits: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) && ENC_FIELDS.has(node.text)) hits.push(node.text);
    if (ts.isStringLiteral(node) && ENC_FIELDS.has(node.text) && node.parent && (ts.isElementAccessExpression(node.parent) || ts.isPropertyAssignment(node.parent))) hits.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

describe("BuyerIdentity 암호문 칸 노출 경로", () => {
  it("스캐너가 식별자는 잡고 주석 속 언급은 넘긴다(양성·음성 대조)", () => {
    expect(encFieldIdentifiers("a.ts", "const x = row.buyerPhoneEnc;")).toEqual(["buyerPhoneEnc"]);
    expect(encFieldIdentifiers("a.ts", 'const y = row["addressEnc"];')).toEqual(["addressEnc"]);
    expect(encFieldIdentifiers("a.ts", "// buyerPhoneEnc is mentioned only in a comment\nconst z = 1;")).toEqual([]);
  });

  // 전 소스를 파싱하므로 병렬 실행 부하에서 기본 5초를 넘을 수 있다.
  it("허용된 파일만 암호문 칸을 만진다", { timeout: 60_000 }, () => {
    const offenders = [...sourceFiles(path.join(ROOT, "src")), ...sourceFiles(path.join(ROOT, "scripts"))]
      .map((file) => path.relative(ROOT, file))
      .filter((rel) => encFieldIdentifiers(rel, readFileSync(path.join(ROOT, rel), "utf8")).length > 0)
      .filter((rel) => !ALLOWED.has(rel));
    expect(offenders).toEqual([]);
  });

  it("허용 목록의 파일이 실제로 칸을 쓴다(목록이 낡으면 실패)", () => {
    for (const rel of ALLOWED) {
      expect(encFieldIdentifiers(rel, readFileSync(path.join(ROOT, rel), "utf8")).length, rel).toBeGreaterThan(0);
    }
  });
});
