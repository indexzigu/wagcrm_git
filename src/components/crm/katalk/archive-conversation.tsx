"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon, FileTextIcon, type LucideIcon } from "lucide-react";

import { DataEmpty, DataLoadError } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { kstDay, readableMasks } from "@/lib/kakao/archive-text";
import type { ArchiveMessage, ArchiveRoom } from "@/lib/kakao/archive-types";
import { cn } from "@/lib/utils";
import { FOCUS_RING } from "../cash-flow-parts";
import { RichText, dateText, kindLabel, timeText } from "./archive-parts";
import { useArchiveMonth, type RoomSpot } from "./archive-queries";

const PLACEHOLDER_ONLY = /^(사진( \d+장| 여러 장)?|동영상|이모티콘|연락처|파일|삭제된 메시지입니다\.)$/;

/** 방 하나의 한 달 대화. 방이나 자리가 바뀌면 `key` 로 새로 만든다. */
export function ArchiveConversation({ room, spot, words }: { room: ArchiveRoom; spot: RoomSpot; words?: readonly string[] }) {
  const [at, setAt] = useState(spot);
  const query = useArchiveMonth(room, at);
  const data = query.data;
  const scroller = useRef<HTMLDivElement>(null);

  // 짚은 기록이 있으면 그 줄을 가운데에, 없으면 맨 아래(가장 최근 글)를 보여 준다.
  useEffect(() => {
    const box = scroller.current;
    if (!box || !data) return;
    const focused = box.querySelector<HTMLElement>("[data-focused]");
    box.scrollTop = focused ? focused.offsetTop - (box.clientHeight - focused.offsetHeight) / 2 : box.scrollHeight;
  }, [data]);

  const index = data ? data.months.indexOf(data.month) : -1;
  const step = (label: string, Icon: LucideIcon, target: string | undefined) => (
    <button
      type="button"
      aria-label={label}
      disabled={!target}
      onClick={() => setAt({ month: target })}
      className={cn(
        "grid size-7 place-items-center rounded-lg text-slate-700 hover:bg-muted disabled:pointer-events-none disabled:text-slate-300",
        FOCUS_RING,
      )}
    >
      <Icon aria-hidden className="size-3.5" />
    </button>
  );

  return (
    <section aria-label={`${room.name} 대화`} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-5">
        <p className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-sm font-bold text-foreground">{room.name}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{kindLabel(room)}</span>
        </p>
        <div role="group" aria-label="달 고르기" className="flex shrink-0 items-center">
          {step("앞 달", ChevronLeftIcon, data?.months[index + 1])}
          <span aria-live="polite" className="min-w-20 text-center text-xs font-semibold tabular-nums">
            {data && `${data.month.slice(0, 4)}년 ${Number(data.month.slice(5))}월`}
          </span>
          {step("다음 달", ChevronRightIcon, index > 0 ? data?.months[index - 1] : undefined)}
        </div>
      </div>
      <div ref={scroller} tabIndex={0} className={cn("relative min-h-0 flex-1 overflow-y-auto px-5 pb-5 [scrollbar-gutter:stable]", FOCUS_RING)}>
        {query.isPending ? (
          <LoadingRows />
        ) : query.isError ? (
          <DataLoadError
            className="mt-5"
            title="대화를 불러오지 못했습니다."
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : data ? (
          <Messages messages={data.messages} focusedId={at.recordId} words={words} />
        ) : (
          <DataEmpty className="mt-5" title="대화 없음" />
        )}
      </div>
    </section>
  );
}

function Messages({ messages, focusedId, words }: { messages: ArchiveMessage[]; focusedId?: string; words?: readonly string[] }) {
  return messages.map((message, i) => {
    const newDay = i === 0 || kstDay(new Date(messages[i - 1].sentAt)) !== kstDay(new Date(message.sentAt));
    const focused = message.id === focusedId;
    return (
      <div key={message.id}>
        {newDay && (
          <p className="flex items-center gap-3 pb-1 pt-5 text-xs font-semibold text-muted-foreground">
            {dateText(message.sentAt, "day")}
            <span aria-hidden className="h-px flex-1 bg-border" />
          </p>
        )}
        <div
          data-focused={focused || undefined}
          className={cn("-mx-2 grid grid-cols-[2.75rem_7rem_minmax(0,1fr)] gap-x-2 rounded-lg px-2 py-1.5 text-[13px] leading-5", focused && "bg-primary/10")}
        >
          <span className="text-xs leading-5 tabular-nums text-muted-foreground">{timeText(message.sentAt)}</span>
          <span className="truncate font-semibold text-foreground" title={message.sender ?? undefined}>
            {message.sender}
          </span>
          <MessageBody message={message} words={words} />
        </div>
      </div>
    );
  });
}

function MessageBody({ message: { text, files }, words }: { message: ArchiveMessage; words?: readonly string[] }) {
  if (files.length > 0 && files.join("\n") === readableMasks(text.trim())) {
    return (
      <span className="flex flex-col items-start gap-1">
        {files.map((file) => (
          <span key={file} className="flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-muted/30 px-2 text-foreground">
            <FileTextIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate" title={file}>
              <RichText text={file} words={words} />
            </span>
          </span>
        ))}
      </span>
    );
  }
  return (
    <span className={cn("whitespace-pre-wrap break-words", PLACEHOLDER_ONLY.test(text.trim()) ? "text-muted-foreground" : "text-foreground")}>
      <RichText text={text} words={words} />
    </span>
  );
}

export function LoadingRows() {
  return (
    <div aria-label="불러오는 중" role="status" className="flex flex-col gap-3 pt-5">
      {[72, 48, 88, 60, 40].map((width) => (
        <Skeleton key={width} className="h-4" style={{ width: `${width}%` }} />
      ))}
    </div>
  );
}
