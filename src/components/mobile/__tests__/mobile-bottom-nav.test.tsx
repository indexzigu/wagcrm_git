// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MobileBottomNav } from "../mobile-bottom-nav";

// 경로별 숨김 판정을 시험하려고 pathname 을 테스트마다 바꿀 수 있게 둔다(기본 "/").
const nav = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: React.ComponentProps<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

// 모바일 PWA 환경에서만 렌더되는 컴포넌트 — 환경 감지 훅을 고정한다.
vi.mock("@/hooks/use-web-app-environment", () => ({
  useWebAppEnvironment: () => ({
    isReady: true,
    isMobile: true,
    isStandalone: true,
    isIos: false,
  }),
}));

describe("MobileBottomNav — 탭 순서 (오너 피드백 2026-07-15)", () => {
  it("탭 순서는 홈 → 일정 → 캠페인이다", () => {
    render(<MobileBottomNav />);
    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["홈", "일정", "캠페인"]);
  });

  it("탭 경로는 / → /schedule → /pipeline 순서로 매핑된다", () => {
    render(<MobileBottomNav />);
    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/",
      "/schedule",
      "/pipeline",
    ]);
  });

  it("현재 경로 탭만 aria-current=page로 활성화된다 (정확 일치 매칭)", () => {
    render(<MobileBottomNav />);
    const links = screen.getAllByRole("link");
    expect(links[0]).toHaveAttribute("aria-current", "page");
    expect(links[1]).not.toHaveAttribute("aria-current");
    expect(links[2]).not.toHaveAttribute("aria-current");
  });
});

describe("MobileBottomNav — 셀러 포털에서는 CRM 탭 바를 그리지 않는다", () => {
  afterEach(() => {
    nav.pathname = "/";
  });

  // 셀러가 포털을 홈 화면에 추가해 열면 이 컴포넌트의 스탠드얼론 게이트를 통과한다 —
  // 셀러는 CRM 사용자가 아니므로 오너용 탭(홈·일정·캠페인)이 보이면 안 된다.
  it.each(["/some-seller", "/some-seller/", "/some-seller/card/abc123", "/p/token-abcdefghijklmnopqrst"])(
    "%s 에서는 렌더하지 않는다",
    (pathname) => {
      nav.pathname = pathname;
      const { container } = render(<MobileBottomNav />);
      expect(container).toBeEmptyDOMElement();
      expect(screen.queryAllByRole("link")).toHaveLength(0);
    },
  );

  // 포털 판정(isPortalPublicPath)은 한 세그먼트 경로를 슬러그로 보지만 예약어는 제외한다 —
  // 실제 CRM 화면이 포털로 오판돼 탭 바가 사라지지 않는지 고정한다.
  it.each(["/", "/schedule", "/pipeline", "/settlement", "/sellers", "/deals", "/reports", "/settings"])(
    "CRM 경로 %s 에서는 렌더한다",
    (pathname) => {
      nav.pathname = pathname;
      render(<MobileBottomNav />);
      expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["홈", "일정", "캠페인"]);
    },
  );
});

describe("MobileBottomNav — 스크롤에 천천히 반응한다 (오너 지시 2027-01-02)", () => {
  const navClass = () => screen.getByRole("navigation").className;
  const hidden = () => navClass().includes("opacity-0");
  let y = 300;

  const scrollTo = (next: number) => {
    y = next;
    fireEvent.scroll(document);
  };

  function setup() {
    vi.useFakeTimers();
    y = 300;
    const el = document.documentElement;
    Object.defineProperty(document, "scrollingElement", { configurable: true, value: el });
    Object.defineProperty(el, "scrollTop", { configurable: true, get: () => y, set: (v: number) => { y = v; } });
    Object.defineProperty(el, "scrollHeight", { configurable: true, value: 3000 });
    Object.defineProperty(el, "clientHeight", { configurable: true, value: 800 });
    render(<MobileBottomNav />);
    scrollTo(300);
  }

  afterEach(() => vi.useRealTimers());

  it("조금 내리거나 손가락이 떨리는 정도로는 숨지 않는다", () => {
    setup();
    for (const next of [320, 340, 335, 355, 350, 370]) scrollTo(next);
    expect(hidden()).toBe(false);
  });

  it("이어서 내려가면 숨고, 조금만 멈추면 그대로다가 충분히 멈추면 돌아온다", () => {
    setup();
    for (const next of [330, 360, 390]) scrollTo(next);
    expect(hidden()).toBe(true);
    act(() => void vi.advanceTimersByTime(400));
    expect(hidden()).toBe(true);
    act(() => void vi.advanceTimersByTime(400));
    expect(hidden()).toBe(false);
  });

  it("위로 올리면 멈추기 전에 돌아온다", () => {
    setup();
    for (const next of [340, 400]) scrollTo(next);
    expect(hidden()).toBe(true);
    for (const next of [392, 380]) scrollTo(next);
    expect(hidden()).toBe(false);
  });

  it("맨 아래에 닿으면 보인다", () => {
    setup();
    for (const next of [340, 400]) scrollTo(next);
    scrollTo(2200);
    expect(hidden()).toBe(false);
  });
});
