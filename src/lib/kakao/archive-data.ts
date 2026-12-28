/**
 * 카톡 대화 보관함의 조회. 읽기만 한다.
 *
 * 업무용 방만 모으므로 직원 계정도 본다(오너 결정 2026-12-27). 다만 원문에는 이름·주소가 섞여 있어(수집 때 가리는
 * 것은 전화·계좌·메일·주민번호뿐) 로그인 밖으로는 내보내지 않는다. 봇이 읽는 길은 따로 있다(`agent-worker/executor.ts`).
 */
import type { Prisma } from "@prisma/client";
import { getPrisma } from "@/lib/prisma";
import { containsSearch, normalizedForms } from "@/lib/prisma-search";
import {
  FILE_NEEDLES,
  LINK_NEEDLES,
  extractFiles,
  extractLinks,
  kstMonth,
  kstMonthRange,
  readableMasks,
  searchWords,
  snippet,
} from "./archive-text";
import { roomStatusOf } from "./room-status";
import {
  roomId,
  type ArchiveAttachments,
  type ArchiveFiles,
  type ArchiveHit,
  type ArchiveKind,
  type ArchiveMonth,
  type ArchivePeriod,
  type ArchiveRoom,
  type ArchiveSearch,
} from "./archive-types";

/** 입장·삭제 알림과 통화 기록은 사람이 쓴 글이 아니라 기계가 읽는 값으로 들어온다. 대화로 치지 않는다. */
const SYSTEM_RECORD: Prisma.WorkRecordWhereInput = {
  rawText: { startsWith: "{" },
  OR: [{ rawText: { contains: '"feedType"' } }, { rawText: { contains: '"callId"' } }],
};

/** 모든 조회가 거는 조건. 「제외」한 방은 누구에게도 내지 않고, 「정지」한 방의 지난 대화는 낸다(`room-status.ts`). */
async function readable(): Promise<Pick<Prisma.WorkRecordWhereInput, "NOT">> {
  const stopped = await getPrisma().chatRoomMapping.findMany({
    where: { excluded: true },
    select: { source: true, roomKey: true, excluded: true, excludedBy: true },
  });
  const hidden = stopped.filter((room) => roomStatusOf(room) === "EXCLUDED");
  return { NOT: [SYSTEM_RECORD, ...hidden.map(({ source, roomKey }) => ({ source, roomKey }))] };
}

type RoomRef = { source: string; roomKey: string };

const SOURCES = ["KAKAO", "KAKAO_TXT"];
const PAGE_SIZE = 30;
const MAX_ATTACHMENT_RECORDS = 300;
const MAX_FILE_RECORDS = 2_000;
const MAX_SEARCH_ATTACHMENT_RECORDS = 1_000;
const NEWEST_FIRST = [{ sentAt: "desc" }, { id: "desc" }] satisfies Prisma.WorkRecordOrderByWithRelationInput[];
const OLDEST_FIRST = [{ sentAt: "asc" }, { id: "asc" }] satisfies Prisma.WorkRecordOrderByWithRelationInput[];

const containsAny = (needles: readonly string[]): Prisma.WorkRecordWhereInput => ({
  OR: needles.map((needle) => ({ rawText: containsSearch(needle) })),
});

/** 직접 올린 대화는 한 기록에 여러 사람이 있고 줄마다 이름이 적혀 있어, 첫 사람 이름을 대표로 쓰지 않는다. */
const senderOf = ({ source, sender }: { source: string; sender: string | null }) => (source === "KAKAO_TXT" ? null : sender);

const oneLine = (text: string) => readableMasks(text).replace(/\s+/g, " ").trim().slice(0, 120);

