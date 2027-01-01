import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 계약: 루트 `AGENTS.md` 는 UTF-8 로 24,000바이트를 넘지 않는다.
 *
 * 왜 필요한가 — Antigravity 는 규칙 파일 하나를 24,000바이트까지만 읽고 나머지를 잘라 낸다.
 * 이 파일의 맨 끝은 「완료의 정의」라서, 한도를 넘으면 작업 종료 전 점검 목록부터 전달되지
 * 않는다. 잘려도 파일은 멀쩡하고 다른 도구에서는 전부 보이므로 이 시험 말고는 신호가 없다.
 *
 * 🪤 글자 수로 재지 말 것 — 한글은 UTF-8 에서 글자당 3바이트라, 글자 수로는 한도 안인 파일이
 * 실제로는 잘린다. 아래 한글 입력 시험이 그 회귀를 막는다.
 *
 * ⛔ 실패했을 때 한도를 올리지 말 것 — 이 값은 우리가 정한 목표가 아니라 도구가 자르는 지점이다.
 */
const AGENTS_MD_PATH = path.resolve(__dirname, "..", "..", "AGENTS.md");
const MAX_BYTES = 24_000;

/** 한도를 넘으면 실패 문구를, 아니면 null 을 돌려준다. 실파일과 가짜 입력이 같은 판정을 탄다. */
function sizeViolation(content: Buffer): string | null {
  const size = content.length;
  if (size <= MAX_BYTES) return null;
  return (
    `AGENTS.md 가 ${size}바이트로 한도 ${MAX_BYTES}바이트를 ${size - MAX_BYTES}바이트 넘었다. ` +
    `Antigravity 는 한도 뒤를 잘라 내므로 파일 끝의 「완료의 정의」가 전달되지 않는다. ` +
    `해결: 규칙은 AGENTS.md 에 남기고 경위와 상세는 docs/agents/* 의 해당 모듈로 옮길 것` +
    `(한도를 올리지 말 것, 규칙 문서 수정은 오너 승인 필요).`
  );
}

describe("AGENTS.md 크기 계약", () => {
  it("루트 AGENTS.md 는 한도를 넘지 않는다", () => {
    // 인코딩 없이 읽어 디스크의 바이트를 그대로 센다. 파일이 없으면 여기서 던진다.
    const violation = sizeViolation(readFileSync(AGENTS_MD_PATH));
    expect(violation, violation ?? undefined).toBeNull();
  });

  it("한도와 같으면 통과하고 1바이트만 넘어도 실패한다", () => {
    expect(sizeViolation(Buffer.alloc(MAX_BYTES, "a"))).toBeNull();
    expect(sizeViolation(Buffer.alloc(MAX_BYTES + 1, "a"))).not.toBeNull();
  });

  it("글자 수는 한도 안이어도 바이트가 넘으면 현재 크기·한도·해결 방법을 알리며 실패한다", () => {
    const korean = "가".repeat(8_001);
    expect(korean.length).toBeLessThan(MAX_BYTES);

    const violation = sizeViolation(Buffer.from(korean, "utf8"));
    expect(violation).toContain("24003바이트");
    expect(violation).toContain("한도 24000바이트");
    expect(violation).toContain("docs/agents/*");
  });
});
