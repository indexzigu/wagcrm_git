"use client";

import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type {
  ArchiveAttachments,
  ArchiveFiles,
  ArchiveKind,
  ArchiveMonth,
  ArchivePeriod,
  ArchiveRoom,
  ArchiveSearch,
} from "@/lib/kakao/archive-types";

export type RoomRef = Pick<ArchiveRoom, "source" | "roomKey">;
/** 방에서 볼 자리. 기록을 주면 그 기록이 있는 달을 열고, 비우면 마지막 달을 연다. */
export type RoomSpot = { month?: string; recordId?: string };

async function read<T>(path: string, params: Record<string, string | undefined> = {}): Promise<T> {
  const search = new URLSearchParams(Object.entries(params).flatMap(([key, value]) => (value ? [[key, value]] : [])));
  const response = await fetch(`/api/kakao-archive/${path}?${search}`);
  if (!response.ok) throw new Error(`kakao-archive ${response.status}`);
  return response.json() as Promise<T>;
}

export const useArchiveRooms = () =>
  useQuery({ queryKey: ["kakao-archive", "rooms"], queryFn: () => read<ArchiveRoom[]>("rooms") });

export const useArchiveMonth = ({ source, roomKey }: RoomRef, { month, recordId }: RoomSpot) =>
  useQuery({
    queryKey: ["kakao-archive", "messages", source, roomKey, month, recordId],
    queryFn: () => read<ArchiveMonth | null>("messages", { source, roomKey, month, recordId }),
  });

export const useArchiveAttachments = ({ source, roomKey }: RoomRef) =>
  useQuery({
    queryKey: ["kakao-archive", "attachments", source, roomKey],
    queryFn: () => read<ArchiveAttachments>("attachments", { source, roomKey }),
  });

export const useArchiveFiles = () =>
  useQuery({ queryKey: ["kakao-archive", "files"], queryFn: () => read<ArchiveFiles>("files") });

export const useArchiveSearch = (input: { query: string; kind: ArchiveKind; period: ArchivePeriod }) =>
  useInfiniteQuery({
    queryKey: ["kakao-archive", "search", input],
    queryFn: ({ pageParam }) => read<ArchiveSearch>("search", { ...input, offset: String(pageParam) }),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextOffset,
    placeholderData: keepPreviousData,
  });
