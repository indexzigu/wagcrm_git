import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  GOAL_BAND_TEXT_ON_WHITE,
  goalBarWidth,
  resolveGoalBand,
} from "./goal-band";

describe("resolveGoalBand", () => {
  it("경계값 — 100%는 달성, 80%는 정상(미달 아님)", () => {
    expect(resolveGoalBand(100)).toBe("achieved");
    expect(resolveGoalBand(99.9)).toBe("normal");
    expect(resolveGoalBand(80)).toBe("normal");
    expect(resolveGoalBand(79.9)).toBe("missed");
  });

  it("초과 달성도 달성 밴드 — 100%에서 잘리는 건 바 너비뿐", () => {
    expect(resolveGoalBand(118.9)).toBe("achieved");
    expect(goalBarWidth(118.9)).toBe(100);
  });

  it("목표 미설정·비유한값은 null — 호출부가 '미설정'을 렌더한다", () => {
    expect(resolveGoalBand(null)).toBeNull();
    expect(resolveGoalBand(undefined)).toBeNull();
    expect(resolveGoalBand(NaN)).toBeNull();
    expect(resolveGoalBand(Infinity)).toBeNull();
    expect(goalBarWidth(null)).toBe(0);
  });

  it("음수 매출이어도 바 너비는 음수가 되지 않는다", () => {
    expect(resolveGoalBand(-12)).toBe("missed");
    expect(goalBarWidth(-12)).toBe(0);
  });
});

describe("밴드 색 계약", () => {
  it("흰 목표 판 — 달성만 브랜드 청록이고 나머지는 본문색이다", () => {
    expect(GOAL_BAND_TEXT_ON_WHITE.achieved).toBe("text-primary");
    expect(GOAL_BAND_TEXT_ON_WHITE.normal).toBe("text-foreground");
    // 월초에는 늘 미달이라 빨갛게 칠하면 빨강이 평상시가 된다 — 빨강은 처리할 건수에만 쓴다.
    expect(GOAL_BAND_TEXT_ON_WHITE.missed).toBe("text-foreground");
  });

  it("어두운 표면 전용 토큰을 흰 판에 옮기지 않는다", () => {
    for (const cls of Object.values(GOAL_BAND_TEXT_ON_WHITE)) {
      expect(cls).not.toMatch(/goal-miss|accent-achieve|white/);
    }
  });
});

/**
 * 위 테스트들은 클래스 **이름**만 본다 — 이름이 맞아도 토큰이 @theme 에 노출되지 않으면
 * 유틸이 생성되지 않아 **색이 조용히 사라진다**(클래스는 붙어 있고 화면만 회색).
 * elevation-ladder-contract 가 그림자에 대해 막는 것과 같은 함정이라 같은 방식으로 막는다.
 */
describe("--goal-miss 토큰 — 정의와 @theme 노출이 둘 다 있어야 색이 나온다", () => {
  const css = readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8");

  it("값이 정의돼 있다 (오너 확정 2026-10-16: 연분홍 #FDA4AF)", () => {
    expect(css, "--goal-miss 정의 누락").toMatch(/--goal-miss:\s*#FDA4AF/i);
  });

  it("@theme 에 노출돼 있다 — 빠지면 text-goal-miss 가 무효 클래스가 된다", () => {
    expect(css, "--goal-miss @theme 노출 누락 — 유틸이 생성되지 않는다").toMatch(
      /--color-goal-miss:\s*var\(--goal-miss\)/,
    );
  });

  it("밴드가 의존하는 달성 토큰도 노출돼 있다", () => {
    expect(css).toMatch(/--color-accent-achieve-soft:\s*var\(--accent-achieve-soft\)/);
    expect(css).toMatch(/--color-accent-achieve:\s*var\(--accent-achieve\)/);
  });
});
