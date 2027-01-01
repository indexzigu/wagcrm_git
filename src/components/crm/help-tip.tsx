"use client";

import { useId, useState, type PointerEvent, type ReactNode } from "react";
import { Info } from "lucide-react";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { cn } from "@/lib/utils";

/**
 * 라벨 옆 **마우스를 올려서 보는** 설명 — 화면에 긴 설명문을 늘어놓지 않기 위한 자리(오너 기준:
 * 설명이 필요한 것은 마우스 툴팁). 클릭으로 여는 `HelpPopover` 와 모양은 같고 여는 방식만 다르다.
 *
 * 키보드 포커스로도 열리고, 터치는 Radix HoverCard 가 pointerenter 를 무시하므로 pointerdown 에서
 * 직접 연다(`StatusDot` 과 같은 처방). 설명문은 보이지 않을 때도 `aria-describedby` 로 읽힌다.
 * ⛔ 버튼이므로 다른 버튼·링크 안에 넣지 말 것.
 */
export function HelpTip({
  label,
  text,
  children,
  className,
}: {
  label: string;
  /** 설명 전문 — 창을 열지 않아도 화면낭독기가 읽는다. */
  text: string;
  /** 글만으로 부족할 때(색 표식 등) 창 안에 대신 그릴 내용. */
  children?: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const descriptionId = useId();
  const openOnTouch = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === "touch") setOpen(true);
  };
  return (
    <HoverCard open={open} onOpenChange={setOpen}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          aria-label={`${label} 설명`}
          aria-describedby={descriptionId}
          onPointerDown={openOnTouch}
          className={cn(
            "inline-flex size-6 shrink-0 cursor-help items-center justify-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
            className,
          )}
        >
          <Info className="size-3.5" aria-hidden="true" />
          <span id={descriptionId} hidden>
            {text}
          </span>
        </button>
      </HoverCardTrigger>
      <HoverCardContent className="w-64 whitespace-pre-line break-keep p-3 text-xs font-normal leading-relaxed text-muted-foreground">
        {children ?? text}
      </HoverCardContent>
    </HoverCard>
  );
}
