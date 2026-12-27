"use client";

import * as React from "react";
import { toast } from "@/lib/toast";
import { AlertTriangleIcon } from "lucide-react";
import { ConfirmActionDialog } from "@/components/crm/confirm-action-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { ROOM_STATUS_LABELS, type RoomStatus } from "@/lib/kakao/room-status";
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

const ROOM_TYPE_LABELS: Record<string, string> = { GROUP: "그룹", OPEN: "오픈채팅", DIRECT: "1:1" };

const COLLECTOR_LABELS: Record<CollectorType, string> = {
  KATOK_AUTO: "자동",
  TXT_UPLOAD: "직접 업로드",
  EXCLUDED: "-",
};

const STATUS_HINTS: Record<RoomStatus, string> = {
  ACTIVE: "매일 아침 새 대화를 모읍니다",
  ENDED: "거래가 끝난 방. 새 대화는 모으지 않고 지난 대화는 계속 봅니다",
  EXCLUDED: "업무와 상관없는 방. 모으지 않고 대화 탭에도 나오지 않습니다",
};
const FOLDER_PAUSED_HINT = "수집하는 카톡 폴더에서 빠져 멈춘 방. 폴더에 다시 넣으면 다시 모읍니다";
const STOP_STATUSES = ["ENDED", "EXCLUDED"] as const;

const FOCUS_RING = "outline-none focus-visible:ring-2 focus-visible:ring-focus-ring";
const HEAD = "h-9 px-3 text-xs font-medium text-muted-foreground";
const CELL = "px-3 py-1.5 text-xs text-slate-600";
const ACTION = "h-7 px-0 text-xs";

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
  const [loading, setLoading] = React.useState(true);
  const [switching, setSwitching] = React.useState<ManageRoom | null>(null);
  const [confirming, setConfirming] = React.useState(false);
  const [savingKeys, setSavingKeys] = React.useState<ReadonlySet<string>>(new Set());
  const latestLoad = React.useRef(0);

  // 다시 불러올 때는 표를 그대로 둔다. 누를 때마다 표가 사라지면 보던 자리를 잃는다.
  // 여러 방을 잇달아 누르면 먼저 보낸 조회가 늦게 올 수 있어 마지막 것만 쓴다.
  const loadRooms = React.useCallback(async () => {
    const load = ++latestLoad.current;
    try {
      const res = await fetch("/api/chat-room-mappings/manage");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (load === latestLoad.current) setRooms(data.rooms ?? []);
    } catch {
      toast.error("방 목록을 불러오지 못했습니다.");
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
    async (room: ManageRoom, patch: Record<string, unknown>, done = "저장되었습니다.") => {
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
        toast.success(done);
        await loadRooms();
      } catch {
        toast.error("저장 중 오류가 발생했습니다.");
      } finally {
        setSavingKeys((keys) => new Set([...keys].filter((other) => other !== key)));
      }
    },
    [loadRooms]
  );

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

  if (loading) return <p className="p-6 text-sm text-muted-foreground">불러오는 중...</p>;
  if (rooms.length === 0) return <p className="p-6 text-sm text-muted-foreground">등록된 방 없음</p>;

  const nextCollector: CollectorType = switching?.collectorType === "KATOK_AUTO" ? "TXT_UPLOAD" : "KATOK_AUTO";

  return (
    <>
      <Table className="min-w-[1000px] table-fixed">
        <colgroup>
          <col />
          <col className="w-56" />
          <col className="w-24" />
          <col className="w-24" />
          <col className="w-28" />
          <col className="w-20" />
          <col className="w-52" />
        </colgroup>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className={HEAD}>방 이름</TableHead>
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
            <TableHead className={cn(HEAD, "text-center")}>상태</TableHead>
            <TableHead className={cn(HEAD, "text-center")}>관리</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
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
                  <div className="flex items-center gap-2">
                    <span title={name} className={cn("truncate text-[13px] font-semibold", stopped ? "text-slate-600" : "text-foreground")}>
                      {name}
                    </span>
                    {room.roomType && <span className="shrink-0 text-muted-foreground">{ROOM_TYPE_LABELS[room.roomType]}</span>}
                  </div>
                </TableCell>
                <TableCell className={CELL}>
                  {room.mapped ? (
                    <div className="[&>button]:h-8 [&>button]:py-0 [&>button]:text-xs">
                      <SearchableDropdown
                        items={optionsWithNone}
                        value={room.entityType && room.entityId ? `${room.entityType}:${room.entityId}` : "__none__"}
                        disabled={isSaving}
                        getSearchableText={(opt) => opt.searchableText}
                        getLabel={(opt) => opt.label}
                        getValue={(opt) => opt.compositeValue}
                        placeholder="거래처/셀러/캠페인 검색"
                        emptyMessage="검색 결과 없음"
                        onValueChange={(value) => changeMapping(room, value)}
                      />
                    </div>
                  ) : (
                    <span className="px-2.5 text-muted-foreground">연결 안 함</span>
                  )}
                </TableCell>
                <TableCell className={CELL}>{COLLECTOR_LABELS[room.collectorType]}</TableCell>
                <TableCell className={cn(CELL, "text-right tabular-nums")}>
                  {room.messageCount === null ? "-" : `${formatNumber(room.messageCount)}건`}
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
                      {formatDate(room.lastSyncedAt)}
                    </span>
                  )}
                </TableCell>
                <TableCell className={cn(CELL, "text-center")}>
                  <Hint text={room.folderPaused ? FOLDER_PAUSED_HINT : STATUS_HINTS[room.status]}>
                    <Badge tabIndex={0} variant={stopped ? "outline" : "status-active"}>{ROOM_STATUS_LABELS[room.status]}</Badge>
                  </Hint>
                </TableCell>
                <TableCell className={CELL}>
                  <div className="flex justify-center gap-1.5">
                    <Button
                      variant="outline"
                      className={cn(ACTION, "w-20")}
                      disabled={isSaving || !room.mapped || stopped}
                      onClick={() => {
                        setSwitching(room);
                        setConfirming(true);
                      }}
                    >
                      방법 바꾸기
                    </Button>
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
                            className={cn(
                              ACTION,
                              "w-12",
                              on && cn(SELECTED_TOGGLE, "border-primary/30 hover:bg-primary/15 hover:text-primary"),
                            )}
                            disabled={isSaving || !room.mapped}
                            onClick={() => {
                              const next = on ? "ACTIVE" : status;
                              patchRoom(room, { status: next }, `「${ROOM_STATUS_LABELS[next]}」 상태로 바꿨습니다.`);
                            }}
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
        title={`「${COLLECTOR_LABELS[nextCollector]}」 수집으로 바꿀까요?`}
        description={
          nextCollector === "KATOK_AUTO"
            ? "매일 아침 자동으로 모읍니다. 바꾼 뒤에도 대화를 직접 올리면 같은 대화가 두 번 쌓일 수 있습니다."
            : "자동 수집이 멈추고, 업로드 탭에서 대화를 직접 올려야 합니다."
        }
        confirmLabel="방법 바꾸기"
        destructive={false}
        onConfirm={async () => {
          if (!switching) return;
          setConfirming(false);
          await patchRoom(switching, { collectorType: nextCollector });
        }}
      />
    </>
  );
}
