"use client";

import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { PlusIcon, SearchIcon } from "lucide-react";
import { CrmShell } from "@/components/crm/crm-shell";
import { DealsGrid, type DealRow, type DealScheduleState } from "@/components/crm/deals-grid";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeals } from "@/hooks/useDeals";
import { queryKeys } from "@/lib/query-keys";
import {
  defaultPeriodForWeek,
  layoutDealSchedule,
  scheduleWeeks,
  type DealScheduleResponse,
  type ScheduleWeek,
} from "@/lib/deal-schedule";
import { CampaignCreationForm } from "@/components/crm/campaign-creation-form";
import { SegmentToggle } from "@/components/crm/segment-toggle";
import {
  DealsPanel,
} from "@/components/crm/deals-panel";
import {
  DealProfitabilityTable,
  type DealProfitabilityRow,
} from "@/components/crm/deal-profitability-table";
import { useFilterParams } from "@/hooks/use-filter-params";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import type { DealStatus } from "@/lib/crm-types";
import { FilterPopover, type FilterFieldConfig } from "@/components/crm/filter-popover";
import { CSVImportDialog } from "@/components/crm/csv-import-dialog";
import { DealCreationForm } from "@/components/crm/deal-creation-form";
import { FormDialogFrame } from "@/components/crm/form-dialog-frame";
import { Dialog } from "@/components/ui/dialog";
import { dealStatusLabels } from "@/lib/crm-types";
import { ListSkeleton } from "@/components/crm/list-skeleton";

// Filter config for deals (lifted from DealsGrid)
const dealStatusValues: DealStatus[] = [
  "SOURCING",
  "NEGOTIATING",
  "SAMPLE_TESTING",
  "CONFIRMED",
  "DROPPED",
];

const dealFilterConfig: FilterFieldConfig[] = [
  {
    key: "status",
    label: "상태",
    type: "select",
    options: dealStatusValues.map((s) => ({
      value: s,
      label: dealStatusLabels[s],
    })),
  },
];

type DealsPageClientProps = {
  initialDeals: DealRow[];
};

