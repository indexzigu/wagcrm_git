"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { DataEmpty, DataLoadError } from "@/components/ui/empty";
import { searchWords } from "@/lib/kakao/archive-text";
import { roomId, type ArchiveHit, type ArchiveKind, type ArchivePeriod, type ArchiveRoom } from "@/lib/kakao/archive-types";
import { cn } from "@/lib/utils";
import { FOCUS_RING } from "../cash-flow-parts";
import { ArchiveConversation, LoadingRows } from "./archive-conversation";
import { Pills, RichText, dateText, kindLabel, timeText } from "./archive-parts";
import { useArchiveSearch } from "./archive-queries";

const PERIODS = [
  { value: "all", label: "전체 기간" },
  { value: "quarter", label: "최근 3개월" },
  { value: "year", label: "올해" },
] as const;

/** 모든 방에서 찾은 대화를 방별로 묶고, 고른 줄의 앞뒤 대화를 오른쪽에 펼친다. */
export function ArchiveSearchView({ rooms, query }: { rooms: ArchiveRoom[]; query: string }) {
  const [kind, setKind] = useState<ArchiveKind>("talk");
  const [period, setPeriod] = useState<ArchivePeriod>("all");
  const [pick, setPick] = useState<{ id: string; turn: number } | null>(null);
  const search = useArchiveSearch({ query, kind, period });

  const words = searchWords(query);
  const first = search.data?.pages[0];
  const hits = search.data?.pages.flatMap((page) => page.hits) ?? [];
  const groups = groupByRoom(hits);
  const picked = hits.find((hit) => hit.recordId === pick?.id) ?? groups[0]?.hits[0];
  const roomOf = (id: string) => rooms.find((room) => roomId(room) === id);
  const pickedRoom = picked && roomOf(roomId(picked));

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex w-[27rem] shrink-0 flex-col border-r border-border">
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
          <Pills
            label="찾을 것"
            value={kind}
            onChange={setKind}
            options={[
              { value: "talk", label: "대화", count: first?.counts.talk },
              { value: "file", label: "파일", count: first?.counts.file, capped: first?.capped.file },
              { value: "link", label: "링크", count: first?.counts.link, capped: first?.capped.link },
            ]}
          />
          <Pills label="기간" value={period} onChange={setPeriod} options={PERIODS} />
        </div>
        <div className={cn("min-h-0 flex-1 overflow-y-auto px-2 pb-2 [scrollbar-gutter:stable]", search.isPlaceholderData && "opacity-60")}>
          {search.isPending ? (
            <div className="px-3"><LoadingRows /></div>
          ) : search.isError && !search.data ? (
            <DataLoadError
              bordered={false}
              title="찾은 대화를 불러오지 못했습니다."
              onRetry={() => void search.refetch()}
              retrying={search.isFetching}
            />
          ) : hits.length === 0 ? (
            <DataEmpty bordered={false} title="검색 결과 없음" />
          ) : (
            groups.map(({ id, hits: roomHits }) => {
              const room = roomOf(id);
              return (
                <section key={id} aria-label={room?.name} className="pt-3">
                  <p className="flex items-baseline gap-1.5 px-3 pb-1 text-xs">
                    <span className="truncate font-bold text-foreground">{room?.name ?? "이름 없는 방"}</span>
                    {room && <span className="shrink-0 text-muted-foreground">{kindLabel(room)}</span>}
                    <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">{first?.roomCounts[id]}건</span>
                  </p>
                  {roomHits.map((hit) => (
                    <HitButton key={hit.recordId} hit={hit} words={words} selected={hit === picked} onClick={() => setPick({ id: hit.recordId, turn: (pick?.turn ?? 0) + 1 })} />
                  ))}
                </section>
              );
            })
          )}
          {search.hasNextPage && (
            <Button
              type="button"
              variant="outline"
              className="mx-3 mt-3 h-9 px-4 text-xs"
              disabled={search.isFetchingNextPage}
              onClick={() => void search.fetchNextPage()}
            >
              {search.isFetchingNextPage ? "불러오는 중" : search.isFetchNextPageError ? "다시 불러오기" : "더 보기"}
            </Button>
          )}
        </div>
      </div>
      {picked && pickedRoom && (
        <ArchiveConversation key={`${picked.recordId}/${pick?.turn ?? 0}`} room={pickedRoom} spot={{ recordId: picked.recordId }} words={words} />
      )}
    </div>
  );
}

/** 가장 최근에 걸린 방부터. 더 불러온 결과는 이미 있는 방 아래에 이어 붙는다. */
function groupByRoom(hits: ArchiveHit[]): { id: string; hits: ArchiveHit[] }[] {
  const groups = new Map<string, ArchiveHit[]>();
  for (const hit of hits) {
    const id = roomId(hit);
    const group = groups.get(id);
    if (group) group.push(hit);
    else groups.set(id, [hit]);
  }
  return [...groups].map(([id, roomHits]) => ({ id, hits: roomHits }));
}

function HitButton({ hit, words, selected, onClick }: { hit: ArchiveHit; words: readonly string[]; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-current={selected || undefined}
      onClick={onClick}
      className={cn("flex w-full flex-col gap-0.5 rounded-lg px-3 py-2 text-left", selected ? "bg-primary/10" : "hover:bg-muted", FOCUS_RING)}
    >
      <span className="flex w-full gap-1.5 text-xs text-muted-foreground">
        <span className="truncate">{hit.sender}</span>
        <span className="ml-auto shrink-0 tabular-nums">
          {dateText(hit.sentAt)} {timeText(hit.sentAt)}
        </span>
      </span>
      {hit.before && <span className="w-full truncate text-xs text-muted-foreground">{hit.before}</span>}
      <span className="w-full whitespace-pre-wrap break-words text-[13px] leading-5 text-foreground">
        <RichText text={hit.text} words={words} plain />
      </span>
      {hit.after && <span className="w-full truncate text-xs text-muted-foreground">{hit.after}</span>}
    </button>
  );
}
