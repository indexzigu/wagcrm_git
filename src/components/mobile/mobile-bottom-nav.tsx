"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDaysIcon, HomeIcon, Table2Icon } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { useWebAppEnvironment } from "@/hooks/use-web-app-environment";
import { isPortalPublicPath } from "@/lib/portal-slug";

// v3.2(소유자 피드백 C): 영업 탭 제거 — /outreach 라우트는 존치, "업무 처리" 탭의
// 리마인드 지연 행에서 딥링크로만 진입한다.
// 2026-07-15 오너 피드백: 탭 순서 홈 → 일정 → 캠페인 (홈이 첫 자리).
const items = [
  { href: "/", label: "홈", icon: HomeIcon },
  { href: "/schedule", label: "일정", icon: CalendarDaysIcon },
  { href: "/pipeline", label: "캠페인", icon: Table2Icon },
];

// /pipeline 과 /pipeline/tasks 가 부모-자식 경로라 startsWith 매칭이면 동시 활성 —
// 정확 일치만 사용한다(세 탭 모두 하위 경로 없음). 자금 일정·결재함·셀러·영업은 탭이 없고 뒤로 가기가 홈으로 가는 화면이라 홈에 불이 켜진다.
const HOME_CHILDREN = ["/cash-flow", "/approvals", "/sellers", "/outreach"];
function isActive(pathname: string, href: string) {
  return pathname === href || (href === "/" && HOME_CHILDREN.includes(pathname)) || (href === "/pipeline" && pathname === "/settlement");
}

/**
 * 아래로 이만큼 이어서 내려야 숨는다. 종전에는 어느 방향이든 4px 만 움직여도 숨고 0.18초만 멈춰도
 * 나와서, 조금씩 읽어 내릴 때 계속 들락날락했다(오너 지적 2027-01-02).
 */
const HIDE_TRAVEL_PX = 64;
/** 위로 이만큼 올리면 멈추지 않아도 나온다. 손가락 떨림보다는 크게 둔다. */
const SHOW_TRAVEL_PX = 16;
/** 멈춘 뒤 다시 나오기까지. 읽느라 잠깐 멈춘 것에는 반응하지 않는다. */
const IDLE_REVEAL_MS = 700;
/** 스크롤 여지가 이보다 작은 화면은 숨기지 않는다(탭 본문의 +1px 포함). */
const MIN_SCROLL_ROOM_PX = HIDE_TRAVEL_PX * 2;
/** 최상/최하단에서 이 거리 안이면 바운스 구간 — 숨김을 걸지 않는다. */
const BOUNCE_EDGE_PX = 2;

/**
 * 아래로 읽어 내려가면 숨고, 위로 올리거나 멈추면 돌아온다.
 *
 * - 리스너는 document **캡처** 하나 — scroll 은 버블링하지 않지만 캡처는 잡히므로,
 *   문서 스크롤과 내부 overflow 컨테이너를 모두 한 리스너로 덮는다.
 * - 방향이 바뀌면 거리를 처음부터 다시 센다. 손가락이 떨려도 쌓이지 않는다.
 * - setState 는 hide/show 가 바뀔 때만 리렌더를 만든다.
 * - 바운스(고무줄) 구간에서는 항상 표시한다 — 맨 위와 맨 아래에서 scroll 이벤트가 진동한다.
 * - reduced-motion 은 **숨김 자체를 끈다**(항상 표시) — 모션만 죽이면 깜빡임이 된다.
 */
function useHideOnScrollDown(enabled: boolean): boolean {
  const [hidden, setHidden] = useState(false);
  const timerRef = useRef<number | null>(null);
  const trackRef = useRef(new WeakMap<Element, { y: number; travel: number }>());

  useEffect(() => {
    if (!enabled) {
      setHidden(false);
      return;
    }
    const onScroll = (event: Event) => {
      const target = event.target;
      const el =
        target === document
          ? document.scrollingElement
          : target instanceof Element
            ? target
            : null;
      if (!el) return;

      const y = el.scrollTop;
      const max = el.scrollHeight - el.clientHeight;
      if (max < MIN_SCROLL_ROOM_PX) {
        // 목록이 짧아졌다가 다시 길어지면 그때 처음부터 센다.
        trackRef.current.delete(el);
        return;
      }

      const track = trackRef.current.get(el) ?? { y, travel: 0 };
      const delta = y - track.y;
      const travel = Math.sign(delta) === Math.sign(track.travel) ? track.travel + delta : delta;
      trackRef.current.set(el, { y, travel: delta === 0 ? track.travel : travel });

      if (timerRef.current != null) window.clearTimeout(timerRef.current);
      timerRef.current = null;
      if (y <= BOUNCE_EDGE_PX || y >= max - BOUNCE_EDGE_PX || travel <= -SHOW_TRAVEL_PX) {
        setHidden(false);
        return;
      }
      if (travel >= HIDE_TRAVEL_PX) setHidden(true);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        trackRef.current.set(el, { y: el.scrollTop, travel: 0 });
        setHidden(false);
      }, IDLE_REVEAL_MS);
    };

    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener("scroll", onScroll, { capture: true });
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
    };
  }, [enabled]);

  return hidden;
}