export function DealsPageClient({
  initialDeals,
}: DealsPageClientProps) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { filters, setFilter, clearFilters } = useFilterParams();
  const activeTab = filters.tab || "deals";

  // --- useDeals Custom Hook integration ---
  const {
    deals,
    newDealDialogOpen,
    setNewDealDialogOpen,
    selectedDeal,
    setSelectedDeal,
    panelOpen,
    setPanelOpen,
    profitabilityDeals,
    profitabilityLoading,
    handleNewDealSuccess,
    fetchDealDetail,
    fetchProfitabilityDeals,
    handleDealUpdated,
    handleDealDeleted,
  } = useDeals(initialDeals);

  const query = filters.q || "";
  const activeStatus = filters.status || "";
  const [importDialogOpen, setImportDialogOpen] = useState(false);

  // Local search input state for IME composition support (Korean input)
  const [localQuery, setLocalQuery] = useState(query);
  const isComposingRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sync local query when URL param changes externally
  useEffect(() => {
    setLocalQuery(query);
  }, [query]);

  // Debounced search: only triggers when >= 2 chars and not composing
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

  // Cleanup debounce timer on unmount
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  // Filtering logic (lifted from DealsGrid)
  const visibleDeals = useMemo(() => {
    let filtered = deals;

    // Apply status filter
    if (activeStatus) {
      filtered = filtered.filter((deal) => {
        if (activeStatus === "CONFIRMED") {
          return deal.status === "CONFIRMED" || deal.status === "ARCHIVED";
        }
        return deal.status === activeStatus;
      });
    }

    // Apply text search — use the URL query (debounced) for stable filtering
    const normalized = query.trim().toLowerCase();
    if (normalized) {
      filtered = filtered.filter(
        (deal) =>
          deal.dealName.toLowerCase().includes(normalized) ||
          deal.partnerName.toLowerCase().includes(normalized)
      );
    }

    return filtered;
  }, [deals, query, activeStatus]);

  // 8주 일정 — 캠페인을 만들면 바로 보여야 해서 서버 캐시 밖에서 따로 읽는다(api/deals/schedule).
  const queryClient = useQueryClient();
  const scheduleQuery = useQuery({
    queryKey: queryKeys.deals.schedule(),
    queryFn: async (): Promise<DealScheduleResponse> => {
      const res = await fetch("/api/deals/schedule");
      if (!res.ok) throw new Error("일정을 불러오지 못했습니다.");
      return res.json();
    },
    enabled: activeTab === "deals",
    // 캠페인은 다른 화면에서도 바뀐다 — 돌아올 때마다 새로 읽는다.
    refetchOnMount: "always",
  });
  const scheduleItems = scheduleQuery.data?.items;
  const schedule: DealScheduleState = scheduleItems
    ? { state: "ready", items: scheduleItems }
    : { state: scheduleQuery.isError ? "error" : "loading" };

  const [onlyVacant, setOnlyVacant] = useState(false);
  const gridDeals = useMemo(() => {
    if (!onlyVacant || !scheduleItems) return visibleDeals;
    const weeks = scheduleWeeks(new Date());
    const booked = new Set(
      scheduleItems
        .filter((item) => layoutDealSchedule([item], weeks).bars.length > 0)
        .map((item) => item.dealId),
    );
    // 접은(보류) 조건은 채울 일이 없다.
    return visibleDeals.filter((deal) => deal.status !== "DROPPED" && !booked.has(deal.id));
  }, [onlyVacant, scheduleItems, visibleDeals]);

  const [campaignDraft, setCampaignDraft] = useState<{ deal: DealRow; week: ScheduleWeek } | null>(null);
  const draftPeriod = campaignDraft ? defaultPeriodForWeek(campaignDraft.week, new Date()) : null;
  const clearAll = useCallback(() => {
    setOnlyVacant(false);
    clearFilters();
  }, [clearFilters]);

  // Fetch profitability data when the analysis tab is active.
  useEffect(() => {
    if (activeTab !== "profitability") return;

    const cancelledRef = { cancelled: false };
    void fetchProfitabilityDeals(cancelledRef);

    return () => {
      cancelledRef.cancelled = true;
    };
  }, [activeTab, fetchProfitabilityDeals]);

  // Alias fetchDealDetail to handleSelect for compatibility with other handlers
  const handleSelect = fetchDealDetail;

  useEffect(() => {
    const dealId = searchParams.get("dealId");
    if (!dealId) return;
    if (selectedDeal?.id === dealId && panelOpen) return;
    const target = initialDeals.find((deal) => deal.id === dealId);
    if (target) {
      const timer = setTimeout(() => {
        void handleSelect(target);
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [handleSelect, initialDeals, panelOpen, searchParams, selectedDeal?.id]);

  const handleProfitabilitySelect = useCallback(
    (row: DealProfitabilityRow) => {
      // Map profitability row to DealRow shape for handleSelect
      const dealRow: DealRow = {
        id: row.dealId,
        dealName: row.dealName,
        partnerName: row.partnerName,
        partnerId: "",
        costPrice: 0,
        sellingPrice: 0,
        status: "SOURCING",
        campaignCount: row.campaignCount,
        taskCount: 0,
        sellerCount: 0,
        createdAt: new Date().toISOString(),
      };
      handleSelect(dealRow);
    },
    [handleSelect]
  );

  return (
    <>
      <CrmShell>
        <section className="flex min-h-0 flex-1 flex-col px-5 pb-5 pt-5 md:px-8">
          {/* 테이블 카드 컨테이너 */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-panel-edge bg-card shadow-ambient">
            {/* 탭 & 조작 도구 인라인 배치 (CSV 제거) */}
            <section className="flex min-h-12 shrink-0 flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-border px-5 py-3">
              <Tabs value={activeTab} onValueChange={(v) => setFilter("tab", v)}>
                <TabsList className="h-9 bg-transparent p-0 shadow-none">
                  <TabsTrigger
                    value="deals"
                    className="h-9 rounded-none border-0 border-b-2 border-transparent bg-transparent px-3 text-xs text-muted-foreground shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none!"
                  >
                    판매 조건 목록
                  </TabsTrigger>
                  <TabsTrigger
                    value="profitability"
                    className="h-9 rounded-none border-0 border-b-2 border-transparent bg-transparent px-3 text-xs text-muted-foreground shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none!"
                  >
                    수익성 분석
                  </TabsTrigger>
                </TabsList>
              </Tabs>

              <div className="flex items-center gap-2">
                {activeTab === "deals" && scheduleItems ? (
                  <SegmentToggle
                    ariaLabel="일정 보기"
                    options={[
                      { value: "all", label: "전체" },
                      { value: "vacant", label: "8주 비어 있음" },
                    ]}
                    value={onlyVacant ? "vacant" : "all"}
                    onValueChange={(value) => setOnlyVacant(value === "vacant")}
                    className="shrink-0"
                  />
                ) : null}
                <InputGroup className="w-full sm:max-w-xs border border-well-edge bg-well shadow-well h-9 rounded-lg">
                  <InputGroupAddon>
                    <SearchIcon className="h-4 w-4 text-muted-foreground" />
                  </InputGroupAddon>
                  <InputGroupInput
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
                    placeholder="판매 조건 검색 (2글자 이상)"
                    aria-label="판매 조건 검색"
                    className="h-full text-xs md:text-xs"
                  />
                </InputGroup>
                <FilterPopover
                  filterConfig={dealFilterConfig}
                  filters={{ status: activeStatus }}
                  onFilterChange={(_, val) => setFilter("status", val)}
                  onClearAll={clearFilters}
                />
                <Button
                  size="sm"
                  className="rounded-lg h-9 px-4 text-xs"
                  onClick={() => setNewDealDialogOpen(true)}
                >
                  <PlusIcon className="h-3.5 w-3.5 mr-1" />
                  판매 조건 추가
                </Button>
              </div>
            </section>

            {/* 탭 콘텐츠 */}
            {activeTab === "deals" ? (
              <DealsGrid
                initialDeals={gridDeals}
                onSelect={handleSelect}
                isFiltered={deals.length > 0 && Boolean(query.trim() || activeStatus || onlyVacant)}
                filterQuery={query}
                onClearFilters={clearAll}
                schedule={schedule}
                onRetrySchedule={() => void scheduleQuery.refetch()}
                onCreateCampaign={(deal, week) => setCampaignDraft({ deal, week })}
              />
            ) : profitabilityLoading ? (
              <ListSkeleton label="수익성 불러오는 중" rows={8} className="p-5" />
            ) : (
              <DealProfitabilityTable
                deals={profitabilityDeals}
                onSelect={handleProfitabilitySelect}
              />
            )}
          </div>
        </section>
      </CrmShell>
  
        <DealsPanel
          deal={selectedDeal}
          open={panelOpen}
          onOpenChange={(open) => {
            setPanelOpen(open);
            if (!open) {
              setSelectedDeal(null);
              const dealId = searchParams.get("dealId");
              if (dealId) {
                const from = searchParams.get("from");
                const partnerId = searchParams.get("partnerId");
                const sellerId = searchParams.get("sellerId");

                if (from === "partners" && partnerId) {
                  router.push(`/partners?selectedPartner=${partnerId}`);
                } else if (from === "sellers" && sellerId) {
                  router.push(`/sellers?selectedSeller=${sellerId}`);
                } else {
                  const params = new URLSearchParams(searchParams.toString());
                  params.delete("dealId");
                  params.delete("section");
                  params.delete("from");
                  params.delete("partnerId");
                  params.delete("sellerId");
                  const queryString = params.toString();
                  router.push(`/deals${queryString ? `?${queryString}` : ""}`);
                }
              }
            }
          }}
          onUpdated={handleDealUpdated}
          onDeleted={handleDealDeleted}
        />

        {/* New Deal Registration Dialog */}
        <Dialog open={newDealDialogOpen} onOpenChange={setNewDealDialogOpen}>
          <FormDialogFrame
            title="신규 판매 조건"
            description="거래처 제안에 대한 판매 조건을 빠르게 등록합니다."
          >
            <DealCreationForm
              onSuccess={handleNewDealSuccess}
              onCancel={() => setNewDealDialogOpen(false)}
            />
          </FormDialogFrame>
        </Dialog>

        {/* 빈 주에서 만드는 캠페인 */}
        <Dialog open={campaignDraft != null} onOpenChange={(open) => !open && setCampaignDraft(null)}>
          {campaignDraft && draftPeriod ? (
            <FormDialogFrame title="신규 캠페인" aria-describedby={undefined}>
              <CampaignCreationForm
                key={`${campaignDraft.deal.id}-${campaignDraft.week.start}`}
                initialDealId={campaignDraft.deal.id}
                initialDealName={campaignDraft.deal.dealName}
                initialStartDate={draftPeriod.start}
                initialEndDate={draftPeriod.end}
                onCancel={() => setCampaignDraft(null)}
                onSuccess={() => {
                  setCampaignDraft(null);
                  void queryClient.invalidateQueries({ queryKey: queryKeys.deals.schedule() });
                  void queryClient.invalidateQueries({ queryKey: queryKeys.campaigns() });
                }}
              />
            </FormDialogFrame>
          ) : null}
        </Dialog>

        {/* CSV Import Dialog */}
        <CSVImportDialog
          open={importDialogOpen}
          onOpenChange={setImportDialogOpen}
          entityType="deals"
          onImportComplete={() => {
            window.location.reload();
          }}
        />
      </>
  );
}
