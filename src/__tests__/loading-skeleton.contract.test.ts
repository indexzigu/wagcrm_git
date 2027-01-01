import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

/**
 * 목록·화면을 불러오는 동안은 뼈대(`ListSkeleton`·`Skeleton`)로만 그린다.
 * 도는 동그라미와 「로딩 중」 글자로 되돌아가면 화면마다 기다리는 모양이 다시 갈린다.
 * 버튼 안의 작은 회전 표시(누른 일이 진행 중)는 대상이 아니다.
 */
function trackedTsx(pattern: string): string[] {
  try {
    return execFileSync("git", ["grep", "--untracked", "-lE", pattern, "--", "src/*.tsx"], { encoding: "utf8" })
      .split("\n")
      .filter((file) => file && !file.includes("__tests__") && !file.includes(".test."));
  } catch {
    return [];
  }
}

describe("불러오는 중 표시", () => {
  it("화면 문구에 「로딩 중...」을 쓰지 않는다", () => {
    expect(trackedTsx("로딩 중\\.\\.\\.")).toEqual([]);
  });

  it("라우트 loading.tsx 는 회전 표시 대신 뼈대를 쓴다", () => {
    expect(trackedTsx("animate-spin").filter((file) => file.endsWith("/loading.tsx"))).toEqual([]);
    expect(trackedTsx("Skeleton").some((file) => file.endsWith("/loading.tsx"))).toBe(true);
  });
});
