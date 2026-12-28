"use client";

import { SELECTED_TOGGLE, UNSELECTED_TOGGLE } from "@/lib/selection-tone";
import { kstDay, splitText } from "@/lib/kakao/archive-text";
import { ROOM_STATUS_LABELS } from "@/lib/kakao/room-status";
import type { ArchiveRoom } from "@/lib/kakao/archive-types";
import { cn } from "@/lib/utils";
import { FOCUS_RING, dayLabel, shortDay } from "../cash-flow-parts";

export const KIND_LABELS = { PARTNER: "거래처", SELLER: "셀러" } as const;
export const kindLabel = (room: Pick<ArchiveRoom, "entityType" | "ended">) =>
  [room.entityType ? KIND_LABELS[room.entityType] : "연결 안 함", ...(room.ended ? [ROOM_STATUS_LABELS.ENDED] : [])].join("·");

/** 올해가 아니면 연도까지 적는다. */
export function dateText(iso: string, style: "short" | "day" = "short"): string {
  const ymd = kstDay(new Date(iso));
  const text = style === "day" ? dayLabel(ymd) : shortDay(ymd);
  return ymd.slice(0, 4) === kstDay(new Date()).slice(0, 4) ? text : `${ymd.slice(0, 4)}.${text}`;
}

const TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const timeText = (iso: string) => TIME.format(new Date(iso));

export function Pills<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; count?: number; capped?: boolean }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "h-7 rounded-lg px-2.5 text-xs whitespace-nowrap",
            value === option.value ? SELECTED_TOGGLE : UNSELECTED_TOGGLE,
            FOCUS_RING,
          )}
        >
          {option.label}
          {option.count !== undefined && (
            <span className="ml-1 tabular-nums" title={option.capped ? "최근 것만 셉니다" : undefined}>
              {option.count.toLocaleString("ko-KR")}
              {option.capped && "+"}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/** 링크는 누를 수 있게, 찾은 말은 눈에 띄게 그린다. `plain` 이면 링크도 글자로만 둔다(버튼 안에서 쓴다). */
export function RichText({ text, words, plain = false }: { text: string; words?: readonly string[]; plain?: boolean }) {
  return splitText(text, words).map((part, i) => {
    if (part.hit) {
      return (
        <mark key={i} className="rounded bg-primary/15 font-semibold text-foreground">
          {part.text}
        </mark>
      );
    }
    if (part.href && !plain) {
      return (
        <a
          key={i}
          href={part.href}
          target="_blank"
          rel="noopener noreferrer"
          className={cn("break-all text-primary underline-offset-2 hover:underline", FOCUS_RING)}
        >
          {part.text}
        </a>
      );
    }
    return part.text;
  });
}