export async function listArchiveRooms(): Promise<ArchiveRoom[]> {
  const shown = await readable();
  const prisma = getPrisma();
  const [groups, mappings] = await Promise.all([
    prisma.workRecord.groupBy({
      by: ["source", "roomKey"],
      where: { source: { in: SOURCES }, roomKey: { not: null }, ...shown },
      _count: { _all: true },
      _max: { sentAt: true },
    }),
    prisma.chatRoomMapping.findMany({
      select: { source: true, roomKey: true, roomName: true, entityType: true, entityId: true, excluded: true, excludedBy: true },
    }),
  ]);
  const mappingOf = new Map(mappings.map((mapping) => [roomId(mapping), mapping]));
  const idsOf = (type: string) => mappings.flatMap((m) => (m.entityType === type && m.entityId ? [m.entityId] : []));
  const [partners, sellers, latest] = await Promise.all([
    prisma.partner.findMany({ where: { id: { in: idsOf("PARTNER") } }, select: { id: true, name: true } }),
    prisma.seller.findMany({ where: { id: { in: idsOf("SELLER") } }, select: { id: true, name: true, alias: true } }),
    Promise.all(
      groups.map(({ source, roomKey }) =>
        prisma.workRecord.findFirst({ where: { source, roomKey, ...shown }, orderBy: NEWEST_FIRST, select: { rawText: true } }),
      ),
    ),
  ]);
  const names = new Map<string, string>([
    ...partners.map(({ id, name }) => [`PARTNER/${id}`, name] as const),
    ...sellers.map(({ id, name, alias }) => [`SELLER/${id}`, alias?.trim() || name] as const),
  ]);

  return groups
    .flatMap(({ source, roomKey, _count, _max }, i): ArchiveRoom[] => {
      if (roomKey == null || _max.sentAt == null) return [];
      const mapping = mappingOf.get(roomId({ source, roomKey }));
      const entityType = mapping?.entityType === "PARTNER" || mapping?.entityType === "SELLER" ? mapping.entityType : null;
      const entityName = names.get(`${entityType}/${mapping?.entityId}`) ?? null;
      return [{
        source,
        roomKey,
        name: mapping?.roomName?.trim() || entityName || "이름 없는 방",
        entityType,
        entityId: mapping?.entityId ?? null,
        entityName,
        ended: mapping !== undefined && roomStatusOf(mapping) === "ENDED",
        lastAt: _max.sentAt.toISOString(),
        lastText: oneLine(latest[i]?.rawText ?? ""),
        count: _count._all,
      }];
    })
    .sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/** 방 하나의 한 달 대화. 기록을 주면 그 기록이 있는 달, 둘 다 없으면 마지막 달이다. 대화가 없는 방은 null. */
export async function readArchiveMonth(room: RoomRef, at: { month?: string; recordId?: string }): Promise<ArchiveMonth | null> {
  const shown = await readable();
  const prisma = getPrisma();
  const days = await prisma.workRecord.findMany({ where: { ...room, ...shown }, select: { id: true, sentAt: true }, orderBy: NEWEST_FIRST });
  const months = [...new Set(days.map(({ sentAt }) => kstMonth(sentAt)))];
  const focused = at.recordId && days.find(({ id }) => id === at.recordId);
  const month = focused ? kstMonth(focused.sentAt) : at.month && months.includes(at.month) ? at.month : months[0];
  if (!month) return null;
  const rows = await prisma.workRecord.findMany({
    where: { ...room, ...shown, sentAt: kstMonthRange(month) },
    select: { id: true, sentAt: true, sender: true, rawText: true },
    orderBy: OLDEST_FIRST,
  });
  return {
    month,
    months,
    messages: rows.map(({ id, sentAt, sender, rawText }) => ({
      id,
      sentAt: sentAt.toISOString(),
      sender: senderOf({ source: room.source, sender }),
      text: rawText.normalize("NFC"),
      files: extractFiles(rawText),
    })),
  };
}

/** 방 하나에 나온 파일 이름과 링크, 최근 것부터. */
export async function listArchiveAttachments(room: RoomRef): Promise<ArchiveAttachments> {
  const shown = await readable();
  const rows = await getPrisma().workRecord.findMany({
    where: { ...room, ...shown, ...containsAny([...FILE_NEEDLES, ...LINK_NEEDLES]) },
    select: { id: true, sentAt: true, rawText: true },
    orderBy: NEWEST_FIRST,
    take: MAX_ATTACHMENT_RECORDS + 1,
  });
  const collect = (extract: (text: string) => string[]) =>
    rows.slice(0, MAX_ATTACHMENT_RECORDS).flatMap(({ id, sentAt, rawText }) =>
      extract(rawText).map((label) => ({ recordId: id, sentAt: sentAt.toISOString(), label })),
    );
  return { files: collect(extractFiles), links: collect(extractLinks), more: rows.length > MAX_ATTACHMENT_RECORDS };
}

/** 모든 방에서 나온 파일, 최근 것부터. */
export async function listArchiveFiles(): Promise<ArchiveFiles> {
  const rows = await getPrisma().workRecord.findMany({
    where: { source: { in: SOURCES }, roomKey: { not: null }, ...(await readable()), ...containsAny(FILE_NEEDLES) },
    select,
    orderBy: NEWEST_FIRST,
    take: MAX_FILE_RECORDS + 1,
  });
  const files = rows.slice(0, MAX_FILE_RECORDS).flatMap((row) =>
    extractFiles(row.rawText).map((name) => ({
      recordId: row.id,
      source: row.source,
      roomKey: row.roomKey ?? "",
      sentAt: row.sentAt.toISOString(),
      sender: senderOf(row),
      name,
    })),
  );
  return { files, more: rows.length > MAX_FILE_RECORDS };
}

function periodStart(period: ArchivePeriod, now: Date): Date | undefined {
  if (period === "all") return undefined;
  if (period === "year") return new Date(`${kstMonth(now).slice(0, 4)}-01-01T00:00:00+09:00`);
  return new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
}

const select = { id: true, source: true, roomKey: true, sentAt: true, sender: true, rawText: true } satisfies Prisma.WorkRecordSelect;
type Row = Prisma.WorkRecordGetPayload<{ select: typeof select }>;

/** 같은 시각에 온 글이 있어 시각이 같으면 번호로 앞뒤를 가른다. */
const beside = (side: "lt" | "gt", { id, sentAt }: Row): Prisma.WorkRecordWhereInput => ({
  OR: [{ sentAt: { [side]: sentAt } }, { sentAt, id: { [side]: id } }],
});

export async function searchArchive(
  { query, kind, period, offset }: { query: string; kind: ArchiveKind; period: ArchivePeriod; offset: number },
  now: Date = new Date(),
): Promise<ArchiveSearch> {
  const words = searchWords(query);
  const empty: ArchiveSearch = { counts: { talk: 0, file: 0, link: 0 }, capped: { talk: false, file: false, link: false }, roomCounts: {}, hits: [], nextOffset: null };
  if (words.length === 0) return empty;
  const prisma = getPrisma();
  const shown = await readable();
  const start = periodStart(period, now);
  const where: Prisma.WorkRecordWhereInput = {
    source: { in: SOURCES },
    roomKey: { not: null },
    ...shown,
    ...(start && { sentAt: { gte: start } }),
    AND: words.map((word) => ({ OR: normalizedForms(word).map((form) => ({ rawText: containsSearch(form) })) })),
  };
  const attachmentRows = (needles: readonly string[]) =>
    prisma.workRecord.findMany({ where: { AND: [where, containsAny(needles)] }, select, orderBy: NEWEST_FIRST, take: MAX_SEARCH_ATTACHMENT_RECORDS });
  const [talkRooms, fileRows, linkRows] = await Promise.all([
    prisma.workRecord.groupBy({ by: ["source", "roomKey"], where, _count: { _all: true } }),
    attachmentRows(FILE_NEEDLES),
    attachmentRows(LINK_NEEDLES),
  ]);

  // 파일·링크는 글이 아니라 그 이름에 찾는 말이 모두 있어야 한다.
  const named = (extract: (text: string) => string[]) => (row: Row) =>
    extract(row.rawText).filter((label) => {
      const lower = label.normalize("NFC").toLowerCase();
      return words.every((word) => lower.includes(word.toLowerCase()));
    });
  const fileNames = named(extractFiles);
  const linkNames = named(extractLinks);
  const files = fileRows.filter((row) => fileNames(row).length > 0);
  const links = linkRows.filter((row) => linkNames(row).length > 0);

  const roomCounts: Record<string, number> = {};
  let page: Row[];
  if (kind === "talk") {
    for (const { source, roomKey, _count } of talkRooms) roomCounts[roomId({ source, roomKey: roomKey ?? "" })] = _count._all;
    page = await prisma.workRecord.findMany({ where, select, orderBy: NEWEST_FIRST, skip: offset, take: PAGE_SIZE });
  } else {
    const matched = kind === "file" ? files : links;
    for (const row of matched) {
      const key = roomId({ source: row.source, roomKey: row.roomKey ?? "" });
      roomCounts[key] = (roomCounts[key] ?? 0) + 1;
    }
    page = matched.slice(offset, offset + PAGE_SIZE);
  }
  const counts = { talk: talkRooms.reduce((sum, { _count }) => sum + _count._all, 0), file: files.length, link: links.length };

  const hits = await Promise.all(
    page.map(async (row): Promise<ArchiveHit> => {
      const base = { recordId: row.id, source: row.source, roomKey: row.roomKey ?? "", sentAt: row.sentAt.toISOString(), sender: senderOf(row) };
      if (kind !== "talk") return { ...base, text: (kind === "file" ? fileNames : linkNames)(row).join("\n"), before: null, after: null };
      const room = { source: row.source, roomKey: row.roomKey, ...shown };
      const [before, after] = await Promise.all([
        prisma.workRecord.findFirst({ where: { ...room, ...beside("lt", row) }, orderBy: NEWEST_FIRST, select: { rawText: true } }),
        prisma.workRecord.findFirst({ where: { ...room, ...beside("gt", row) }, orderBy: OLDEST_FIRST, select: { rawText: true } }),
      ]);
      return {
        ...base,
        text: snippet(row.rawText.normalize("NFC"), words),
        before: before && oneLine(before.rawText),
        after: after && oneLine(after.rawText),
      };
    }),
  );
  const nextOffset = offset + page.length < counts[kind] ? offset + page.length : null;
  const capped = {
    talk: false,
    file: fileRows.length === MAX_SEARCH_ATTACHMENT_RECORDS,
    link: linkRows.length === MAX_SEARCH_ATTACHMENT_RECORDS,
  };
  return { counts, capped, roomCounts, hits, nextOffset };
}
