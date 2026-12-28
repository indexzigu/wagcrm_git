"use client";

import { memo, useMemo, useState } from "react";
import { ChevronDownIcon } from "lucide-react";

import { DataEmpty, DataLoadError } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { roomId } from "@/lib/kakao/archive-types";
import { cn } from "@/lib/utils";
import { FOCUS_RING } from "../cash-flow-parts";
import { LoadingRows } from "./archive-conversation";
import { KIND_LABELS, Pills, dateText, timeText } from "./archive-parts";
import { useArchiveFiles, useArchiveRooms } from "./archive-queries";
import type { ArchiveSpot } from "./archive-tab";
import { FILE_KIND_LABELS, countOwners, groupByMonth, matchName, toFileRows, type FileKind, type FileRow } from "./file-groups";

const HEAD = "h-9 px-3 text-xs font-medium text-muted-foreground";
const CELL = "px-3 py-1.5 text-xs text-slate-600";
/** 처음에 펼쳐 두는 달의 수. 나머지는 접어 두고 건수만 보인다. */
const OPEN_MONTHS = 3;
const ALL = "ALL";

/** 모든 방에서 받은 파일을 업체와 받은 달로 모아 본다. 파일은 카톡에만 있어 이름을 누르면 그 대화로 간다. */
export const KatalkFilesTab = memo(function KatalkFilesTab({ query, onOpen }: { query: string; onOpen: (spot: ArchiveSpot) => void }) {
  const rooms = useArchiveRooms();
  const files = useArchiveFiles();
  const [owner, setOwner] = useState(ALL);
  const [kind, setKind] = useState<FileKind | typeof ALL>(ALL);
  const rows = useMemo(() => toFileRows(files.data?.files ?? [], rooms.data ?? []), [files.data, rooms.data]);

  if (rooms.isPending || files.isPending) return <div className="px-5"><LoadingRows /></div>;
  if ((rooms.isError && !rooms.data) || (files.isError && !files.data)) {
    return (
      <DataLoadError
        bordered={false}
        title="파일 목록을 불러오지 못했습니다."
        onRetry={() => void Promise.all([rooms.refetch(), files.refetch()])}
        retrying={rooms.isFetching || files.isFetching}
      />
    );
  }
  if (rows.length === 0) return <DataEmpty bordered={false} title="받은 파일 없음" />;

  const more = files.data?.more;
  const named = matchName(rows, query);
  const owners = countOwners(named);
  // 찾는 말이 바뀌어 고른 업체에 남은 파일이 없으면 전체를 보인다.
  const picked = owners.some(({ key }) => key === owner) ? owner : ALL;
  const owned = named.filter((row) => picked === ALL || row.owner.key === picked);
  const kinds = (Object.keys(FILE_KIND_LABELS) as FileKind[])
    .map((value) => ({ value, label: FILE_KIND_LABELS[value], count: owned.filter((row) => row.kind === value).length, capped: more }))
    .filter(({ count }) => count > 0);
  const shownKind = kinds.some(({ value }) => value === kind) ? kind : ALL;
  const shown = owned.filter((row) => shownKind === ALL || row.kind === shownKind);

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex w-64 shrink-0 flex-col border-r border-border">
        <ul aria-label="업체" className="min-h-0 flex-1 overflow-y-auto p-2 [scrollbar-gutter:stable]">
          {[{ key: ALL, name: "전체", type: null, count: named.length }, ...owners].map((item) => (
            <li key={item.key}>
              <button
                type="button"
                aria-current={item.key === picked || undefined}
                onClick={() => setOwner(item.key)}
                className={cn(
                  "flex h-9 w-full items-center gap-1.5 rounded-lg px-3 text-left text-xs",
                  item.key === picked ? "bg-primary/10" : "hover:bg-muted",
                  FOCUS_RING,
                )}
              >
                <span title={item.name} className={cn("truncate text-[13px] leading-4 font-semibold", item.key === picked ? "text-primary" : "text-foreground")}>
                  {item.name}
                </span>
                {item.type && <span className="shrink-0 text-muted-foreground">{KIND_LABELS[item.type]}</span>}
                <span className="ml-auto shrink-0 tabular-nums text-muted-foreground" title={more ? "최근 것만 셉니다" : undefined}>
                  {item.count.toLocaleString("ko-KR")}
                  {more && "+"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center border-b border-border px-3">
          <Pills label="파일 종류" value={shownKind} onChange={setKind} options={[{ value: ALL, label: "전체", count: owned.length, capped: more }, ...kinds]} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 [scrollbar-gutter:stable]">
          {shown.length === 0 ? (
            <DataEmpty bordered={false} title={more ? "최근 파일 중에는 없음" : "검색 결과 없음"} />
          ) : (
            <FileTable key={`${picked}/${shownKind}/${query}`} rows={shown} more={more} expanded={query !== ""} onOpen={onOpen} />
          )}
        </div>
      </div>
    </div>
  );
});

function FileTable({ rows, more, expanded, onOpen }: { rows: FileRow[]; more?: boolean; expanded: boolean; onOpen: (spot: ArchiveSpot) => void }) {
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const toggle = (month: string) =>
    setToggled((current) => {
      const next = new Set(current);
      if (!next.delete(month)) next.add(month);
      return next;
    });
  return (
    <Table className="min-w-[720px] table-fixed">
      <colgroup>
        <col />
        <col className="w-24" />
        <col className="w-56" />
        <col className="w-32" />
        <col className="w-32" />
      </colgroup>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className={HEAD}>파일 이름</TableHead>
          <TableHead className={HEAD}>종류</TableHead>
          <TableHead className={HEAD}>대화방</TableHead>
          <TableHead className={HEAD}>보낸 사람</TableHead>
          <TableHead className={cn(HEAD, "text-right")}>받은 날</TableHead>
        </TableRow>
      </TableHeader>
      {groupByMonth(rows).map(({ month, rows: monthRows }, index, months) => {
        // 다 싣지 못했으면 가장 오래된 달이 잘려 있다.
        const cut = more && index === months.length - 1;
        const open = (expanded || index < OPEN_MONTHS) !== toggled.has(month);
        return (
          <TableBody key={month}>
            <TableRow className="bg-muted hover:bg-muted">
              <TableCell colSpan={5} className="p-0">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => toggle(month)}
                  className={cn("flex h-8 w-full items-center gap-1.5 px-3 text-left text-xs text-slate-700 hover:bg-slate-200", FOCUS_RING)}
                >
                  <strong className="tabular-nums">{`${month.slice(0, 4)}년 ${Number(month.slice(5))}월`}</strong>
                  <span className="tabular-nums">{`${monthRows.length.toLocaleString("ko-KR")}${cut ? "+" : ""}개`}</span>
                  <ChevronDownIcon aria-hidden className={cn("ml-auto size-4 text-muted-foreground", open && "rotate-180")} />
                </button>
              </TableCell>
            </TableRow>
            {open &&
              monthRows.map((row) => (
                <TableRow key={`${row.recordId}/${row.name}`}>
                  <TableCell className={CELL}>
                    <button
                      type="button"
                      title={`${row.name}\n누르면 받은 대화로 갑니다`}
                      onClick={() => onOpen({ id: roomId(row), recordId: row.recordId })}
                      className={cn("block max-w-full truncate rounded-sm text-left text-[13px] leading-5 font-semibold text-foreground hover:text-primary hover:underline", FOCUS_RING)}
                    >
                      {row.name}
                    </button>
                  </TableCell>
                  <TableCell className={CELL}>{FILE_KIND_LABELS[row.kind]}</TableCell>
                  <TableCell className={CELL}>
                    <span title={row.room.name} className="block truncate">{row.room.name}</span>
                  </TableCell>
                  <TableCell className={CELL}>
                    <span title={row.sender ?? undefined} className="block truncate">{row.sender ?? "—"}</span>
                  </TableCell>
                  <TableCell className={cn(CELL, "text-right tabular-nums")}>
                    <span title={timeText(row.sentAt)}>{dateText(row.sentAt, "day")}</span>
                  </TableCell>
                </TableRow>
              ))}
          </TableBody>
        );
      })}
    </Table>
  );
}
