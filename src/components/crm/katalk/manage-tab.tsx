"use client";

import * as React from "react";
import { toast } from "@/lib/toast";
import { AlertTriangleIcon } from "lucide-react";
import { ConfirmActionDialog } from "@/components/crm/confirm-action-dialog";
import { Button } from "@/components/ui/button";
import { DataEmpty, DataLoadError } from "@/components/ui/empty";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { SearchableDropdown } from "@/components/crm/searchable-dropdown";
import { roomId } from "@/lib/kakao/archive-types";
import { ROOM_STATUS_LABELS } from "@/lib/kakao/room-status";
import { formatDate, formatNumber } from "@/lib/format";
import { SELECTED_TOGGLE } from "@/lib/selection-tone";
import { cn } from "@/lib/utils";
import { buildMappingOptions } from "./mapping-options";
import type { CampaignOption, CollectorType, ManageRoom, MappingOption, PartnerOption, SellerOption } from "./types";

const STALE_THRESHOLD_DAYS = 7;

function daysSince(dateStr: string | null): number | null {
  if (!dateStr) return null;
  const diffMs = Date.now() - new Date(dateStr).getTime();
  return diffMs / (1000 * 60 * 60 * 24);
}

const NO_VALUE = "—";
const ROOM_TYPE_LABELS: Record<string, string> = { GROUP: "그룹", OPEN: "오픈채팅", DIRECT: "1:1" };

const COLLECTOR_LABELS: Record<CollectorType, string> = {
  KATOK_AUTO: "자동",
  TXT_UPLOAD: "직접 업로드",
  EXCLUDED: NO_VALUE,
};

const STOP_STATUSES = ["ENDED", "EXCLUDED"] as const;
const STATUS_HINTS: Record<(typeof STOP_STATUSES)[number], string> = {
  ENDED: "거래가 끝난 방. 새 대화는 모으지 않고 지난 대화는 계속 봅니다",
  EXCLUDED: "업무와 상관없는 방. 모으지 않고 대화 탭에도 나오지 않습니다",
};
const FOLDER_PAUSED_HINT = "수집하는 카톡 폴더에서 빠져 멈춘 방. 폴더에 다시 넣으면 다시 모읍니다";
const COLLECTORS = ["KATOK_AUTO", "TXT_UPLOAD"] as const;

const FOCUS_RING = "outline-none focus-visible:ring-2 focus-visible:ring-focus-ring";
const HEAD = "h-9 px-3 text-xs font-medium text-muted-foreground";
const CELL = "px-3 py-1.5 text-xs text-slate-600";
// 이 표의 선택칸과 버튼은 높이·모서리·글자 크기가 모두 같다(높이 h-8, 모서리 rounded-lg 는 공용 부품 기본값).
const CONTROL = "h-8 py-0 text-xs";
const LOAD_ERROR = "방 목록을 불러오지 못했습니다.";
const COLUMNS = ["", "w-20", "w-56", "w-32", "w-20", "w-28", "w-20", "w-36"];
const SKELETON_ROWS = 6;

function Hint({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  );
}

const NONE_OPTION: MappingOption = {
  compositeValue: "__none__",
  kind: "PARTNER",
  entityId: "",
  label: "연결 안 함",
  searchableText: "",
};

