"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useFilterParams } from "@/hooks/use-filter-params";
import { usePathname, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, FileText, RefreshCw, Search } from "lucide-react";
import { useWideScreen } from "@/hooks/use-wide-screen";
import { SettlementTable } from "@/components/crm/settlement-table";
import { SettlementCompletedTable } from "@/components/crm/settlement-completed-table";
import { SettlementSelectionBar } from "@/components/crm/settlement-selection-bar";
import {
  sumSettlementSelection,
  toCompletedSelectionInput,
} from "@/lib/settlement-selection-summary";
import { MobileSettlementView } from "@/components/mobile/mobile-settlement-view";
import { MobileCampaignDetailSheet, campaignRowsToGroupDetailData } from "@/components/mobile/mobile-campaign-detail-sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { useStoredView } from "@/hooks/use-stored-view";
import { useUserRole } from "@/hooks/use-user-role";
import { AdminOnly } from "@/components/crm/admin-only";
import { CampaignSidePanel } from "@/components/crm/campaign-side-panel";
import { TaxFilingDialog, previousMonth } from "@/components/crm/tax-filing-dialog";
import { formatDDay } from "@/lib/tax-filing-log";
import { Button } from "@/components/ui/button";
import { DataLoadError } from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { toast } from "@/lib/toast";
import {
  LIST_REFRESH_FAILED_MESSAGE,
  createGroupSiblingRefresher,
} from "@/lib/campaign-row-refresh";
import { buildSettlementPending } from "@/components/mobile/mobile-settlement-pending-sheet";
import type { DashboardData, CampaignRow } from "@/lib/crm-types";
import type {
  SettlementReportData,
} from "@/lib/settlement-report";
import { CrmShell } from "@/components/crm/crm-shell";
import { SegmentToggle } from "@/components/crm/segment-toggle";
import { MONEY_DIRECTION_ICON } from "@/lib/money-direction";
import { MoneySummaryStrip, moneyFlowGroup } from "@/components/crm/money-summary-strip";
import { SettlementQuickPane } from "@/components/crm/campaign-quick-pane";
import {
  formatSettlementMonth,
  getCurrentMonth,
  getNextMonth,
  getPreviousMonth,
} from "@/lib/settlement-report";

const VIEW_TYPE_OPTIONS = [
  { value: "month", label: "월별" },
  { value: "year", label: "연도별" },
] as const;
const SETTLEMENT_VIEWS = ["month", "year"] as const;

interface SettlementPageClientProps {
  initialData: DashboardData;
  defaultMonth?: string;
}

