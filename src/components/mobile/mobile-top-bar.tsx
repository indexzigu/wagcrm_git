import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronLeftIcon } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * 모든 휴대폰 화면의 머리. 흰 바닥 위에 제목과 아이콘 버튼만 놓고, 스크롤해도 위에 남는다
 * (오너가 고른 시안 「떠 있는 카드」, 2027-01-02). 숫자·탭·검색칸은 머리가 아니라 그 아래 본문에 둔다.
 *
 * 상단 안전 여백(`mobile-tab-safe-top`)은 이 부품이 갖는다 — 화면 컨테이너에 또 넣으면 두 번 벌어진다.
 *
 * ⛔ 앱 이름 캡션을 되살리지 말 것(오너 지시 2026-08-26).
 * ⛔ 진한 바탕을 깔지 말 것 — 2027-01-02 에 전 화면으로 넓혔다가 오너가 되돌렸다.
 */
export function MobileTopBar({ title, left, right }: { title: string; /** 탭이 아닌 하위 화면의 뒤로 가기 */ left?: ReactNode; right?: ReactNode }) {
  return (
    <header className="mobile-tab-safe-top pointer-events-none sticky top-0 z-20 bg-white after:absolute after:inset-x-0 after:top-full after:h-2 after:bg-gradient-to-b after:from-white after:to-transparent">
      <div className="pointer-events-auto flex h-12 items-center px-5">
        {left && <div className="-ml-3 flex shrink-0">{left}</div>}
        <h1 className={cn("min-w-0 flex-1 truncate font-bold tracking-tight text-foreground", left ? "text-lg" : "text-[22px]")}>{title}</h1>
        {right && <div className="-mr-3 flex shrink-0 items-center">{right}</div>}
      </div>
    </header>
  );
}

/** 머리의 아이콘 버튼 */
export const HEADER_BUTTON =
  "grid size-11 shrink-0 place-items-center rounded-xl text-foreground transition-opacity duration-150 active:opacity-60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring";

/** 홈 아래 화면의 뒤로 가기 */
export const HomeLink = () => (
  <Link href="/" aria-label="홈으로" className={HEADER_BUTTON}>
    <ChevronLeftIcon aria-hidden className="size-6" />
  </Link>
);

/** 화면을 가르는 선택 칩 줄과 칩. 고른 것은 거의 검정이다. 칩은 36px 로 보이고 눌리는 자리는 44px 이다. */
export const CHIP_ROW =
  "flex gap-2 overflow-x-auto px-5 pb-4 pt-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";
export const chipClass = (active: boolean) =>
  cn(
    "relative flex h-9 shrink-0 items-center justify-center gap-1 rounded-xl px-3 text-sm font-semibold shadow-phone-chip transition-opacity duration-150 after:absolute after:-inset-x-1 after:-inset-y-1 active:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
    active ? "bg-foreground text-white" : "bg-white text-slate-600",
  );

/** 화면 위쪽의 검색칸. 16px 보다 작으면 iOS 가 누를 때 화면을 확대한다. */
export const SEARCH_INPUT =
  "h-11 w-full rounded-full bg-white px-4 text-base text-foreground shadow-phone-card outline-none placeholder:text-slate-500 focus-visible:ring-2 focus-visible:ring-focus-ring";

/** 바닥 위에 바로 놓는 묶음 제목. 그 아래에 카드가 온다. */
export const SECTION_TITLE = "text-base font-bold tracking-tight text-foreground";

/** 카드 맨 위의 핵심 숫자. 한 화면에 하나만 쓴다. */
export const HERO_LABEL = "block text-[13px] text-slate-600";
export const HERO_NUMBER = "block text-[28px] leading-9 text-foreground";
