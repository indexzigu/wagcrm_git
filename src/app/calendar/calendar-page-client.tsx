"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useUserRole } from "@/hooks/use-user-role";
import { toast } from "@/lib/toast";
import { z } from "zod";
import {
  ChevronLeft,
  ChevronRight,
  CloudDownload,
  CloudUpload,
  Loader2,
  Plus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { CrmShell } from "@/components/crm/crm-shell";
import { DataLoadError } from "@/components/ui/empty";
import { CalendarView, type CalendarCampaign } from "@/components/crm/calendar-view";
import type { IcloudFinanceEvent } from "@/lib/icloud-finance-schedule";
import {
  CalendarFilterBar,
  type CalendarSellerOption,
} from "@/components/crm/calendar-filter-bar";
import { DraftCampaignDialog } from "@/components/crm/draft-campaign-dialog";
import { ScheduleGapSummaryStrip } from "@/components/crm/schedule-gap-summary-strip";
import type { CampaignStatus } from "@/lib/crm-types";
import type { DraftCampaignResult } from "@/lib/mobile-draft-campaign";
import type { ScheduleGapBriefing } from "@/lib/schedule-gap-briefing";
import { formatInboundScanToast } from "@/lib/calendar-inbound/scan-toast";
import type { ScanSummary } from "@/lib/calendar-inbound/scan";
import { CAMPAIGN_STATUSES } from "@/lib/campaign-status";

const calendarCampaignSchema = z.object({
  id: z.string(),
  dealName: z.string(),
  sellerName: z.string(),
  sellerId: z.string(),
  // CG-3: 같은 그룹 멤버는 CalendarView가 그룹 바 1개로 병합한다.
  groupId: z.string().nullable().optional(),
  roundNumber: z.number().nullable().optional(),
  startDate: z.string(),
  endDate: z.string(),
  status: z.enum(CAMPAIGN_STATUSES),
  // 자금 마커/상세 팝오버 — API(getCalendarMonthCampaigns)는 이미 반환 중이나
  // 과거 스키마가 선언하지 않아 .parse()가 조용히 걷어냈다(그래서 도트가 안 보임).
  // ⚠️ **같은 함정이 신규 필드에도 그대로 적용된다** — 여기 선언하지 않으면 API 가
  // 보내도 파서가 걷어내고, 화면은 "채널 미상"으로 접혀 자사몰 공급사 지급 마커가
  // 조용히 사라진다. 필드를 늘릴 때 이 스키마를 반드시 함께 늘린다.
  salesChannel: z.string().nullable().optional(),
  expectedDepositDate: z.string().nullable().optional(),
  expectedPayoutDate: z.string().nullable().optional(),
  expectedSupplierPayoutDate: z.string().nullable().optional(),
  // 완료된 칸이 서는 **실제로 오간 날**(`resolveMoneySlotEffectiveDate`). 위 경고가 그대로
  // 걸린다 — 여기 없으면 파서가 걷어내고 완료 건이 예정일에 그대로 남는다.
  depositReceivedAt: z.string().nullable().optional(),
  payoutCompletedAt: z.string().nullable().optional(),
  supplierPayoutCompletedAt: z.string().nullable().optional(),
  // ⚠️ 금액 필드에는 `.optional()` 을 붙이지 않는다 — 금액이 빠지면 화면이 조용히
  // 「미정」이 되는데 크래시가 없어 아무도 모른다(그 상태로 오래 방치된 전례가 이 필드의
  // 이력이다). 파서가 여기서 막아 API 와 화면이 갈리는 것을 즉시 드러낸다.
  // 값을 모르면 `null`.
  settlementSales: z.number().nullable(),
  actualSales: z.number().nullable(),
  sellerExpense: z.number().nullable(),
  actualPayoutAmount: z.number().nullable(),
  // 공급사 지급 칸의 근거(수기 물품대금, T-057). ⚠️ `0` 은 「합산 이관」 마커라
  // **null 로 접지 말 것** — 파서가 둘을 구분해 넘겨야 게이트 문구가 갈린다.
  settlementGoodsCost: z.number().nullable(),
  isDepositReceived: z.boolean().optional(),
  isPayoutCompleted: z.boolean().optional(),
  isSupplierPayoutCompleted: z.boolean().optional(),
});

const financeEventSchema = z.object({
  id: z.string(),
  date: z.string(),
  endDate: z.string(),
  title: z.string(),
  description: z.string().nullable(),
});

const calendarResponseSchema = z.object({
  campaigns: z.array(calendarCampaignSchema),
  financeEvents: z.array(financeEventSchema).optional().default([]),
});

function currentMonthStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function todayYmd(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function shiftMonth(month: string, delta: number): string {
  const [year, m] = month.split("-").map(Number);
  const d = new Date(year, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function formatMonthLabel(month: string): string {
  const [year, m] = month.split("-").map(Number);
  return `${year}년 ${m}월`;
}

export function CalendarPageClient({
  briefing,
}: {
  /** 매출 공백 브리핑(서버 스냅샷) — 요약 스트립 + 그리드 틴트. */
  briefing?: ScheduleGapBriefing;
}) {
  const router = useRouter();
  const [month, setMonth] = useState<string>(currentMonthStr);
  const [campaigns, setCampaigns] = useState<CalendarCampaign[]>([]);
  const [financeEvents, setFinanceEvents] = useState<IcloudFinanceEvent[]>([]);
  const [loading, setLoading] = useState(false);
  // 조회 실패는 「이 달에 캠페인이 없다」와 다른 상태다 — 빈 달력으로 그리면 일정이 빈 것으로
  // 오판한다(interfaces 점검 #9). 재조회 중에도 안내를 유지해야 「다시 불러오기」가 제자리에서
  // 돌다가 성공 시에만 사라진다 — 그래서 조회 시작에서 끄지 않고 결과에서만 바꾼다.
  const [loadError, setLoadError] = useState(false);
  // 결과(성공·실패)가 화면에 반영된 달. 조회는 첫 화면이 그려진 **뒤** effect 에서 시작하므로
  // `loading` 만 보면 그 사이가 「조회 중 아님 + 0건」이 되어 자료가 오기도 전에 「캠페인 없음」이라고
  // 말한다. 보고 있는 달의 결과가 왔는지를 렌더 중에 판정해 첫 화면·달 이동 모두에서 막는다.
  const [settledMonth, setSettledMonth] = useState<string | null>(null);
  const monthPending = settledMonth !== month;
  const latestLoadRequestRef = useRef(0);
  const [syncing, setSyncing] = useState(false);
  // 결과가 결재함 기안이라 「캘린더에서 가져오기」는 관리자만 쓴다.
  const isOperator = useUserRole() === "operator";
  const [importing, setImporting] = useState(false);

  // 예비 일정 생성 다이얼로그 — 날짜 셀/헤더 어포던스에서 진입, 클릭일 프리필.
  const [draftOpen, setDraftOpen] = useState(false);
  const [draftYmd, setDraftYmd] = useState<string>(todayYmd);

  // 필터(null = 전체). 월 이동에도 유지 — 페이지 소유 state라 loadCampaigns와 독립.
  const [selectedSellerIds, setSelectedSellerIds] = useState<Set<string> | null>(null);
  const [selectedStatuses, setSelectedStatuses] = useState<Set<CampaignStatus> | null>(null);

  const sellersInMonth = useMemo<CalendarSellerOption[]>(() => {
    const map = new Map<string, CalendarSellerOption>();
    for (const c of campaigns) {
      const entry = map.get(c.sellerId) ?? { id: c.sellerId, name: c.sellerName, count: 0 };
      entry.count += 1;
      map.set(c.sellerId, entry);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "ko"));
  }, [campaigns]);

  const filteredCampaigns = useMemo(
    () =>
      campaigns.filter(
        (c) =>
          (!selectedSellerIds || selectedSellerIds.has(c.sellerId)) &&
          (!selectedStatuses || selectedStatuses.has(c.status)),
      ),
    [campaigns, selectedSellerIds, selectedStatuses],
  );

  const hasActiveFilters = selectedSellerIds !== null || selectedStatuses !== null;

  function toggleSeller(id: string) {
    setSelectedSellerIds((prev) => {
      const next = new Set(prev ?? []);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next.size === 0 ? null : next; // 마지막 해제 = "전체" 복귀(0건 필터 아님)
    });
  }

  function toggleStatus(status: CampaignStatus) {
    setSelectedStatuses((prev) => {
      const next = new Set(prev ?? []);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      return next.size === 0 ? null : next;
    });
  }

  function resetFilters() {
    setSelectedSellerIds(null);
    setSelectedStatuses(null);
  }

  function openDraftDialog(ymd: string) {
    setDraftYmd(ymd);
    setDraftOpen(true);
  }

  function handleDraftCreated(draft: DraftCampaignResult) {
    const draftMonth = draft.startDate.slice(0, 7);
    if (draftMonth !== month) {
      // 다른 달에 만들었으면 그 달로 이동 — effect가 새 캠페인 포함 재로드.
      setMonth(draftMonth);
    } else {
      void loadCampaigns(month);
    }
    // 공백 스트립/틴트는 서버 스냅샷 — 공백을 메우는 행위가 이 기능의 목적이므로
    // 생성 즉시 서버 컴포넌트를 재실행해 브리핑을 갱신한다.
    router.refresh();
  }

  const loadCampaigns = useCallback(async (targetMonth: string) => {
    // 달을 빠르게 넘기면 옛 달의 응답이 늦게 올 수 있다 — 마지막 요청만 화면에 반영한다
    // (옛 달의 실패가 지금 달 위에 「불러오지 못했습니다」를 띄우지 않게).
    const requestId = ++latestLoadRequestRef.current;
    const isStale = () => requestId !== latestLoadRequestRef.current;
    setLoading(true);
    try {
      const res = await fetch(`/api/campaigns/calendar?month=${targetMonth}`);
      if (!res.ok) throw new Error(`캘린더 데이터를 불러오지 못했습니다 (${res.status})`);
      const data = calendarResponseSchema.parse(await res.json());
      if (isStale()) return;
      setCampaigns(data.campaigns);
      setFinanceEvents(data.financeEvents);
      setLoadError(false);
    } catch (error) {
      if (isStale()) return;
      // 토스트 대신 달력 위 제자리 안내로 알린다(아래 `DataLoadError`) — 달을 넘길 때마다
      // 실패하면 닫을 때까지 남는 오류 토스트가 쌓인다.
      console.error("[calendar] 캠페인 로드 실패:", error);
      setCampaigns([]);
      setFinanceEvents([]);
      setLoadError(true);
    } finally {
      if (!isStale()) {
        setLoading(false);
        setSettledMonth(targetMonth);
      }
    }
  }, []);

  useEffect(() => {
    void loadCampaigns(month);
  }, [month, loadCampaigns]);

  async function handleFullSync() {
    setSyncing(true);
    try {
      const res = await fetch("/api/integrations/google-calendar/sync", {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(data.message ?? "구글 캘린더 동기화가 완료되었습니다.");
      } else if (res.status === 401) {
        toast.error(
          data.error ?? "구글 캘린더가 연결되어 있지 않습니다. 설정 > 외부 연동 진단에서 연동하세요.",
        );
      } else {
        toast.error(data.error ?? "동기화에 실패했습니다.");
      }
    } catch (error) {
      console.error("[calendar] 전체 동기화 실패:", error);
      toast.error(error instanceof Error ? error.message : "동기화 요청에 실패했습니다.");
    } finally {
      setSyncing(false);
    }
  }

  /**
   * [캘린더수집] 「캘린더에서 가져오기」 — 30분 수집을 기다리지 않고 지금 한 회차를 돈다. 결과는 결재함 기안이라
   * 달력은 다시 불러오지 않는다(승인 전에는 캠페인이 바뀌지 않는다). 토스트는 이 버튼 하나가 소유한다.
   */
  async function handleInboundScan() {
    setImporting(true);
    try {
      const res = await fetch("/api/integrations/google-calendar/inbound-scan", { method: "POST" });
      // 프록시 시간 초과 같은 HTML 오류 본문이면 파싱 예외 문구 대신 아래 기본 문구가 뜨게 빈 객체로 둔다.
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const { message, tone, openApprovals } = formatInboundScanToast(data as ScanSummary);
        // 기안을 올렸으면 토스트에서 바로 결재함으로 간다.
        const options = openApprovals
          ? { action: { label: "결재함 열기", onClick: () => router.push("/approvals") } }
          : undefined;
        if (tone === "info") toast.info(message);
        else if (tone === "warning") toast.warning(message, options);
        else toast.success(message, options);
      } else if (res.status === 401) {
        toast.error(
          data.error ?? "구글 캘린더가 연결되어 있지 않습니다. 설정 > 외부 연동 진단에서 연동하세요.",
        );
      } else {
        toast.error(data.error ?? "캘린더 일정을 가져오지 못했습니다.");
      }
    } catch (error) {
      console.error("[calendar] 캘린더에서 가져오기 실패:", error);
      toast.error(error instanceof Error ? error.message : "가져오기 요청에 실패했습니다.");
    } finally {
      setImporting(false);
    }
  }

  return (
    // 페이지 머리(제목·설명)는 두지 않는다(오너 방침 2026-10-21) — 동기화 버튼은 필터 줄 오른쪽 끝에.
    <CrmShell>
    <div className="mx-auto w-full max-w-6xl space-y-5 px-4 py-6 sm:px-6">
      {/* 매출 공백 요약 스트립 (오늘부터 롤링 — 월 이동 무관) */}
      {briefing && (
        <ScheduleGapSummaryStrip briefing={briefing} onJumpToMonth={setMonth} />
      )}

      {/* 월 네비게이션 */}
      <div className="flex items-center justify-between rounded-xl border border-border bg-card px-3 py-2">
        <Button
          variant="ghost"
          size="sm"
          className="h-8 gap-1 px-2 text-xs"
          onClick={() => setMonth((prev) => shiftMonth(prev, -1))}
        >
          <ChevronLeft className="size-4" />
          이전
        </Button>
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
            {formatMonthLabel(month)}
          </span>
          {(loading || monthPending) && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
          {month !== currentMonthStr() && (
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2 text-[11px]"
              onClick={() => setMonth(currentMonthStr())}
            >
              오늘
            </Button>
          )}
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 gap-1 px-2 text-xs"
          onClick={() => setMonth((prev) => shiftMonth(prev, 1))}
        >
          다음
          <ChevronRight className="size-4" />
        </Button>
      </div>

      {/* 필터 바 + 예비 일정 생성(키보드 접근 베이스라인 — 셀 hover 어포던스와 병행) + 구글 캘린더 전체 동기화 + 캘린더에서 가져오기 */}
      <div className="flex flex-wrap items-center gap-2">
        <CalendarFilterBar
          sellers={sellersInMonth}
          selectedSellerIds={selectedSellerIds}
          onSellerToggle={toggleSeller}
          selectedStatuses={selectedStatuses}
          onStatusToggle={toggleStatus}
          hasActiveFilters={hasActiveFilters}
          onReset={resetFilters}
        />
        <Button
          variant="outline"
          size="sm"
          onClick={handleFullSync}
          disabled={syncing}
          className="ml-auto h-9 gap-1.5 rounded-lg px-3.5 text-xs"
        >
          {syncing ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin" />
          ) : (
            <CloudUpload className="size-3.5 shrink-0" />
          )}
          {syncing ? "동기화 중..." : "구글 캘린더 전체 동기화"}
        </Button>
        {/* [캘린더수집] 반대 방향(캘린더 → CRM). 결과는 결재함 기안이고 승인 전에는 아무것도 바뀌지 않는다 —
            그 사실을 설명창으로 단다(마우스·키보드 포커스 둘 다로 열림). */}
        {!isOperator && (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleInboundScan}
                  disabled={importing}
                  className="h-9 gap-1.5 rounded-lg px-3.5 text-xs"
                >
                  {importing ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin" />
                  ) : (
                    <CloudDownload className="size-3.5 shrink-0" />
                  )}
                  {importing ? "가져오는 중..." : "캘린더에서 가져오기"}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">승인하기 전에는 CRM이 바뀌지 않습니다</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
        <Button
          size="sm"
          className="h-9 gap-1.5 rounded-lg bg-primary px-3.5 text-xs text-white hover:bg-primary/90"
          onClick={() => openDraftDialog(todayYmd())}
        >
          <Plus className="size-3.5" aria-hidden="true" />
          예비 일정 추가
        </Button>
      </div>

      {/* 다른 달로 넘어가면 앞 달의 실패를 새 달의 실패처럼 말하지 않는다(같은 달 재조회 중에는 유지). */}
      {loadError && !monthPending && (
        <DataLoadError
          title={`${formatMonthLabel(month)} 캠페인을 불러오지 못했습니다.`}
          description="아래 달력은 비어 보이지만 일정이 없는 것이 아닙니다. 연결을 확인하고 다시 불러오세요."
          onRetry={() => void loadCampaigns(month)}
          retrying={loading}
        />
      )}

      {/* 달력 */}
      <CalendarView
        campaigns={filteredCampaigns}
        financeEvents={financeEvents}
        month={month}
        gaps={briefing?.gaps}
        onCreateDraft={openDraftDialog}
      />

      {(monthPending || (loading && !loadError && filteredCampaigns.length === 0)) && (
        <p role="status" className="text-center text-xs text-muted-foreground">
          캠페인 불러오는 중
        </p>
      )}

      {filteredCampaigns.length === 0 &&
        !loading &&
        !monthPending &&
        !loadError &&
        (campaigns.length > 0 ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border py-4 text-xs text-muted-foreground">
            선택한 필터에 해당하는 캠페인 없음
            <button
              type="button"
              onClick={resetFilters}
              className="font-medium text-primary hover:underline"
            >
              필터 초기화
            </button>
          </div>
        ) : (
          <p className="text-center text-xs text-muted-foreground">
            이 달에 진행되는 캠페인 없음
          </p>
        ))}

      {/* 예비 일정 생성 다이얼로그 — 클릭일 프리필 */}
      <DraftCampaignDialog
        open={draftOpen}
        onOpenChange={setDraftOpen}
        initialStartYmd={draftYmd}
        onCreated={handleDraftCreated}
      />
    </div>
    </CrmShell>
  );
}