export function SettlementPageClient({ initialData, defaultMonth }: SettlementPageClientProps) {
  const isMobile = useIsMobile();
  const { filters, setFilter } = useFilterParams();

  const [data, setData] = useState<DashboardData>(initialData);
  const [loading, setLoading] = useState(false);
  
  const [storedViewType, setStoredViewType] = useStoredView("wag-crm:settlement:view-type", SETTLEMENT_VIEWS);
  // 주소가 먼저다 — 달을 지정한 주소는 연도별로 기억돼 있어도 그 달을 연다.
  const viewType =
    SETTLEMENT_VIEWS.find((view) => view === filters.viewType) ?? (filters.month ? "month" : storedViewType);
  const selectedMonth = filters.month || defaultMonth || getCurrentMonth();
  // 연도별로 바로 열려도 정산할 건이 있는 달의 해를 보인다 — 오늘의 해로 두면 1월에 지난해 12월 건이 빠진다.
  const selectedYear = filters.year || selectedMonth.slice(0, 4);
  const searchQuery = filters.q || "";

  const [localQuery, setLocalQuery] = useState(searchQuery);
  const isComposingRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setLocalQuery(searchQuery);
  }, [searchQuery]);

  const debouncedSetFilter = useCallback(
    (value: string) => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        if (!isComposingRef.current) {
          if (value.trim().length >= 2 || value.trim().length === 0) {
            setFilter("q", value);
          }
        }
      }, 350);
    },
    [setFilter]
  );

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const [reportData, setReportData] = useState<SettlementReportData | null>(null);
  // 리포트 조회 실패는 「정산 건이 없다」와 **다른 상태**다 — 실패를 빈 목록으로 그리면
  // 이번 달 정산이 비었다고 오판하게 된다(interfaces 점검 #9). 두 표는 리포트로 걸러지므로
  // (`filteredCampaigns`) 리포트가 없으면 전부 0건처럼 보인다.
  const [reportError, setReportError] = useState(false);
  const [reportRetrying, setReportRetrying] = useState(false);
  // 마지막으로 보낸 리포트 요청의 번호 — 늦게 도착한 옛 응답(특히 실패)이 새 결과를 덮지 않게.
  // 실패 화면은 표 자리를 통째로 대신하므로 옛 실패 하나가 멀쩡한 표를 가린다.
  const latestReportRequestRef = useRef(0);
  const isAdmin = useUserRole() === "admin";
  const [taxFilingOpen, setTaxFilingOpen] = useState(false);
  const [taxFilingMonth, setTaxFilingMonth] = useState(previousMonth);
  const [taxPendingCount, setTaxPendingCount] = useState<number | null>(null);
  const [taxNextDueDate, setTaxNextDueDate] = useState<string | null>(null);

  // 헤더 배지용 미처리 건수 — 다이얼로그를 열기 전에도 남은 일이 있음을 알려야 하므로
  // 대상 월이 바뀔 때마다 조회한다. 배지는 보조 정보라 실패해도 페이지는 그대로
  // 동작해야 한다(무음 실패) — 그리고 조회 도중 월이 바뀌면 먼저 나간 응답이 늦게
  // 돌아와 새 월의 건수를 덮어쓰지 않도록 취소 플래그로 막는다.
  //
  // 세금계산서(board.pendingCount)뿐 아니라 원천징수 3절차 미처리(withholdingPendingCount)
  // 도 더한다 — 원천세 신고를 놓친 채로 마감일이 다가오는 것도 이 배지가 잡아야 할
  // 대상이다(세무 신고자료 도우미 설계 문서 「B. 정산 페이지」절). D-day 는 원천징수
  // 쪽만 표시한다 — 세금계산서 발행 기한은 아직 확인되지 않았고, 확인 안 된 기한을
  // 배지로 띄우면 오너가 그 날짜를 믿고 움직인다(tax-filing-dialog.tsx 헤더 주석과 같은
  // 이유).
  //
  // `taxFilingOpen`도 의존성에 넣는다 — 다이얼로그에서 완료 체크를 누르고 닫아도 이
  // effect는 원래 `taxFilingMonth`가 바뀔 때만 다시 돌아 배지가 옛 값(예: "3 · D-day")
  // 에 멈춰 있었다. 카운트만 있던 시절엔 눈에 덜 띄는 흠이었지만, D-day가 붙은 뒤로는
  // "이미 다 냈는데도 D-day가 지났다"는 낡은 마감일 주장이 되어 더 나쁘다. 닫힐 때도
  // 다시 조회해 다이얼로그 안에서의 변경을 반영한다(무음 실패·취소 처리는 그대로 유지).
  useEffect(() => {
    // 세무 처리는 관리자 전용이다 — 역할을 알기 전에도 부르지 않는다.
    if (!isAdmin) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/settlement/tax-filing-board?month=${taxFilingMonth}`);
        if (!res.ok) return;
        const board = await res.json();
        if (!cancelled) {
          setTaxPendingCount((board.pendingCount ?? 0) + (board.withholdingPendingCount ?? 0));
          setTaxNextDueDate(board.withholdingNextDueDate ?? null);
        }
      } catch {
        // 배지는 보조 정보다 — 실패해도 페이지 동작을 막지 않는다(무음).
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAdmin, taxFilingMonth, taxFilingOpen]);
  // 표 선택 상태는 **페이지가 소유한다** — 진행 중·완료 두 표가 하단 액션 바 하나를
  // 공유하기 위해서다(표마다 자기 바를 렌더하면 둘 다 `position: fixed` 라 겹친다).
  // 덕분에 두 섹션을 교차 선택해 한 묶음으로 명세서를 뽑을 수도 있다.
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const handleToggleRow = useCallback((campaignId: string, checked: boolean) => {
    setSelectedIds((current) =>
      checked
        ? current.includes(campaignId)
          ? current
          : [...current, campaignId]
        : current.filter((id) => id !== campaignId),
    );
  }, []);
  const handleToggleAll = useCallback((campaignIds: string[], checked: boolean) => {
    setSelectedIds((current) =>
      checked
        ? Array.from(new Set([...current, ...campaignIds]))
        : current.filter((id) => !campaignIds.includes(id)),
    );
  }, []);

  const [selectedCampaign, setSelectedCampaign] = useState<CampaignRow | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const canDock = useWideScreen() && !isMobile;
  const [paneOpen, setPaneOpen] = useState(false);

  // 정산 일정·재무 편집 state 는 여기 없다 — 그 폼은 `CampaignSidePanel` 이 소유한다.
  // 이 파일에 있던 사본은 비활성으로 방치돼 있던 레거시 시트 전용이었고, 그 시트와 함께
  // 제거했다(T-023 — "같은 결과물인데 다른 모듈"의 정체 중 하나).
  /**
   * 행 클릭 = "이 캠페인을 골랐다". **무조건 갈아끼운다** — 아래 동기화용과 반드시
   * 갈라 둬야 한다. 하나로 합치고 id 가드를 걸면 최초 선택 때 `previous` 가 null 이라
   * 교체가 일어나지 않아 **패널이 빈 채로 뜬다**(`CampaignSidePanel` 은 campaign 이
   * 없으면 null 을 반환한다). 대시보드도 같은 이유로 `openCampaign` 과
   * `replaceCampaignRow` 를 나눠 둔다(crm-dashboard.tsx).
   */
  const selectCampaign = useCallback((campaign: CampaignRow) => {
    setSelectedCampaign(campaign);
  }, []);

  /**
   * "어떤 캠페인이 **바뀌었다**" — 지금 열려 있는 그 캠페인일 때만 갈아끼운다.
   * 그룹으로 묶기는 형제 캠페인까지 한 번에 갱신해 흘려보내므로, 가드가 없으면
   * 열어 둔 패널이 마지막 형제로 점프한다.
   */
  const syncUpdatedCampaign = useCallback((campaign: CampaignRow) => {
    setSelectedCampaign((previous) =>
      previous?.id === campaign.id ? campaign : previous,
    );
  }, []);

  /** 성공 여부를 돌려준다 — 새로고침 버튼이 실패한 조회에 「갱신되었습니다」를 띄우지 않게. */
  const refreshReport = useCallback(async (): Promise<boolean> => {
    const requestId = ++latestReportRequestRef.current;
    const isStale = () => requestId !== latestReportRequestRef.current;
    try {
      const params = new URLSearchParams();
      if (viewType === "year") {
        params.set("year", selectedYear);
      } else {
        params.set("month", selectedMonth);
      }
      params.set("searchQuery", searchQuery);

      const response = await fetch(`/api/reports/settlement?${params.toString()}`);
      if (!response.ok) {
        throw new Error("정산 리포트를 가져오는 데 실패했습니다.");
      }

      const nextReport = (await response.json()) as SettlementReportData;
      // 더 새 요청이 나가 있으면 그 요청이 화면을 정한다 — 이 응답은 버린다.
      if (isStale()) return false;
      setReportData(nextReport);
      setReportError(false);
      return true;
    } catch (err: unknown) {
      if (isStale()) return false;
      // 토스트 대신 표 자리에 제자리 복구(「다시 불러오기」)를 그린다 — 캠페인 저장마다
      // 재조회하므로 토스트로 알리면 닫을 때까지 남는 오류 토스트가 저장 횟수만큼 쌓인다.
      console.error("[settlement] 정산 리포트 조회 실패:", err);
      setReportData(null);
      setReportError(true);
      return false;
    }
  }, [searchQuery, selectedMonth, selectedYear, viewType]);

  const retryReport = useCallback(async () => {
    setReportRetrying(true);
    try {
      await refreshReport();
    } finally {
      setReportRetrying(false);
    }
  }, [refreshReport]);

  const handleRefresh = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/campaigns?workspace=settlement");
      if (!response.ok) {
        throw new Error("정산 데이터를 가져오는 데 실패했습니다.");
      }
      const campaignsData = (await response.json()) as {
        campaigns: CampaignRow[];
      };
      setData((prev) => ({
        ...prev,
        campaigns: campaignsData.campaigns,
      }));
      // 옆 정보 칸은 새로고침 단추를 가리지 않는다 — 열어 둔 칸도 새 값으로 맞춘다.
      campaignsData.campaigns.forEach(syncUpdatedCampaign);
      const reportOk = await refreshReport();
      if (reportOk) toast.success("정산 데이터가 갱신되었습니다.");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "데이터 로딩 오류");
    } finally {
      setLoading(false);
    }
  }, [refreshReport, syncUpdatedCampaign]);

  // 캠페인이 바뀌면 리포트를 다시 읽는다. ⚠️ 상위 콜백은 **행 하나**를 넘기는 계약이라
  // (`lib/campaign-row-refresh`) 그룹 묶기·합류·제외처럼 한 조작이 여러 행을 바꾸면
  // 같은 틱 안에서 **바뀐 행 수만큼** 연달아 불린다. 그런데 리포트는 행이 아니라
  // **현재 필터**로 조회하는 화면 전체 값이라, 콜백마다 부르면 같은 응답을 건수만큼
  // 다시 받는다(3건을 묶으면 3회 — T-096. 결과가 같아 화면은 멀쩡하고 대기·왕복만 는다).
  // 그래서 콜백은 fetch 를 직접 걸지 않고 이 카운터만 올린다 — React 가 한 틱의 상태
  // 갱신을 한 번의 렌더로 접으므로(0→3) 이 effect 는 **한 번만** 돈다.
  // ⛔ 디바운스 타이머로 바꾸지 말 것: 묶어야 하는 것은 "잠깐 사이의 연타"가 아니라
  // **한 틱 안의 팬아웃**이고, 타이머를 두면 대기 시간에 따라 동작이 갈린다
  // (`InlineDateField` 가 같은 이유로 타이머를 버렸다).
  const [reportRefreshNonce, setReportRefreshNonce] = useState(0);
  const requestReportRefresh = useCallback(() => {
    setReportRefreshNonce((nonce) => nonce + 1);
  }, []);

  useEffect(() => {
    void refreshReport();
  }, [refreshReport, reportRefreshNonce]);

  /** 행 하나를 목록·열린 패널에 되꽂는다(교체만 — 리포트·형제 재조회는 부르지 않는다). */
  const applyCampaignRow = useCallback(
    (campaign: CampaignRow) => {
      syncUpdatedCampaign(campaign);
      setData((prev) => ({
        ...prev,
        campaigns: prev.campaigns.map((item) => (item.id === campaign.id ? campaign : item)),
      }));
    },
    [syncUpdatedCampaign],
  );

  // 그룹 소속 캠페인을 저장하면 서버는 형제에도 반영하지만(정산 일정·플래그 = 그룹 스칼라,
  // 기간 = 팬아웃) 응답은 수정한 1건뿐이다 — 형제 행을 다시 읽어 표가 새 값을 보이게 한다.
  const campaignRowsRef = useRef(data.campaigns);
  useEffect(() => {
    campaignRowsRef.current = data.campaigns;
  }, [data.campaigns]);
  // 한 틱의 통지를 모으는 상태를 들고 있어 인스턴스는 하나여야 한다 — 첫 통지 때 만든다.
  const siblingRefresherRef = useRef<ReturnType<typeof createGroupSiblingRefresher> | null>(null);

  /** 패널에서 캠페인 한 건이 저장·갱신됐다(통지 창구는 `onCampaignUpdated` 하나다). */
  const handleCampaignSaved = useCallback(
    (campaign: CampaignRow) => {
      applyCampaignRow(campaign);
      requestReportRefresh();
      siblingRefresherRef.current ??= createGroupSiblingRefresher({
        getRows: () => campaignRowsRef.current,
        applyRow: applyCampaignRow,
        onFailed: () => toast.warning(LIST_REFRESH_FAILED_MESSAGE),
      });
      siblingRefresherRef.current(campaign);
    },
    [applyCampaignRow, requestReportRefresh],
  );

  // 첫 리포트가 오기 전에는 두 표가 0건으로 보인다 — 로딩으로 그려 「없음」과 가른다.
  const reportPending = reportData === null && !reportError;

  const filteredCampaigns = useMemo(() => {
    const allowedIds = new Set(reportData?.campaigns.map((campaign) => campaign.id) ?? []);
    return data.campaigns.filter((c) => allowedIds.has(c.id));
  }, [data.campaigns, reportData]);
  // 달이나 검색을 바꿔 목록에서 빠진 캠페인은 칸도 닫는다 — 그 달 리포트에 값이 없어 금액이 「—」로 남는다.
  const docked =
    canDock &&
    paneOpen &&
    selectedCampaign != null &&
    (reportPending || filteredCampaigns.some((campaign) => campaign.id === selectedCampaign.id));
  const activeCampaigns = useMemo(
    () => filteredCampaigns
      .filter((campaign) => campaign.status !== "COMPLETED")
      .sort((a, b) => (b.startDate || "").localeCompare(a.startDate || "")),
    [filteredCampaigns],
  );
  const completedCampaigns = useMemo(
    () => filteredCampaigns
      .filter((campaign) => campaign.status === "COMPLETED")
      .sort((a, b) => (b.startDate || "").localeCompare(a.startDate || "")),
    [filteredCampaigns],
  );
  const selectedActiveCampaigns = useMemo(
    () => activeCampaigns.filter((campaign) => selectedIds.includes(campaign.id)),
    [activeCampaigns, selectedIds],
  );
  const selectedCompletedCampaigns = useMemo(
    () => completedCampaigns.filter((campaign) => selectedIds.includes(campaign.id)),
    [completedCampaigns, selectedIds],
  );
  // ⚠️ 합산 입력을 섹션별로 나누는 것은 장식이 아니다 — 완료 표는 영업수익·판매대행비를
  // 캠페인 컬럼이 아니라 리포트 파생값으로 렌더하므로(컬럼이 비면 요율 폴백) 같은 규칙으로
  // 합산하면 화면 숫자와 합계가 어긋난다(`toCompletedSelectionInput` 주석).
  const selectionSummary = useMemo(() => {
    const reportMap = new Map((reportData?.campaigns ?? []).map((rc) => [rc.id, rc]));
    return sumSettlementSelection([
      ...selectedActiveCampaigns,
      ...selectedCompletedCampaigns.map((campaign) =>
        toCompletedSelectionInput(campaign, reportMap.get(campaign.id)),
      ),
    ]);
  }, [selectedActiveCampaigns, selectedCompletedCampaigns, reportData]);
  const selectedCampaigns = useMemo(
    () => [...selectedActiveCampaigns, ...selectedCompletedCampaigns],
    [selectedActiveCampaigns, selectedCompletedCampaigns],
  );

  // 목록이 리포트로 걸러지므로 리포트가 없으면(대기·실패) 합계를 모른다 — 0원이 아니라 「-」다.
  // 합계는 휴대폰 정산 화면과 **같은 SSOT**(`buildSettlementPending`)로 센다 —
  // 칸 구성은 채널 슬롯이 정하므로 자사몰의 공급사 지급도 「지급 대기」에 들어간다.
  // ⛔ `!isPayoutCompleted` × `sellerExpense` 로 되돌리지 말 것: 공급사 지급 다리가 통째로
  // 빠지고 데스크톱·모바일 숫자가 갈린다. 날짜 인자는 연체 표시에만 쓰여 합계와 무관하다.
  const settlementPending = useMemo(
    () => (reportData === null ? null : buildSettlementPending(activeCampaigns, "")),
    [activeCampaigns, reportData],
  );
  const pendingDepositAmount = settlementPending?.deposit.total ?? null;
  const pendingPayoutAmount = settlementPending?.payout.total ?? null;

  // 표에서 고를 때마다 오른다 — 주소 열기의 늦은 서버 응답이 그 사이 고른 행을 덮지 않게 비교한다(아래 effect).
  const selectionSeqRef = useRef(0);
  // 지금 패널이 주소로 열렸는가 — 누른 행이 없으니 포커스를 제목으로 보내고, 닫으면 페이지 제목으로 돌린다.
  const [panelFromUrl, setPanelFromUrl] = useState(false);
  const activeHeadingRef = useRef<HTMLHeadingElement>(null);

  const handleSelectCampaign = (campaign: CampaignRow) => {
    selectionSeqRef.current += 1;
    setPanelFromUrl(false);
    selectCampaign(campaign);
    // 목록에서 누르면 옆 칸이 먼저 열린다. 주소로 온 캠페인과 좁은 창은 종전 창으로 연다.
    if (canDock) setPaneOpen(true);
    else setPanelOpen(true);
  };

  // ── 주소로 캠페인 상세 열기: `/settlement?campaign=<id>` ─────────────────────────────
  // 홈 「오늘 처리할 일」의 「정산 지연」이 이 주소로 온다(여러 건이면 가장 오래 지연된 것) — 홈의 빠른 정산 창을 빼고 이 상세가
  // 그 일을 맡는다(오너 2026-10-18). id 는 아젠다 항목 id, 그룹이면 대표 멤버 id(`agenda-settlements.ts`).
  // 행은 표의 월 필터로 걸러지기 **전** 목록(`data.campaigns` = 정산 작업공간 전체)에서 찾으므로 월을
  // 바꾸지 않아도 열린다. 목록에 없으면(초기 스냅샷이 낡은 경우) 그 한 건을 서버에서 읽는다.
  // 패널을 닫으면 주소에서 `campaign` 만 지운다 — 새로고침·뒤로가기가 패널을 다시 열지 않게.
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const deepLinkCampaignId = searchParams.get("campaign");
  const handledDeepLinkRef = useRef<string | null>(null);

  // 주소만 고친다 — `router.replace` 는 서버 렌더를 한 번 더 돌리고 그것이 끝나야 주소가 바뀌어서, 그 사이
  // 새로고침하면 패널이 다시 열렸다(데모 실렌더 실측). 브라우저 history 갱신은 Next 라우터와 동기화되어
  // `useSearchParams` 도 따라 바뀐다(Next 16 문서 「linking-and-navigating」 — `use-stage-filter.ts` 와 같은 방식).
  const clearCampaignParam = useCallback(() => {
    if (!searchParams.has("campaign")) return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete("campaign");
    const query = params.toString();
    window.history.replaceState(null, "", query ? `${pathname}?${query}` : pathname);
  }, [pathname, searchParams]);

  useEffect(() => {
    if (!deepLinkCampaignId) {
      handledDeepLinkRef.current = null;
      return;
    }
    if (handledDeepLinkRef.current === deepLinkCampaignId) return;
    handledDeepLinkRef.current = deepLinkCampaignId;

    // `campaignRowsRef` 는 위 effect 가 먼저 동기화한다(effect 는 선언 순서대로 돈다).
    const local = campaignRowsRef.current.find((campaign) => campaign.id === deepLinkCampaignId);
    if (local) {
      setPanelFromUrl(true);
      selectCampaign(local);
      setPanelOpen(true);
      return;
    }
    // 늦게 온 응답은 **주소가 여전히 그 캠페인을 가리킬 때만** 반영한다. effect 정리 함수의 취소 플래그를
    // 쓰지 않는 이유: 주소의 다른 값(월 등)이 바뀌거나 개발 모드가 effect 를 두 번 돌리면 정리가 먼저 불리는데,
    // 위 가드가 재실행을 막아 그 응답이 영영 버려진다.
    // 그 사이 표에서 다른 행을 골랐으면(선택 번호가 바뀜) 늦은 응답은 버린다 — 새 선택을 덮지 않는다
    // (2026-10-18 코드 리뷰). 고른 행은 주소의 campaign 을 지우지 않으므로 주소만으로는 이걸 모른다.
    const seqAtStart = selectionSeqRef.current;
    const stillWanted = () =>
      handledDeepLinkRef.current === deepLinkCampaignId && selectionSeqRef.current === seqAtStart;
    void (async () => {
      try {
        const response = await fetch(`/api/campaigns/${encodeURIComponent(deepLinkCampaignId)}`);
        if (!response.ok) throw new Error(`campaign ${response.status}`);
        const campaign = (await response.json()) as CampaignRow;
        if (!stillWanted()) return;
        setPanelFromUrl(true);
        selectCampaign(campaign);
        setPanelOpen(true);
      } catch (err: unknown) {
        if (!stillWanted()) return;
        console.error("[settlement] 주소의 캠페인을 열지 못했습니다:", err);
        toast.warning("그 캠페인을 찾지 못했습니다. 정산 목록에서 다시 골라 주세요.");
        clearCampaignParam();
      }
    })();
  }, [clearCampaignParam, deepLinkCampaignId, selectCampaign]);

  const handlePanelOpenChange = useCallback(
    (open: boolean) => {
      setPanelOpen(open);
      if (!open) clearCampaignParam();
    },
    [clearCampaignParam],
  );

  // 주소로 연 패널은 돌아갈 행(트리거)이 없다 — Radix 기본값이면 포커스가 BODY 로 떨어져 다음 Tab 이 사이드바
  // 맨 위로 간다(2026-10-18 실측). 그때만 이 화면의 첫 표 제목으로 돌린다. 행에서 연 패널은 Radix 가 그 행으로 돌린다.
  const handlePanelCloseAutoFocus = useCallback(
    (event: Event) => {
      // 목록 대신 오류 화면이면 제목이 없다 — 그때는 Radix 기본 복귀에 맡긴다.
      if (!panelFromUrl || !activeHeadingRef.current) return;
      event.preventDefault();
      activeHeadingRef.current.focus();
    },
    [panelFromUrl],
  );
  // 셀러는 창 머리 둘째 줄에 따로 나온다 — 제목은 판매 조건 이름만 쓴다.
  const panelCampaignName = selectedCampaign ? selectedCampaign.dealName || selectedCampaign.campaignName : null;


  // 휴대폰은 정산대기(정산을 시작하기 전)까지 센다. 이 페이지의 기본 목록은 정산중·정산완료만 담아서
  // 그대로 쓰면 캠페인 탭의 합계와 갈린다. 그래서 캠페인 탭과 같은 목록을 따로 읽는다.
  const [mobileRows, setMobileRows] = useState<CampaignRow[] | null>(null);
  const [mobileLoading, setMobileLoading] = useState(false);
  const [mobileError, setMobileError] = useState(false);
  const mobileLoadedRef = useRef(false);
  const loadMobileRows = useCallback(async () => {
    setMobileLoading(true);
    try {
      const response = await fetch("/api/campaigns?workspace=pipeline");
      if (!response.ok) throw new Error(`campaigns ${response.status}`);
      setMobileRows(((await response.json()) as { campaigns: CampaignRow[] }).campaigns);
      mobileLoadedRef.current = true;
      setMobileError(false);
    } catch (err: unknown) {
      console.error("[settlement] 휴대폰 정산 목록 조회 실패:", err);
      setMobileError(true);
      // 처음이면 화면 안의 안내가 말한다. 이미 목록이 있으면 안내가 안 뜨므로 여기서 알린다.
      if (mobileLoadedRef.current) toast.error("정산 목록을 새로고침하지 못했습니다.");
    } finally {
      setMobileLoading(false);
    }
  }, []);
  useEffect(() => {
    if (isMobile) void loadMobileRows();
  }, [isMobile, loadMobileRows]);

  // 휴대폰도 같은 선택 상태·같은 닫기 핸들러로 상세를 연다 — 카드 탭과 주소(`?campaign=`) 두 경로 모두
  // 위 상태를 거친다. 목록이 조합을 한 줄로 접으므로 상세도 조합 전체로 연다(캠페인 탭과 같은 변환).
  const mobileDetail = useMemo(
    () => (isMobile && selectedCampaign ? campaignRowsToGroupDetailData(mobileRows ?? [], selectedCampaign) : null),
    [isMobile, mobileRows, selectedCampaign],
  );

  return isMobile ? (
    <>
      <MobileSettlementView
        campaigns={mobileRows}
        onOpenCampaign={handleSelectCampaign}
        onRefresh={() => void loadMobileRows()}
        loading={mobileLoading}
        loadError={mobileError}
      />
      <MobileCampaignDetailSheet open={panelOpen} onOpenChange={handlePanelOpenChange} campaign={mobileDetail} />
    </>
  ) : (
    // 세로 스크롤러는 CrmShell 이 소유한다(스크롤바 자리 예약 포함) — 안쪽에 두 번째 스크롤러를 두지 않는다.
    <CrmShell>
    <div className="flex w-full flex-col px-5 pb-5 pt-5 md:px-8">
      <MoneySummaryStrip
        className="mb-4 shrink-0"
        groups={[
          moneyFlowGroup({
            grossMerchandise: reportData?.summary.totalRevenue ?? null,
            commissionRevenue: reportData?.summary.totalCommissionRevenue ?? null,
            sellerPayout: reportData?.summary.totalSellerPayouts ?? null,
            grossProfit: reportData?.summary.totalMargin ?? null,
          }),
          [
            { key: "pendingDeposit", label: "입금대기", value: pendingDepositAmount, icon: MONEY_DIRECTION_ICON.in },
            { key: "pendingPayout", label: "지급대기", value: pendingPayoutAmount, icon: MONEY_DIRECTION_ICON.out },
          ],
        ]}
      />

      <div className="flex flex-col overflow-clip rounded-2xl border border-panel-edge bg-card shadow-ambient">
        <div className="flex min-h-12 shrink-0 flex-col gap-3 border-b border-border px-5 py-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {/* 기간 단위 — 기간 이동(‹ ›)이 이 값을 읽어 단위를 정한다. 리뉴얼 전처럼 카드 도구줄 왼쪽 끝(페이지 머리 없음). */}
            <SegmentToggle
              options={VIEW_TYPE_OPTIONS}
              value={viewType === "year" ? "year" : "month"}
              onValueChange={(value) => {
                setStoredViewType(value);
                setFilter("viewType", value);
              }}
              ariaLabel="기간 단위"
            />
            <div className="flex h-9 min-w-48 items-center justify-between gap-2 rounded-lg border border-key-edge bg-card px-2 shadow-key">
              <button
                type="button"
                onClick={() => {
                  if (viewType === "year") {
                    setFilter("year", String(Number(selectedYear) - 1));
                  } else {
                    setFilter("month", getPreviousMonth(selectedMonth));
                  }
                }}
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-slate-100 hover:text-foreground"
                aria-label="이전 기간"
              >
                <ChevronLeft className="size-3.5" />
              </button>
              <span className="min-w-24 text-center text-xs font-semibold text-foreground">
                {viewType === "year" ? `${selectedYear}년` : formatSettlementMonth(selectedMonth)}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (viewType === "year") {
                    setFilter("year", String(Number(selectedYear) + 1));
                  } else {
                    setFilter("month", getNextMonth(selectedMonth));
                  }
                }}
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-slate-100 hover:text-foreground"
                aria-label="다음 기간"
              >
                <ChevronRight className="size-3.5" />
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <InputGroup className="h-9 w-full border border-well-edge bg-well shadow-well sm:w-64">
              <InputGroupAddon>
                <Search className="size-4 text-muted-foreground" />
              </InputGroupAddon>
              <InputGroupInput
                type="text"
                placeholder="검색 (2글자 이상)"
                value={localQuery}
                onChange={(e) => {
                  const val = e.target.value;
                  setLocalQuery(val);
                  if (!isComposingRef.current) {
                    debouncedSetFilter(val);
                  }
                }}
                onCompositionStart={() => {
                  isComposingRef.current = true;
                }}
                onCompositionEnd={(e) => {
                  isComposingRef.current = false;
                  const val = (e.target as HTMLInputElement).value;
                  debouncedSetFilter(val);
                }}
                className="h-full text-xs md:text-xs"
              />
            </InputGroup>
            <AdminOnly>
              <Button size="sm" variant="outline" className="h-9 px-4 rounded-lg text-xs" onClick={() => setTaxFilingOpen(true)}>
                <FileText data-icon="inline-start" />
                세무 처리
                {taxPendingCount != null && taxPendingCount > 0 ? (
                  <span className="text-xs font-bold tabular-nums text-status-caution-text">
                    {taxPendingCount}
                    {taxNextDueDate ? ` · ${formatDDay(taxNextDueDate)}` : ""}
                  </span>
                ) : null}
              </Button>
            </AdminOnly>
            <Button
              size="sm"
              className="h-9 px-4 rounded-lg text-xs"
              variant="outline"
              onClick={() => void handleRefresh()}
              disabled={loading}
            >
              <RefreshCw data-icon="inline-start" className={loading ? "animate-spin" : ""} />
              새로고침
            </Button>
          </div>
        </div>

        {reportError ? (
          <section className="px-5 py-4">
            <DataLoadError
              title="정산 목록을 불러오지 못했습니다."
              onRetry={() => void retryReport()}
              retrying={reportRetrying}
            />
          </section>
        ) : (
          <div className="flex">
          <div className="min-w-0 flex-1">
            <section className="flex flex-col gap-2 py-4">
              <div className="flex items-baseline gap-1.5 px-5">
                <h2 ref={activeHeadingRef} tabIndex={-1} className="text-base font-semibold text-slate-800 outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">정산중 캠페인</h2>
                {loading || reportPending ? null : (
                  <span className="text-sm font-semibold tabular-nums text-muted-foreground">
                    {activeCampaigns.length}건
                  </span>
                )}
              </div>
              <SettlementTable
                campaigns={activeCampaigns}
                onSelectCampaign={handleSelectCampaign}
                loading={loading || reportPending}
                selectedIds={selectedIds}
                onToggleRow={handleToggleRow}
                onToggleAll={handleToggleAll}
                docked={docked}
                currentId={docked ? selectedCampaign?.id : undefined}
              />
            </section>

            <section className="flex flex-col gap-2 py-4">
              <div className="flex items-baseline gap-1.5 px-5">
                <h2 className="text-base font-semibold text-slate-800">정산완료 캠페인</h2>
                {loading || reportPending ? null : (
                  <span className="text-sm font-semibold tabular-nums text-muted-foreground">
                    {completedCampaigns.length}건
                  </span>
                )}
              </div>
              <SettlementCompletedTable
                campaigns={completedCampaigns}
                reportCampaigns={reportData?.campaigns ?? []}
                onSelectCampaign={handleSelectCampaign}
                loading={loading || reportPending}
                selectedIds={selectedIds}
                onToggleRow={handleToggleRow}
                onToggleAll={handleToggleAll}
                docked={docked}
                currentId={docked ? selectedCampaign?.id : undefined}
              />
            </section>
          </div>
          {docked && selectedCampaign ? (
            <SettlementQuickPane
              campaign={selectedCampaign}
              report={reportData?.campaigns.find((row) => row.id === selectedCampaign.id) ?? null}
              selecting={selectedCampaigns.length > 0}
              onClose={() => setPaneOpen(false)}
              onOpenFull={() => setPanelOpen(true)}
            />
          ) : null}
          </div>
        )}
      </div>

      <SettlementSelectionBar selectedCampaigns={selectedCampaigns} summary={selectionSummary} />

      <CampaignSidePanel
        campaign={selectedCampaign}
        logs={initialData.apiCallLogs}
        assets={initialData.assets}
        storage={initialData.storage}
        open={panelOpen}
        onOpenChange={handlePanelOpenChange}
        onCampaignUpdated={handleCampaignSaved}
        // 창 이름이 어느 캠페인인지 말한다 — 「정산 지연」에서 온 오너·화면 읽기 도구가 무엇이 열렸는지 안다.
        title={
          panelCampaignName ? (
            <>
              <span className="sr-only">정산 상세: </span>
              {panelCampaignName}
            </>
          ) : (
            "정산 상세"
          )
        }
        description="캠페인의 정산 및 재무 내역을 확인하고 설정을 관리합니다."
        settlementWorkspace
        focusTitleOnOpen={panelFromUrl}
        onCloseAutoFocus={handlePanelCloseAutoFocus}
      />


      <TaxFilingDialog
        open={taxFilingOpen}
        onOpenChange={setTaxFilingOpen}
        month={taxFilingMonth}
        onMonthChange={setTaxFilingMonth}
      />
    </div>
    </CrmShell>
  );
}
