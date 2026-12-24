/**
 * 엑셀 읽기 라이브러리(SheetJS `xlsx`)를 **레포에 넣은 파일**로만 쓰는지 고정한다.
 *
 * npm 의 `xlsx` 는 0.18.5 에서 멈췄고 알려진 취약점 두 건(CVE-2023-30533 · CVE-2024-22363)이 남아 있다. 수정판은
 * 제작사 배포처(`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`)에만 있는데 배포처가 해시를 함께 주지 않는다.
 * 그래서 받아서 내용·라이선스(Apache-2.0)를 확인한 파일을 `vendor/` 에 두고 그 지문을 여기 적는다.
 *
 * 빨개지면: `npm install xlsx` 같은 명령이 npm 판으로 되돌렸거나 파일이 바뀐 것이다. 판을 올리는 중이라면 새 파일의
 * 내용·설치 스크립트·LICENSE 를 확인한 뒤 아래 상수를 함께 바꾼다 — 상수만 맞춰 초록으로 만들지 말 것.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = process.cwd();
const VERSION = "0.20.3";
const TARBALL = `vendor/xlsx-${VERSION}.tgz`;
const TARBALL_SHA256 = "8dc73fc3b00203e72d176e85b50938627c7b086e607c682e8d3c22c02bb99fe8";

type LockPackage = { version?: string; resolved?: string; integrity?: string; dependencies?: Record<string, string> };

const readJson = <T>(path: string): T => JSON.parse(readFileSync(join(REPO_ROOT, path), "utf8")) as T;
const lock = () => readJson<{ packages: Record<string, LockPackage> }>("package-lock.json").packages;

describe("xlsx 는 레포에 넣은 수정판만 쓴다", () => {
  it("보관한 파일의 SHA-256 이 확인한 값과 같다", () => {
    const digest = createHash("sha256").update(readFileSync(join(REPO_ROOT, TARBALL))).digest("hex");
    expect(digest).toBe(TARBALL_SHA256);
  });

  it("package.json 이 그 파일을 가리킨다", () => {
    const manifest = readJson<{ dependencies: Record<string, string> }>("package.json");
    expect(manifest.dependencies.xlsx).toBe(`file:${TARBALL}`);
  });

  it("잠금 파일이 같은 파일·같은 판으로 해석하고 무결성값도 그 파일의 것이다", () => {
    const packages = lock();
    expect(packages[""].dependencies?.xlsx).toBe(`file:${TARBALL}`);
    const sha512 = createHash("sha512").update(readFileSync(join(REPO_ROOT, TARBALL))).digest("base64");
    expect(packages["node_modules/xlsx"]).toMatchObject({
      version: VERSION,
      resolved: `file:${TARBALL}`,
      integrity: `sha512-${sha512}`,
    });
  });

  it("다른 의존성이 옛 xlsx 를 따로 끌어오지 않는다", () => {
    const copies = Object.keys(lock()).filter((path) => /(^|\/)node_modules\/xlsx$/.test(path));
    expect(copies).toEqual(["node_modules/xlsx"]);
  });
});