export function KatalkManageTab() {
  const [rooms, setRooms] = React.useState<ManageRoom[]>([]);
  const [partners, setPartners] = React.useState<PartnerOption[]>([]);
  const [sellers, setSellers] = React.useState<SellerOption[]>([]);
  const [campaigns, setCampaigns] = React.useState<CampaignOption[]>([]);
  const [retrying, setRetrying] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [switching, setSwitching] = React.useState<{ room: ManageRoom; next: CollectorType } | null>(null);
  const [confirming, setConfirming] = React.useState(false);
  const [savingKeys, setSavingKeys] = React.useState<ReadonlySet<string>>(new Set());
  const latestLoad = React.useRef(0);

  // 다시 불러올 때는 표를 그대로 둔다. 누를 때마다 표가 사라지면 보던 자리를 잃는다.
  // 여러 방을 잇달아 누르면 먼저 보낸 조회가 늦게 올 수 있어 마지막 것만 쓴다.
  const loadRooms = React.useCallback(async (failMessage = LOAD_ERROR) => {
    const load = ++latestLoad.current;
    try {
      const res = await fetch("/api/chat-room-mappings/manage");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (load !== latestLoad.current) return;
      setRooms(data.rooms ?? []);
      setFailed(false);
    } catch {
      setFailed(true);
      toast.error(failMessage);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    loadRooms();
    fetch("/api/partners")
      .then((res) => res.json())
      .then((data) => setPartners(data.partners ?? []))
      .catch(() => setPartners([]));
    fetch("/api/sellers")
      .then((res) => res.json())
      .then((data) => setSellers(data.sellers ?? []))
      .catch(() => setSellers([]));
    fetch("/api/campaigns")
      .then((res) => res.json())
      .then((data) => setCampaigns(data.campaigns ?? []))
      .catch(() => setCampaigns([]));
  }, [loadRooms]);

  const mappingOptions = React.useMemo(
    () => buildMappingOptions(partners, sellers, campaigns),
    [partners, sellers, campaigns]
  );
  const optionsWithNone = React.useMemo(() => [NONE_OPTION, ...mappingOptions], [mappingOptions]);

  const patchRoom = React.useCallback(
    async (room: ManageRoom, patch: Record<string, unknown>) => {
      const key = roomId(room);
      setSavingKeys((keys) => new Set(keys).add(key));
      try {
        const res = await fetch("/api/chat-room-mappings/manage", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ source: room.source, roomKey: room.roomKey, ...patch }),
        });
        const data = await res.json();
        if (!res.ok) {
          toast.error(data.error ?? "저장에 실패했습니다.");
          return;
        }
        await loadRooms("저장했지만 목록을 새로 불러오지 못했습니다.");
      } catch {
        toast.error("저장 중 오류가 발생했습니다.");
      } finally {
        setSavingKeys((keys) => new Set([...keys].filter((other) => other !== key)));
      }
    },
    [loadRooms]
  );

  // 캠페인에 연결한 방은 셀러가 아니라 고른 캠페인을 보여 준다. 목록에 없는 캠페인이면 셀러로 보인다.
  const mappingValueOf = (room: ManageRoom) => {
    const campaign = `CAMPAIGN:${room.campaignId}`;
    if (room.campaignId && mappingOptions.some((opt) => opt.compositeValue === campaign)) return campaign;
    return room.entityType && room.entityId ? `${room.entityType}:${room.entityId}` : NONE_OPTION.compositeValue;
  };

  const changeMapping = (room: ManageRoom, value: string) => {
    if (value === "__none__") {
      patchRoom(room, { entityType: null, entityId: null, campaignId: null });
      return;
    }
    const option = mappingOptions.find((opt) => opt.compositeValue === value);
    if (!option) return;
    // 캠페인은 항상 특정 셀러에 속한다 — SELLER로 귀속 + campaignId 태깅.
    patchRoom(
      room,
      option.kind === "CAMPAIGN"
        ? { entityType: "SELLER", entityId: option.campaignSellerId ?? null, campaignId: option.entityId }
        : { entityType: option.kind, entityId: option.entityId, campaignId: null },
    );
  };

  if (failed && rooms.length === 0) {
    const retry = async () => {
      setRetrying(true);
      await loadRooms();
      setRetrying(false);
    };
    return <DataLoadError title={LOAD_ERROR} retrying={retrying} onRetry={() => void retry()} />;
  }
  if (!loading && rooms.length === 0) return <DataEmpty title="모으는 방이 없습니다" />;

  return (
    <>
      <Table className="min-w-[992px] table-fixed" aria-busy={loading}>
        <colgroup>
          {COLUMNS.map((width, index) => (
            <col key={index} className={width} />
          ))}
        </colgroup>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className={HEAD}>방 이름</TableHead>
            <TableHead className={HEAD}>방 형식</TableHead>
            <TableHead className={HEAD}>
              <Hint text="거래처·셀러·캠페인에 연결하면 그 방의 대화가 그 업체 기록으로 정리됩니다">
                <span tabIndex={0} className={cn("cursor-help rounded-sm underline decoration-dotted underline-offset-4", FOCUS_RING)}>
                  연결
                </span>
              </Hint>
            </TableHead>
            <TableHead className={HEAD}>수집 방법</TableHead>
            <TableHead className={cn(HEAD, "text-right")}>모은 대화</TableHead>
            <TableHead className={cn(HEAD, "text-right")}>마지막 갱신</TableHead>
            <TableHead className={cn(HEAD, "ps-6")}>상태</TableHead>
            <TableHead className={HEAD}>관리</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading &&
            Array.from({ length: SKELETON_ROWS }, (_, row) => (
              <TableRow key={row} className="hover:bg-transparent">
                {COLUMNS.map((_, column) => (
                  <TableCell key={column} className={CELL}>
                    <div className="flex h-8 items-center">
                      <Skeleton className="h-3 w-full" />
                    </div>
                  </TableCell>
                ))}
              </TableRow>
            ))}
          {rooms.map((room) => {
            const stopped = room.status !== "ACTIVE";
            const idleDays = daysSince(room.lastSyncedAt);
            const stale =
              !stopped && room.collectorType === "TXT_UPLOAD" && idleDays !== null && idleDays > STALE_THRESHOLD_DAYS;
            const isSaving = savingKeys.has(roomId(room));
            const name = room.roomName ?? room.roomKey;

            return (
              <TableRow key={roomId(room)} className={stopped ? "bg-muted/50" : stale ? "bg-status-caution-bg" : undefined}>
                <TableCell className={CELL}>
                  <span title={name} className={cn("block truncate text-[13px] leading-4 font-semibold", !stopped && "text-foreground")}>
                    {name}
                  </span>
                </TableCell>
                <TableCell className={CELL}>{ROOM_TYPE_LABELS[room.roomType ?? ""] ?? NO_VALUE}</TableCell>
                <TableCell className={CELL}>
                  <SearchableDropdown
                    ariaLabel={`${name} 연결`}
                    triggerClassName={cn(CONTROL, "[&>div]:block")}
                    items={optionsWithNone}
                    value={mappingValueOf(room)}
                    disabled={isSaving || !room.mapped}
                    getSearchableText={(opt) => opt.searchableText}
                    getLabel={(opt) => opt.label}
                    getValue={(opt) => opt.compositeValue}
                    placeholder="거래처/셀러/캠페인 검색"
                    emptyMessage="검색 결과 없음"
                    onValueChange={(value) => changeMapping(room, value)}
                  />
                </TableCell>
                <TableCell className={CELL}>
                  <Select
                    value={room.collectorType}
                    disabled={isSaving || !room.mapped || stopped}
                    onValueChange={(next) => {
                      setSwitching({ room, next: next as CollectorType });
                      setConfirming(true);
                    }}
                  >
                    <SelectTrigger aria-label={`${name} 수집 방법`} className={cn(CONTROL, "w-full border-border bg-background bg-clip-padding")}>
                      <SelectValue placeholder={NO_VALUE} />
                    </SelectTrigger>
                    <SelectContent position="popper" align="start">
                      {COLLECTORS.map((collector) => (
                        <SelectItem key={collector} value={collector} className="text-xs">
                          {COLLECTOR_LABELS[collector]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell className={cn(CELL, "text-right tabular-nums")}>
                  {room.messageCount === null ? NO_VALUE : `${formatNumber(room.messageCount)}건`}
                </TableCell>
                <TableCell className={cn(CELL, "text-right tabular-nums")}>
                  {stale ? (
                    <Hint text="7일 넘게 올린 대화가 없습니다. 최근 대화가 있으면 다시 올려 주세요">
                      <span
                        tabIndex={0}
                        className={cn("inline-flex cursor-help items-center gap-1 rounded-sm align-middle font-semibold text-status-caution-text", FOCUS_RING)}
                      >
                        <AlertTriangleIcon role="img" aria-label="7일 이상 미갱신" className="size-3.5" />
                        {formatDate(room.lastSyncedAt)}
                      </span>
                    </Hint>
                  ) : (
                    <span title={room.lastSyncedAt ? new Date(room.lastSyncedAt).toLocaleString("ko-KR") : undefined}>
                      {room.lastSyncedAt ? formatDate(room.lastSyncedAt) : NO_VALUE}
                    </span>
                  )}
                </TableCell>
                <TableCell className={cn(CELL, "ps-6", stopped && "font-semibold text-foreground")}>
                  {room.folderPaused ? (
                    <Hint text={FOLDER_PAUSED_HINT}>
                      <span tabIndex={0} className={cn("cursor-help rounded-sm underline decoration-dotted underline-offset-4", FOCUS_RING)}>
                        {ROOM_STATUS_LABELS[room.status]}
                      </span>
                    </Hint>
                  ) : (
                    ROOM_STATUS_LABELS[room.status]
                  )}
                </TableCell>
                <TableCell className={CELL}>
                  <div className="flex gap-1.5">
                    {STOP_STATUSES.map((status) => {
                      // 폴더에서 빠져 저절로 멈춘 방은 아직 누른 적이 없다. 누르면 폴더에 다시 넣어도 정지로 남는다.
                      const on = room.status === status && !room.folderPaused;
                      return (
                        <Hint
                          key={status}
                          text={on ? "다시 누르면 수집합니다" : STATUS_HINTS[status]}
                        >
                          <Button
                            variant="outline"
                            aria-pressed={on}
                            aria-label={`${name} ${ROOM_STATUS_LABELS[status]}`}
                            className={cn(
                              CONTROL,
                              "w-14 px-0",
                              on && cn(SELECTED_TOGGLE, "border-primary/30 hover:bg-primary/15 hover:text-primary"),
                            )}
                            disabled={isSaving || !room.mapped}
                            onClick={() => patchRoom(room, { status: on ? "ACTIVE" : status })}
                          >
                            {ROOM_STATUS_LABELS[status]}
                          </Button>
                        </Hint>
                      );
                    })}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {/* 자동으로 바꾼 방을 직원이 계속 올리면 두 번 모인다. 그래서 바꾸기 전에 묻는다. */}
      <ConfirmActionDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={switching?.next === "KATOK_AUTO" ? "자동 수집으로 바꿀까요?" : "직접 업로드로 바꿀까요?"}
        description={
          switching?.next === "KATOK_AUTO"
            ? "매일 아침 자동으로 모읍니다. 바꾼 뒤에도 대화를 직접 올리면 같은 대화가 두 번 쌓일 수 있습니다."
            : "자동 수집이 멈추고 대화를 직접 올려야 합니다."
        }
        confirmLabel="수집 방법 바꾸기"
        destructive={false}
        onConfirm={async () => {
          if (!switching) return;
          setConfirming(false);
          await patchRoom(switching.room, { collectorType: switching.next });
        }}
      />
    </>
  );
}
