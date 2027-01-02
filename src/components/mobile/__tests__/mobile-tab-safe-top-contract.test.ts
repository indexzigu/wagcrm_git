import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 모바일 탭 상단 safe-area 회귀 가드.
 *
 * 사고: 스탠드얼론 웹앱은 `viewportFit:"cover"` 라 콘텐츠가 상태바/다이내믹 아일랜드
 * **밑까지** 깔린다. 탭 본문 컨테이너들이 `pt-2`(8px) 또는 여백 없음으로 제각각이라
 * 인셋(~59px)을 못 덮었고, `MobileTopBar` 카드의 캡션이 시계와 겹쳐 보였다
 * (오너 실기기 확인 2026-07-16).
 *
 * 원인은 "한 곳을 빠뜨림"이 아니라 **7곳이 각자 정하고 있었다**는 것이다. 2027-01-02 부터는
 * 머리 부품이 여백을 갖는다 — 불변식은 이것이다:
 *
 *   **`mobile-tab-safe-top` 은 `mobile-top-bar.tsx` 한 곳에만 있고, 화면은 전부 그 부품을 쓴다.**
 *
 * 렌더 테스트로는 못 잡는다(jsdom 에 safe-area 인셋이 없고 `env()` 는 항상 0). 그래서
 * 소스 계약으로 둔다 — `mobile-breakpoint-contract` 가 같은 이유로 쓰는 방식이다.
 */

const MOBILE_DIR = join(process.cwd(), "src/components/mobile");
const SAFE_TOP = "mobile-tab-safe-top";
/** 화면을 꽉 채우는 탭 본문 컨테이너의 표식 — 최상위 탭인지 중첩 컴포넌트인지 가른다. */
const FULL_HEIGHT = "min-h-[calc(100dvh+1px)]";

const sourceFiles = readdirSync(MOBILE_DIR).filter(
  (f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"),
);

const read = (file: string) => readFileSync(join(MOBILE_DIR, file), "utf8");
/** 머리를 가진 화면. 검색이 달린 머리(`SearchHeader`)도 안에서 `MobileTopBar` 를 쓴다. */
const tabContainers = sourceFiles.filter(
  (f) => read(f).includes(FULL_HEIGHT) && /<(MobileTopBar|SearchHeader|MobileTodaySummaryBar)\b/.test(read(f)),
);

describe("모바일 탭 상단 safe-area 계약", () => {
  it("머리 부품이 상단 안전 여백을 갖는다", () => {
    expect(read("mobile-top-bar.tsx")).toMatch(/<header className="mobile-tab-safe-top /);
  });

  it("여덟 화면이 모두 공용 머리를 쓴다 (가드가 공회전하지 않는지)", () => {
    expect(tabContainers.length).toBeGreaterThanOrEqual(8);
  });

  it("화면이 여백을 따로 더하지 않는다 — 두 번 더해진다", () => {
    const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const owners = sourceFiles.filter((f) => code(f).includes(SAFE_TOP));
    expect(owners).toEqual(["mobile-top-bar.tsx"]);
  });
});

describe("globals.css — mobile-tab-safe-top 정의 계약", () => {
  const CSS = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

  it("클래스가 정의돼 있다", () => {
    expect(CSS).toMatch(/\.mobile-tab-safe-top\s*\{/);
  });

  it("safe-area 인셋을 실제로 더한다 (값만 남고 env() 가 빠지는 회귀 방지)", () => {
    expect(CSS).toMatch(
      /\.mobile-tab-safe-top\s*\{[^}]*env\(safe-area-inset-top,\s*0px\)[^}]*\}/,
    );
  });

  it("죽은 .mobile-topbar 가 되살아나지 않았다", () => {
    // 소비처 0곳이던 orphan. 남겨두면 "safe-area 이미 처리됨"으로 오독된다(실제로 그랬다).
    expect(CSS).not.toMatch(/\.mobile-topbar\s*\{/);
  });
});
