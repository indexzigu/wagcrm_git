import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buttonVariants } from "@/components/ui/button";

// 버튼 좌우 여백은 높이를 따른다(오너 지적 2027-01-01: 같은 높이인데 좌우가 9~15px 로 제각각).
// 글자 기준 상하 여백의 1.3~1.5배. 아이콘이 있는 쪽만 줄이는 예외도 두지 않는다.
const PX_BY_HEIGHT: Record<string, string> = { "10": "px-5", "9": "px-4", "8": "px-3.5", "7": "px-3", "6": "px-2" };
const SIZE_HEIGHT: Record<string, string> = { default: "8", xs: "6", sm: "7", lg: "9" };
const root = path.join(process.cwd(), "src");
// 모바일·공개 화면은 자기 높이 사다리를 따로 쓴다.
const SKIP = /__tests__|\/mobile\/|components\/ui\/|landing-login|\/app\/(\[|p\/|share)/;

/** `<Button …>` 여는 태그만 잘라 낸다(중괄호 안의 `>` 는 건너뛴다). */
function buttonTags(src: string): string[] {
  return [...src.matchAll(/<Button\b/g)].map((m) => {
    let depth = 0;
    let i = m.index + m[0].length;
    for (; i < src.length; i++) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}") depth--;
      else if (src[i] === ">" && depth === 0 && src[i - 1] !== "=") break;
    }
    return src.slice(m.index, i);
  });
}

describe("버튼 좌우 여백은 높이를 따른다", () => {
  it("공용 크기", () => {
    for (const [size, height] of Object.entries(SIZE_HEIGHT)) {
      const classes = buttonVariants({ size: size as "sm" }).split(" ");
      expect(classes, size).toContain(`h-${height}`);
      expect(classes, size).toContain(PX_BY_HEIGHT[height]);
      expect(classes.filter((c) => /has-data-\[icon/.test(c)), size).toEqual([]);
    }
  });

  it("높이를 바꾼 <Button> 은 좌우 여백도 표대로 바꾼다", () => {
    const wrong: string[] = [];
    for (const rel of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (!rel.endsWith(".tsx") || SKIP.test(`/${rel}`)) continue;
      for (const tag of buttonTags(readFileSync(path.join(root, rel), "utf8"))) {
        const size = /size="([^"]+)"/.exec(tag)?.[1] ?? "default";
        if (!(size in SIZE_HEIGHT) || /size=\{|variant="link"|(?<![\w:-])(?:p|px)-0\b|(?<![\w:-])(?:w|size)-\d/.test(tag)) continue;
        const heights = new Set([...tag.matchAll(/(?<![\w:\-[])h-([\d.]+)(?![\w[])/g)].map((m) => m[1]));
        if (heights.size > 1) continue;
        const height = [...heights][0] ?? SIZE_HEIGHT[size];
        const want = PX_BY_HEIGHT[height];
        if (!want) continue;
        const px = [...tag.matchAll(/(?<![\w:\-[])px-[\d.]+/g)].map((m) => m[0]);
        const actual = px.length ? px : [PX_BY_HEIGHT[SIZE_HEIGHT[size]]];
        if (actual.some((c) => c !== want)) wrong.push(`${rel}: h-${height} ${actual.join(" ")} → ${want}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});
