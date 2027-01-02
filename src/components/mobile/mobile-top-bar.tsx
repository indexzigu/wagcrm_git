import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronLeftIcon } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * 모든 휴대폰 화면의 머리. 화면 폭을 꽉 채운 진한 청록 면 위에 제목, 버튼, 탭, 핵심 숫자가 놓인다
 * (오너가 캠페인·정산 시안에서 고른 모양을 2027-01-02 에 전 화면으로 맞췄다).
 *
 * 면이 진한 데에는 기능상 이유도 있다. 홈 화면 앱은 상태바가 `black-translucent` 라 시계와 배터리가
 * 항상 흰색이다. 머리가 밝으면 시계가 안 보인다. 그래서 밝은 머리를 되살리지 말 것.
 * 포커스 표시도 이 면 안에서는 흰색으로 바꾼다 — 기본 청록 링은 진한 면 위에서 보이지 않는다.
 * 상단 안전 여백(`mobile-tab-safe-top`)은 이 부품이 갖는다 — 화면 컨테이너에 또 넣으면 두 번 벌어진다.
 *
 * ⛔ 앱 이름 캡션을 되살리지 말 것(오너 지시 2026-08-26).
 */
export function MobileTopBar({
  title,
  left,
  right,
  children,
}: {
  title: string;
  /** 탭이 아닌 하위 화면의 뒤로 가기 */
  left?: ReactNode;
  right?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="mobile-tab-safe-top bg-[var(--hero-deep)] text-white [--focus-ring:rgb(255_255_255/0.9)]">
      <div className="flex min-h-[52px] items-center px-6 py-1">
        {left && <div className="-ml-3 mr-1 flex shrink-0">{left}</div>}
        <h1 className="min-w-0 flex-1 truncate text-xl font-bold tracking-tight text-white">{title}</h1>
        {right && <div className="-mr-3 flex shrink-0 items-center">{right}</div>}
      </div>
      {children}
    </header>
  );
}

/** 머리 위의 아이콘 버튼. 아이콘은 뒤로 가기 24px, 나머지 20px 이다. */
export const HEADER_BUTTON =
  "grid size-11 shrink-0 place-items-center rounded-xl text-white transition-opacity duration-150 active:opacity-60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring";

/** 홈 아래 화면의 뒤로 가기 */
export const HomeLink = () => (
  <Link href="/" aria-label="홈으로" className={HEADER_BUTTON}>
    <ChevronLeftIcon aria-hidden className="size-6" />
  </Link>
);

/** 머리 아래 탭 줄과 탭. 고른 탭은 흰 글자와 흰 밑줄이다. */
export const HEADER_TABS =
  "flex h-11 gap-4 overflow-x-auto px-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";
export const headerTab = (active: boolean) =>
  cn(
    "flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 border-b-2 text-[15px] font-semibold transition-opacity duration-150 active:opacity-60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
    active ? "border-white text-white" : "border-transparent text-white/75",
  );

/** 머리 위의 검색칸. 16px 보다 작으면 iOS 가 누를 때 화면을 확대한다. */
export const HEADER_INPUT =
  "h-11 w-full rounded-xl bg-white px-4 text-base text-foreground outline-none placeholder:text-slate-500 focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-hero-deep";

/** 흰 카드의 제목. 홈의 모든 카드가 같은 높이와 글자를 쓴다. */
export const CARD_HEAD = "flex h-[52px] items-center justify-between gap-3 px-4";
export const CARD_TITLE = "text-[15px] font-bold text-primary";
