import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buttonVariants } from "@/components/ui/button";
import { SELECTED_FLAT, SELECTED_TOGGLE } from "@/lib/selection-tone";
import { cn } from "@/lib/utils";
import { contrast, readRootTokens } from "./contrast";

// 누르는 맛 계약 (오너 선택 2026-12-30 판 높이 1, 2027-01-01 버튼은 「그림자 한 겹」).
const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
const start = css.indexOf("@media (hover: hover) and (pointer: fine) {\n  :root {");
const desktop = css.slice(start, css.indexOf("\n}", start));
const SHADOWS = ["key", "key-primary", "key-pressed", "well"];

describe("누르는 맛 토큰", () => {
  it("터치 기기 기본값은 평평하고 데스크톱 값은 마우스 미디어 블록에만 있다", () => {
    expect(start).toBeGreaterThan(0);
    for (const name of SHADOWS) {
      expect(css, name).toContain(`--shadow-${name}: 0 0 #0000;`);
      expect(css, `${name} @theme 노출`).toContain(`--shadow-${name}: var(--shadow-${name});`);
      expect(desktop, name).toMatch(new RegExp(`--shadow-${name}: (?!0 0 #)`));
    }
  });

  it("그림자 한 겹은 8% 를 넘지 않는다", () => {
    const alphas = [...desktop.matchAll(/rgba\(15, 35, 42, ([\d.]+)\)/g)].map((m) => Number(m[1]));
    expect(alphas.length).toBeGreaterThan(4);
    expect(Math.max(...alphas)).toBeLessThanOrEqual(0.08);
  });

  it("버튼은 그림자 한 겹뿐이다 — 면 그라디언트·하이라이트를 되살리지 않는다", () => {
    for (const name of ["key", "key-primary"]) {
      const value = desktop.match(new RegExp(`--shadow-${name}: ([^;]+);`))![1];
      expect(value.match(/rgba\(/g), name).toHaveLength(1);
      expect(value, name).not.toContain("inset");
    }
    expect(css).not.toContain("--face-key");
  });

  it("오목한 자리와 바탕 위 글자(slate-600)·선택 글자가 4.5:1 이상", () => {
    const hex = (name: string) => desktop.match(new RegExp(`${name}: (#[0-9A-F]{6})`))![1];
    expect(contrast("#475569", hex("--well"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#475569", hex("--ground"))).toBeGreaterThanOrEqual(4.5);
    const tokens = readRootTokens(css);
    expect(contrast(tokens["--primary"], tokens["--primary-tint"])).toBeGreaterThanOrEqual(4.5);
  });

  it("터치 기기에서도 판 테두리와 탭 트레이가 남는다(그림자가 없으므로)", () => {
    const touch = css.slice(css.indexOf(":root {"), start);
    expect(touch).toContain("--panel-edge: var(--border);");
    expect(touch).toContain("--column: var(--card);");
    expect(desktop).toContain("--panel-edge: transparent;");
    // 기본 탭: 흰 활성 칸이 트레이와 같은 색이면 무엇이 선택됐는지 안 보인다.
    const tokens = readRootTokens(css);
    expect(tokens["--tray"].toUpperCase()).not.toBe(tokens["--card"].toUpperCase());
  });
});

describe("누를 것만 볼록하다", () => {
  it("선택된 토글을 볼록 버튼 위에 얹으면 그림자·면이 사라진다", () => {
    const classes = cn(buttonVariants({ variant: "outline" }), SELECTED_TOGGLE, SELECTED_FLAT).split(" ");
    expect(classes).toContain("shadow-none");
    expect(classes).toContain("bg-none");
    expect(classes).not.toContain("shadow-key");
  });

  it("고스트·링크 버튼은 볼록하지 않다", () => {
    for (const variant of ["ghost", "link"] as const) {
      expect(buttonVariants({ variant })).not.toMatch(/(^| )shadow-key/);
    }
  });
});
