"use client";

import { memo, useState, type ReactNode } from "react";
import { ExternalLinkIcon, FileTextIcon } from "lucide-react";

import { DataEmpty, DataLoadError } from "@/components/ui/empty";
import type { ArchiveAttachment, ArchiveRoom } from "@/lib/kakao/archive-types";
import { roomId } from "@/lib/kakao/archive-types";
import { deriveLinkName } from "@/lib/reference-url";
import { cn } from "@/lib/utils";
import { FOCUS_RING } from "../cash-flow-parts";
import { ArchiveConversation, LoadingRows } from "./archive-conversation";
import { Pills, dateText, kindLabel } from "./archive-parts";
import { useArchiveAttachments, useArchiveRooms, type RoomSpot } from "./archive-queries";
import { ArchiveSearchView } from "./archive-search";

const KIND_FILTERS = [
  { value: "ALL", label: "전체" },
  { value: "PARTNER", label: "거래처" },
  { value: "SELLER", label: "셀러" },
] as const;

/** 다른 탭에서 넘어올 때 열 방과 기록. */
export type ArchiveSpot = { id: string; recordId: string };

/** 카톡 대화 보관함 — 평소에는 방을 골라 읽고, 찾는 말이 있으면 모든 방에서 모아 보여 준다. */
export const KatalkArchiveTab = memo(function KatalkArchiveTab({ query, initial }: { query: string; initial?: ArchiveSpot }) {
  const rooms = useArchiveRooms();
  const [kind, setKind] = useState<(typeof KIND_FILTERS)[number]["value"]>("ALL");
  const [picked, setPicked] = useState<{ id: string; spot: RoomSpot; turn: number } | null>(
    initial ? { id: initial.id, spot: { recordId: initial.recordId }, turn: 0 } : null,
  );
  // 다른 달로 넘긴 뒤 같은 것을 다시 눌러도 그 자리로 돌아가게 누를 때마다 새로 연다.
  const pick = (id: string, spot: RoomSpot) => setPicked((current) => ({ id, spot, turn: (current?.turn ?? 0) + 1 }));

  if (rooms.isPending) return <div className="px-5"><LoadingRows /></div>;
  if (rooms.isError) {
    return (
      <DataLoadError
        bordered={false}
        title="대화방을 불러오지 못했습니다."
        onRetry={() => void rooms.refetch()}
        retrying={rooms.isFetching}
      />
    );
  }
  if (rooms.data.length === 0) return <DataEmpty bordered={false} title="모아 둔 대화 없음" />;
  if (query) return <ArchiveSearchView rooms={rooms.data} query={query} />;

  const shown = rooms.data.filter((room) => kind === "ALL" || room.entityType === kind);
  const room = rooms.data.find((candidate) => roomId(candidate) === picked?.id) ?? rooms.data[0];
  const spot = picked?.spot ?? {};
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex w-64 shrink-0 flex-col border-r border-border">
        <div className="flex h-12 shrink-0 items-center border-b border-border px-3">
          <Pills label="방 종류" value={kind} options={KIND_FILTERS} onChange={setKind} />
        </div>
        <ul aria-label="대화방" className="min-h-0 flex-1 overflow-y-auto p-2 [scrollbar-gutter:stable]">
          {shown.map((candidate) => (
            <li key={roomId(candidate)}>
              <RoomButton
                room={candidate}
                selected={candidate === room}
                onClick={() => pick(roomId(candidate), {})}
              />
            </li>
          ))}
          {shown.length === 0 && <li><DataEmpty bordered={false} title="연결된 방 없음" /></li>}
        </ul>
      </div>
      <ArchiveConversation key={`${roomId(room)}/${picked?.turn ?? 0}`} room={room} spot={spot} />
      <Attachments key={roomId(room)} room={room} onPick={(recordId) => pick(roomId(room), { recordId })} />
    </div>
  );
});

function RoomButton({ room, selected, onClick }: { room: ArchiveRoom; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-current={selected || undefined}
      onClick={onClick}
      className={cn("flex w-full flex-col gap-0.5 rounded-lg px-3 py-2 text-left", selected ? "bg-primary/10" : "hover:bg-muted", FOCUS_RING)}
    >
      <span className="flex w-full items-baseline justify-between gap-2">
        <span className={cn("truncate text-[13px] font-semibold", selected ? "text-primary" : "text-foreground")} title={room.name}>
          {room.name}
        </span>
        <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{dateText(room.lastAt)}</span>
      </span>
      <span className="flex w-full gap-1.5 text-xs text-muted-foreground">
        <span className="shrink-0">{kindLabel(room)}</span>
        <span className="truncate">{room.lastText}</span>
      </span>
    </button>
  );
}

function Attachments({ room, onPick }: { room: ArchiveRoom; onPick: (recordId: string) => void }) {
  const { data, isError, isFetching, refetch } = useArchiveAttachments(room);
  return (
    <aside aria-label="파일과 링크" className="hidden w-64 shrink-0 flex-col border-l border-border lg:flex">
      {isError ? (
        <DataLoadError bordered={false} title="파일과 링크를 불러오지 못했습니다." onRetry={() => void refetch()} retrying={isFetching} />
      ) : (
        <>
          <AttachmentList title="파일" items={data?.files} more={data?.more}>
            {(item) => (
              <PickButton item={item} onPick={onPick} icon={<FileTextIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}>
                {item.label}
              </PickButton>
            )}
          </AttachmentList>
          <AttachmentList title="링크" items={data?.links} more={data?.more} className="border-t border-border">
            {(item) => (
              <span className="flex items-center">
                <PickButton item={item} onPick={onPick}>{deriveLinkName(item.label)}</PickButton>
                <a
                  href={item.label}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${deriveLinkName(item.label)} 새 창으로 열기`}
                  title="새 창으로 열기"
                  className={cn("grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground", FOCUS_RING)}
                >
                  <ExternalLinkIcon aria-hidden className="size-3.5" />
                </a>
              </span>
            )}
          </AttachmentList>
        </>
      )}
    </aside>
  );
}

function AttachmentList({
  title,
  items,
  more,
  className,
  children,
}: {
  title: string;
  items: ArchiveAttachment[] | undefined;
  more: boolean | undefined;
  className?: string;
  children: (item: ArchiveAttachment) => ReactNode;
}) {
  return (
    <section aria-label={title} className={cn("flex min-h-0 flex-1 flex-col", className)}>
      <p className="flex h-12 shrink-0 items-center gap-1.5 px-5 text-xs font-bold text-foreground">
        {title}
        {items && (
          <span className="font-medium tabular-nums text-muted-foreground" title={more ? "최근 것만 셉니다" : undefined}>
            {items.length}
            {more && "+"}
          </span>
        )}
      </p>
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 [scrollbar-gutter:stable]">
        {items?.map((item, i) => <li key={`${item.recordId}/${i}`}>{children(item)}</li>)}
        {items?.length === 0 && <li className="px-3 text-xs text-muted-foreground">{title} 없음</li>}
      </ul>
    </section>
  );
}

function PickButton({
  item,
  onPick,
  icon,
  children,
}: {
  item: ArchiveAttachment;
  onPick: (recordId: string) => void;
  icon?: ReactNode;
  children: string;
}) {
  return (
    <button
      type="button"
      title={children}
      onClick={() => onPick(item.recordId)}
      className={cn("flex w-full min-w-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-left text-xs text-foreground hover:bg-muted", FOCUS_RING)}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{dateText(item.sentAt)}</span>
    </button>
  );
}
