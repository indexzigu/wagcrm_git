"use client";

import { useState, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { toast } from "@/lib/toast";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { CalendarOrphanCleanupDialog } from "@/components/crm/calendar-orphan-cleanup-dialog";
import { HelpTip } from "@/components/crm/help-tip";
import { StatusDot, type StatusTone } from "@/components/crm/status-dot";

type IntegrationStatus = {
  connected: boolean;
  status: "CONNECTED" | "DISCONNECTED" | "ERROR";
  accountEmail: string | null;
  rootFolderId?: string | null;
  lastError: string | null;
  /** 입금·출금(회계·정산) 이벤트가 가는 캘린더 ID — null 이면 primary 로 통합 */
  financeCalendarId?: string | null;
};

type SupabaseStats = {
  supabaseEstimatedBytes: number;
  supabaseLimitBytes: number;
};

type ServiceKey = "google-drive" | "google-calendar";

// 낱말 기준(2026-10-08, 설계 정본 docs/private/specs/2026-10-08-status-wording-proposal.md A14):
// 연동 목록은 항목마다 연결 여부가 곧 내용이라 정상도 보이되 **무채색 글자**로만, 손이 필요한
// 상태만 점 + 낱말이다. 색은 원시 emerald/rose 대신 상태 토큰(P8 가드레일 2).
const STATUS_META: Record<string, { label: string; tone: StatusTone | null; hint?: string }> = {
  CONNECTED: { label: "연동됨", tone: null },
  DISCONNECTED: { label: "해제됨", tone: "caution", hint: "연결이 끊겨 있습니다. 「다시 연결」을 누르면 구글 로그인 창이 열립니다." },
  ERROR: { label: "인증오류", tone: "urgent", hint: "구글 인증이 만료됐거나 거절됐습니다. 「다시 연결」로 한 번 더 승인해 주세요." },
};

function formatBytes(bytes: number) {
  if (bytes === 0) return "0B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${parseFloat((bytes / 1024 ** i).toFixed(2)).toLocaleString("ko-KR")}${units[i]}`;
}

/** 서비스 한 줄 — 이름(설명) · 상태 · 한 줄 값 · 조작. 문제가 있을 때만 아래에 사유 한 줄이 붙는다. */
function ServiceRow({
  name,
  help,
  status,
  detail,
  error,
  actions,
}: {
  name: string;
  help: string;
  status: ReactNode;
  detail: ReactNode;
  error?: string | null;
  actions?: ReactNode;
}) {
  return (
    <li className="px-5 py-2.5">
      <div className="grid min-h-8 grid-cols-[150px_84px_minmax(0,1fr)_auto] items-center gap-3 text-xs">
        <span className="flex items-center gap-0.5 font-semibold text-foreground">
          {name}
          <HelpTip label={name} text={help} />
        </span>
        <span>{status}</span>
        <div className="min-w-0 text-muted-foreground">{detail}</div>
        <div className="flex items-center gap-1.5">{actions}</div>
      </div>
      {error ? (
        <p role="status" className="mt-1 line-clamp-2 break-all text-xs text-status-urgent-text" title={error}>
          마지막 오류: {error}
        </p>
      ) : null}
    </li>
  );
}

function StatusCell({ status }: { status: string }) {
  const meta = STATUS_META[status];
  if (!meta) return <span className="font-medium text-muted-foreground">확인필요</span>;
  return meta.tone ? (
    <StatusDot tone={meta.tone} label={meta.label} hint={meta.hint} />
  ) : (
    <span className="font-medium text-muted-foreground">{meta.label}</span>
  );
}

export function IntegrationsDiagnostic({
  initialDriveStatus,
  initialCalendarStatus,
  supabaseStats,
}: {
  initialDriveStatus: IntegrationStatus;
  initialCalendarStatus: IntegrationStatus;
  supabaseStats: SupabaseStats;
}) {
  const [drive, setDrive] = useState<IntegrationStatus>(initialDriveStatus);
  const [calendar, setCalendar] = useState<IntegrationStatus>(initialCalendarStatus);
  const [checking, setChecking] = useState<ServiceKey | null>(null);
  const [connecting, setConnecting] = useState<ServiceKey | null>(null);
  const [lastCheck, setLastCheck] = useState<Partial<Record<ServiceKey, string>>>({});

  const [financeDialogOpen, setFinanceDialogOpen] = useState(false);
  const [financeCalendarInput, setFinanceCalendarInput] = useState(
    initialCalendarStatus.financeCalendarId ?? "",
  );
  const [financeCalendarSaving, setFinanceCalendarSaving] = useState(false);

  async function saveFinanceCalendarId() {
    setFinanceCalendarSaving(true);
    try {
      const response = await fetch("/api/integrations/google-calendar/status", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ financeCalendarId: financeCalendarInput.trim() || null }),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(data.error ?? "회계·정산 캘린더 저장에 실패했습니다.");
        return;
      }
      setCalendar(data as IntegrationStatus);
      setFinanceCalendarInput((data as IntegrationStatus).financeCalendarId ?? "");
      setFinanceDialogOpen(false);
      toast.success(
        (data as IntegrationStatus).financeCalendarId
          ? "회계·정산 캘린더를 저장했습니다. 캘린더에서 「동기화」를 한 번 누르면 기존 입금·출금 일정이 새 캘린더로 이동합니다."
          : "회계·정산 캘린더 분리를 해제했습니다. 다음 동기화부터 모든 일정이 기본 캘린더로 갑니다.",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "회계·정산 캘린더 저장에 실패했습니다.");
    } finally {
      setFinanceCalendarSaving(false);
    }
  }

  async function checkConnection(service: ServiceKey) {
    const setStatus = service === "google-drive" ? setDrive : setCalendar;
    setChecking(service);
    try {
      const response = await fetch(`/api/integrations/${service}/test`, { method: "POST" });
      if (!response.ok) throw new Error(`연결을 확인하지 못했습니다(응답 ${response.status}).`);
      setStatus((await response.json()) as IntegrationStatus);
      setLastCheck((prev) => ({
        ...prev,
        [service]: new Date().toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }),
      }));
    } catch (err) {
      setStatus((prev) => ({
        ...prev,
        status: "ERROR",
        lastError: err instanceof Error ? err.message : String(err),
      }));
    } finally {
      setChecking(null);
    }
  }

  async function reconnect(service: ServiceKey) {
    setConnecting(service);
    try {
      const response = await fetch(`/api/integrations/${service}/connect`, { method: "POST" });
      const data = await response.json();
      if (!response.ok || !data.authUrl) throw new Error(`POST /api/integrations/${service}/connect ${response.status}`);
      window.location.href = data.authUrl;
    } catch (err) {
      console.error("[integrations] 구글 연결 시작 실패:", err);
      toast.error("구글 로그인 창을 열지 못했습니다. 잠시 후 다시 시도해 주세요.");
      setConnecting(null);
    }
  }

  const serviceActions = (service: ServiceKey, name: string, connected: boolean, extraItems?: ReactNode) => (
    <>
      {connected ? null : (
        <Button variant="outline" onClick={() => void reconnect(service)} disabled={connecting !== null}>
          다시 연결
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={`${name} 더 보기`}>
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem disabled={checking !== null} onSelect={() => void checkConnection(service)}>
            연결 확인
          </DropdownMenuItem>
          {connected ? (
            <DropdownMenuItem disabled={connecting !== null} onSelect={() => void reconnect(service)}>
              다시 연결
            </DropdownMenuItem>
          ) : null}
          {extraItems}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );

  const connectionDetail = (service: ServiceKey, status: IntegrationStatus, extra?: string) => {
    if (checking === service) return <span>연결 확인 중...</span>;
    const parts = [
      status.accountEmail,
      extra,
      lastCheck[service] ? `${lastCheck[service]} 확인` : null,
    ].filter(Boolean);
    const text = parts.join(" · ");
    return (
      <p className="truncate" title={text}>
        {text}
      </p>
    );
  };

  const usedRatio = supabaseStats.supabaseEstimatedBytes / supabaseStats.supabaseLimitBytes;

  return (
    <>
      <Card className="gap-0 overflow-hidden p-0 rounded-2xl border border-border bg-card shadow-soft-sm">
        <CardHeader className="border-b border-border px-5 py-3.5">
          <h1 className="text-sm font-semibold text-foreground">외부 연동</h1>
        </CardHeader>
        <CardContent className="p-0">
          <ul className="divide-y divide-border">
            <ServiceRow
              name="구글 드라이브"
              help={`셀러와 브랜드에 보내는 큰 자료 파일을 보관합니다.${drive.rootFolderId ? `\n저장 폴더 ID: ${drive.rootFolderId}` : ""}`}
              status={<StatusCell status={drive.status} />}
              detail={connectionDetail("google-drive", drive)}
              error={drive.lastError}
              actions={serviceActions("google-drive", "구글 드라이브", drive.status === "CONNECTED")}
            />
            {/* 잔재 정리는 상시 쓰는 기능이 아니라 유지보수다 — 매일 쓰는 /calendar
                주 액션 옆이 아니라 이 화면의 ⋯ 메뉴가 집이다(오너 지적 2026-07-31). */}
            <CalendarOrphanCleanupDialog>
              {({ scan, scanning }) => (
                <ServiceRow
                  name="구글 캘린더"
                  help="캠페인 일정과 입금·출금 예정일을 구글 캘린더에 자동으로 올립니다."
                  status={<StatusCell status={calendar.status} />}
                  detail={
                    scanning ? (
                      <span>잔재 일정 찾는 중...</span>
                    ) : (
                      connectionDetail(
                        "google-calendar",
                        calendar,
                        calendar.financeCalendarId ? "입금·출금은 별도 캘린더" : "모든 일정을 기본 캘린더에",
                      )
                    )
                  }
                  error={calendar.lastError}
                  actions={serviceActions(
                    "google-calendar",
                    "구글 캘린더",
                    calendar.status === "CONNECTED",
                    <>
                      <DropdownMenuItem disabled={scanning} onSelect={scan}>
                        잔재 일정 정리
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => {
                          setFinanceCalendarInput(calendar.financeCalendarId ?? "");
                          setFinanceDialogOpen(true);
                        }}
                      >
                        입금·출금 캘린더 지정
                      </DropdownMenuItem>
                    </>,
                  )}
                />
              )}
            </CalendarOrphanCleanupDialog>
            <ServiceRow
              name="파일 저장 공간"
              help="작은 파일을 보관하는 기본 저장 공간입니다. 큰 파일은 구글 드라이브로 자동으로 옮깁니다. 사용량은 추정치입니다."
              status={
                usedRatio >= 0.8 ? (
                  <StatusDot tone={usedRatio >= 1 ? "urgent" : "caution"} label={usedRatio >= 1 ? "초과" : "부족"} />
                ) : (
                  <span className="font-medium text-muted-foreground">정상</span>
                )
              }
              detail={
                <div className="flex items-center gap-3">
                  {/* 게이지 — 트랙(slate-300)은 남은 여유라 보여야 하고 채움은 중립 네이비다(오너 결정 2026-10-06). */}
                  <div className="h-2 w-32 shrink-0 overflow-hidden rounded-full bg-slate-300">
                    <div
                      className="h-2 w-full origin-left rounded-full bg-primary transition-transform duration-500 motion-reduce:transition-none"
                      style={{ transform: `scaleX(${Math.min(1, usedRatio)})` }}
                    />
                  </div>
                  <span className="truncate tabular-nums">
                    {formatBytes(supabaseStats.supabaseLimitBytes)} 중 {formatBytes(supabaseStats.supabaseEstimatedBytes)} 사용
                  </span>
                </div>
              }
            />
          </ul>
        </CardContent>
      </Card>

      {/* 입금·출금 캘린더 분리(2026-08-25) — 입금·출금 일정만 이 캘린더로 간다. 비우면 전부 기본 캘린더.
          이미 올라간 일정은 저장만으로 옮겨지지 않고 다음 동기화 때 옮겨진다. */}
      <Dialog open={financeDialogOpen} onOpenChange={(open) => !financeCalendarSaving && setFinanceDialogOpen(open)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>입금·출금 캘린더 지정</DialogTitle>
            <DialogDescription>비워 두면 모든 일정이 기본 캘린더로 갑니다.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <span className="flex items-center gap-0.5 text-xs font-semibold text-foreground">
              <label htmlFor="finance-calendar-id">캘린더 ID</label>
              <HelpTip
                label="캘린더 ID"
                text="구글 캘린더 설정에서 해당 캘린더를 고른 뒤 「캘린더 통합」에 있는 캘린더 ID를 복사합니다. 저장한 뒤 캘린더 화면에서 동기화를 한 번 누르면 기존 일정도 옮겨집니다."
              />
            </span>
            <Input
              id="finance-calendar-id"
              value={financeCalendarInput}
              onChange={(e) => setFinanceCalendarInput(e.target.value)}
              placeholder="예: c8e…@group.calendar.google.com"
              disabled={financeCalendarSaving}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFinanceDialogOpen(false)} disabled={financeCalendarSaving}>
              취소
            </Button>
            <Button
              onClick={saveFinanceCalendarId}
              disabled={
                financeCalendarSaving || financeCalendarInput.trim() === (calendar.financeCalendarId ?? "")
              }
            >
              {financeCalendarSaving ? "저장 중..." : "저장"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
