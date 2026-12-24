import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 계약: Next.js 판이 공개 보안 권고가 해소된 바닥(SECURITY_FLOOR) 아래로 내려가지 않는다.
 *
 * 왜 필요한가 — 이 앱은 셀프호스트로 바깥에 열려 있고, 인가 집행 지점이 proxy
 * (`src/proxy.ts` → `updateSession`) 하나다. 16.5.2 미만에는 proxy 우회·캐시 교차 노출·
 * 이미지 최적화 RCE 등 공개 권고가 남아 있다(GitHub vercel/next.js Security Advisories,
 * 2026-12-15 공지분은 16.5.2 에서 해소). 의존성 정리·되돌리기·lock 재생성 중에 판이
 * 조용히 내려가면 그 구멍이 다시 열리므로, 세 곳(package.json · lock · eslint-config-next)을
 * 함께 고정한다.
 *
 * 바닥을 올릴 때는 SECURITY_FLOOR 만 고친다. 내리는 변경은 이 테스트를 깨야 한다.
 */
const SECURITY_FLOOR = "16.5.2";

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
const lock = JSON.parse(readFileSync(path.join(REPO_ROOT, "package-lock.json"), "utf8")) as {
  packages: Record<string, { version?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }>;
};

/** "16.5.3" 같은 정확한 판만 받는다 — 범위 지정자(^ ~ >=)나 프리릴리스는 파싱 실패로 본다. */
function parseExact(version: string | undefined): [number, number, number] {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? "");
  if (!m) throw new Error(`정확한 판이 아니다: ${String(version)}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function isAtLeast(version: string | undefined, floor: string): boolean {
  const v = parseExact(version);
  const f = parseExact(floor);
  for (let i = 0; i < 3; i++) {
    if (v[i] !== f[i]) return v[i] > f[i];
  }
  return true;
}

describe("Next.js 보안 바닥 계약", () => {
  const declared = pkg.dependencies?.next;
  const installed = lock.packages["node_modules/next"]?.version;

  it("package.json 의 next 는 정확한 판으로 고정돼 있고 바닥 이상이다", () => {
    expect(() => parseExact(declared)).not.toThrow();
    expect(isAtLeast(declared, SECURITY_FLOOR), `next ${declared} < ${SECURITY_FLOOR}`).toBe(true);
  });

  it("package-lock 의 next 실설치 판이 package.json 과 같다", () => {
    expect(lock.packages[""]?.dependencies?.next).toBe(declared);
    expect(installed).toBe(declared);
  });

  it("eslint-config-next 는 next 와 같은 판이다", () => {
    expect(pkg.devDependencies?.["eslint-config-next"]).toBe(declared);
    expect(lock.packages["node_modules/eslint-config-next"]?.version).toBe(declared);
  });

  it("판정 함수 양성·음성 대조군 — 비교가 공허하게 통과하지 않는다", () => {
    expect(isAtLeast("16.5.2", SECURITY_FLOOR)).toBe(true);
    expect(isAtLeast("16.5.10", SECURITY_FLOOR)).toBe(true);
    expect(isAtLeast("17.0.0", SECURITY_FLOOR)).toBe(true);
    expect(isAtLeast("16.5.1", SECURITY_FLOOR)).toBe(false);
    expect(isAtLeast("16.4.6", SECURITY_FLOOR)).toBe(false);
    expect(isAtLeast("16.2.4", SECURITY_FLOOR)).toBe(false);
    expect(() => parseExact("^16.5.3")).toThrow();
    expect(() => parseExact("16.6.0-canary.1")).toThrow();
  });
});