export function MobileBottomNav() {
  const pathname = usePathname();
  const environment = useWebAppEnvironment();
  const [mounted, setMounted] = useState(false);
  const reducedMotion = useReducedMotion();
  const hidden = useHideOnScrollDown(mounted && !reducedMotion);

  useEffect(() => {
    setMounted(true);
  }, []);

  // 셀러 포털(/<slug>·/<slug>/card/<id>)도 숨긴다 — 셀러가 포털을 홈 화면에 추가해 열면 위 스탠드얼론
  // 게이트를 통과해 오너용 탭이 셀러 화면에 떴다. 판정은 사이드바(persistent-sidebar-layout)·proxy 와 같은
  // isPortalPublicPath 하나로 맞춘다(예약어는 포털로 보지 않으므로 CRM 화면은 영향 없음).
  const isNoSidebarPage =
    ["/login", "/auth", "/privacy", "/coupang-partners", "/p/"].some((p) => pathname.startsWith(p)) ||
    isPortalPublicPath(pathname);

  const shown = mounted && environment.isReady && environment.isMobile && environment.isStandalone && !isNoSidebarPage;

  // 탭 바 위에 떠 있는 것(캠페인의 하루 매출 띠)이 함께 내려오도록 숨김을 알린다.
  useEffect(() => {
    document.documentElement.toggleAttribute("data-phone-nav-hidden", shown && hidden);
    return () => document.documentElement.removeAttribute("data-phone-nav-hidden");
  }, [shown, hidden]);

  // 휴대폰 화면의 바닥이 희므로 상태바도 희게 둔다. 정적 값(#080B11)은 PC 와 설치 안내 화면의 것이다.
  useEffect(() => {
    if (shown) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", "#ffffff");
  }, [shown, pathname]);

  if (!shown) return null;

  return (
    <>
      {/* 상태바 자리. 머리가 없는 화면을 스크롤해도 글자가 시계와 겹치지 않게 덮는다. */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-30 h-[env(safe-area-inset-top,0px)] bg-white" />
      {/* 탭 바 뒤로 지나가는 카드가 바와 겹쳐 지저분해지지 않게 바닥 쪽을 흐린다. 바와 함께 사라진다. */}
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none fixed inset-x-0 bottom-0 z-20 h-[calc(env(safe-area-inset-bottom,0px)+5.5rem)] bg-gradient-to-t from-white to-transparent transition-opacity duration-[320ms]",
          hidden ? "opacity-0" : "opacity-100",
        )}
      />
      {/* 플로팅 카드(오너 확정 2026-07-16). 가운데에 떠 있는 좁은 카드다(시안 「떠 있는 카드」, 2027-01-02).

          여전히 position:fixed 다 — #192 의 "로딩↔본문 높이 급변 시 iOS 가 fixed 를 스테일
          오프셋으로 그리는" 회귀 조건을 그대로 상속하므로, 로딩 화면의
          min-h-[calc(100dvh+1px)] 계약(pipeline/loading.tsx 주석)은 이 컴포넌트의 하드
          의존성이다. transform 도 nav "자신"에만 건다 — 감싸는 요소에 걸면 그 조상이
          containing block 이 되어 fixed 좌표계가 깨진다(ss-ux 판정).

          숨김/등장은 CSS transition(인터럽터블 — 스크롤 재개 시 현재 위치에서 즉시 역방향)
          + transform/opacity 만(GPU). 숨김과 등장 모두 320ms — 눈에 띄게
          튀지 않는 것이 목적이다(오너 2027-01-02). 곡선은 iOS 시트 계열 커스텀 베지어. */}
      <nav
      className={cn(
        "fixed inset-x-0 z-40 mx-auto w-72 rounded-2xl bg-white shadow-phone-float",
        "bottom-[calc(env(safe-area-inset-bottom,0px)+0.75rem)]",
        "transition-[translate,opacity] duration-[320ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none",
        hidden
          ? "translate-y-[calc(100%+env(safe-area-inset-bottom,0px)+0.75rem)] opacity-0"
          : "translate-y-0 opacity-100",
      )}
    >
      <div className="grid grid-cols-3 gap-1 p-1.5">
        {items.map((item) => {
          const active = isActive(pathname, item.href);
          const Icon = item.icon;

          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                // 터치 전용 표면이라 hover 상태를 두지 않는다(iOS sticky-hover 방지).
                // 프레스는 딤이다(오너 결정 2026-07-22, 축소는 그리드 타일 전용) — 배경
                // 틴트를 못 쓰는 이유는 이 표면에서 배경이 이미 "선택됨"(활성 탭의
                // 회색 면)을 뜻해 한 캐리어가 두 의미를 지고 경쟁하기 때문이다.
                //
                // 딤을 brightness 가 아니라 opacity 로 구현한다: filter 는 렌더 결과에
                // 곱연산이라 **비활성 탭처럼 배경이 투명한 요소에서는 어두워질 픽셀이
                // 아이콘 획과 11px 글자뿐**이라 사실상 무피드백이 된다(ss-ux 판정).
                // opacity 는 면 유무와 무관하게 내용 전체를 낮춰 두 상태 모두에서 읽힌다.
                "flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-[11px] font-medium transition-[color,background-color,opacity] duration-150 active:opacity-60",
                active ? "bg-slate-100 text-foreground" : "text-slate-500",
              )}
            >
              {/* lucide 는 선 그림 한 벌이라 고른 탭을 굵기(2.4)로 나타낸다. */}
              <Icon className="size-[22px]" strokeWidth={active ? 2.4 : 2} />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </div>
      </nav>
    </>
  );
}
