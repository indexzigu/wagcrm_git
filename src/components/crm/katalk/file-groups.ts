import type { ArchiveFile, ArchiveRoom } from "@/lib/kakao/archive-types";
import { roomId } from "@/lib/kakao/archive-types";
import { kstMonth, searchWords } from "@/lib/kakao/archive-text";

/** 파일을 여는 프로그램이 아니라 무슨 자료인지로 나눈 종류. 여기 없는 확장자는 이미지·영상이다. */
const KIND_EXTENSIONS = {
  sheet: ["xlsx", "xls", "csv"],
  pdf: ["pdf"],
  doc: ["docx", "doc", "hwpx", "hwp", "pptx", "ppt", "txt"],
  zip: ["zip"],
} as const;

export const FILE_KIND_LABELS = { sheet: "엑셀", pdf: "PDF", doc: "문서", zip: "압축", media: "이미지·영상" } as const;
export type FileKind = keyof typeof FILE_KIND_LABELS;

export function fileKindOf(name: string): FileKind {
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  const found = Object.entries(KIND_EXTENSIONS).find(([, extensions]) => (extensions as readonly string[]).includes(extension));
  return (found?.[0] as FileKind | undefined) ?? "media";
}

/** 방이 아니라 그 방이 연결된 업체로 묶는다. 한 업체와 방을 여러 개 쓰기 때문이다. */
export type FileOwner = { key: string; name: string; type: ArchiveRoom["entityType"] };
export const UNLINKED: FileOwner = { key: "UNLINKED", name: "연결 안 한 방", type: null };

export type FileRow = ArchiveFile & { room: ArchiveRoom; owner: FileOwner; kind: FileKind };

const ownerOf = ({ entityType, entityId, entityName }: ArchiveRoom): FileOwner =>
  entityType && entityName ? { key: `${entityType}/${entityId}`, name: entityName, type: entityType } : UNLINKED;

export function toFileRows(files: readonly ArchiveFile[], rooms: readonly ArchiveRoom[]): FileRow[] {
  const byId = new Map(rooms.map((room) => [roomId(room), room]));
  return files.flatMap((file) => {
    const room = byId.get(roomId(file));
    return room ? [{ ...file, room, owner: ownerOf(room), kind: fileKindOf(file.name) }] : [];
  });
}

/** 파일이 많은 업체부터. 연결하지 않은 방은 맨 아래에 둔다. */
export function countOwners(rows: readonly FileRow[]): (FileOwner & { count: number })[] {
  const owners = new Map<string, FileOwner & { count: number }>();
  for (const { owner } of rows) {
    const known = owners.get(owner.key);
    if (known) known.count += 1;
    else owners.set(owner.key, { ...owner, count: 1 });
  }
  return [...owners.values()].sort(
    (a, b) => Number(a.key === UNLINKED.key) - Number(b.key === UNLINKED.key) || b.count - a.count || a.name.localeCompare(b.name, "ko"),
  );
}

/** 파일 이름에 찾는 말이 모두 들어 있는 것만. */
export function matchName(rows: readonly FileRow[], query: string): FileRow[] {
  const words = searchWords(query.toLowerCase());
  return rows.filter(({ name }) => words.every((word) => name.toLowerCase().includes(word)));
}

/** 받은 달(한국 시간)로 묶는다. 들어온 차례(최근 것부터)를 지킨다. */
export function groupByMonth(rows: readonly FileRow[]): { month: string; rows: FileRow[] }[] {
  const months = new Map<string, FileRow[]>();
  for (const row of rows) {
    const month = kstMonth(new Date(row.sentAt));
    const known = months.get(month);
    if (known) known.push(row);
    else months.set(month, [row]);
  }
  return [...months].map(([month, monthRows]) => ({ month, rows: monthRows }));
}
