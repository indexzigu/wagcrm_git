"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useFilterParams } from "@/hooks/use-filter-params";
import { PlusIcon, SearchIcon, Loader2, Building2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DataEmpty } from "@/components/ui/empty";
import { usePartners } from "@/hooks/usePartners";

import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import type { DashboardData, PartnerSummary } from "@/lib/crm-types";
import type { PartnerActivityResponse } from "@/lib/partner-activity";
import { queryKeys } from "@/lib/query-keys";
import { filterBySearchText } from "@/lib/search-filter";
import { formatBusinessNumber } from "@/lib/format";
import { CrmShell } from "./crm-shell";
import { DataSourceBanner } from "./data-source-banner";
import { PartnerWorkspace, type PartnerActivityState } from "./partner-workspace";
import { PartnersPanel } from "./partners-panel";

type PartnerRow = PartnerSummary;

type PartnersManagementProps = {
  initialPartners: PartnerRow[];
  dataSource?: DashboardData["dataSource"];
  dataSourceMessage?: string;
};

export function PartnersManagement({
  initialPartners,
  dataSource,
  dataSourceMessage,
}: PartnersManagementProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { filters, setFilter } = useFilterParams();
  const query = filters.q || "";

  const {
    partners,
    selectedPartner,
    setSelectedPartner,
    partnerPanelMode,
    setPartnerPanelMode,
    updatePartnerField,
    handlePartnerUpdated,
    handlePartnerCreated,
    handlePartnerDeleted,
    syncBusinessInfo,
    uploadBusinessCardOcr,
    submitContact,
    updateContact,
    deleteContact,
  } = usePartners(initialPartners);

  const [localQuery, setLocalQuery] = useState(query);
  const isComposingRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sync local query when URL param changes externally
  useEffect(() => {
    // Intentional state sync: the input keeps an IME-safe local draft while URL params stay canonical.
     
    setLocalQuery(query);
  }, [query]);

  // Debounced search
  const debouncedSetFilter = useCallback(
    (value: string) => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        if (!isComposingRef.current) {
          setFilter("q", value);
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

  const routeSelectedPartnerId = filters.selectedPartner || filters.partnerId;
  const routeSelectedPartner = useMemo(
    () => partners.find((p) => p.id === routeSelectedPartnerId) ?? null,
    [partners, routeSelectedPartnerId],
  );
  const activePartner = routeSelectedPartner ?? selectedPartner;

  // Sync url partnerId / selectedPartner to open panel
  useEffect(() => {
    if (routeSelectedPartner) {
      // Intentional URL-driven panel sync for deep links.
       
      setSelectedPartner(routeSelectedPartner);
      setPartnerPanelMode("view");
    }
  }, [routeSelectedPartner, setSelectedPartner, setPartnerPanelMode]);

  // 거래 현황 — 목록의 서버 캐시와 따로, 화면에 들어올 때마다 새로 읽는다(api/partners/activity).
  const activityQuery = useQuery({
    queryKey: queryKeys.partnerActivity(),
    queryFn: async (): Promise<PartnerActivityResponse> => {
      const res = await fetch("/api/partners/activity");
      if (!res.ok) throw new Error("거래 현황을 불러오지 못했습니다.");
      return res.json();
    },
    refetchOnMount: "always",
  });
  const activity: PartnerActivityState = activityQuery.data
    ? { state: "ready", partners: activityQuery.data.partners }
    : { state: activityQuery.isError ? "error" : "loading" };

  const visiblePartners = useMemo(
    () =>
      filterBySearchText(partners, query, (p) => [
        p.name,
        ...(p.businessNumber ? [p.businessNumber, formatBusinessNumber(p.businessNumber)] : []),
        ...(p.contacts ?? []).flatMap((c) => [c.name, c.phoneNumber ?? "", c.email ?? ""]),
      ]),
    [partners, query],
  );

  // 오른쪽에 펼친 거래처. 편집 패널이 열려 있으면 그 거래처, 아니면 마지막에 고른 거래처, 없으면 맨 위.
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const busyFirst = useMemo(() => {
    // 현황을 읽는 중에는 비워 둔다 — 먼저 펼친 거래처가 곧바로 다른 거래처로 바뀌지 않게.
    if (activityQuery.isPending) return null;
    const data = activityQuery.data?.partners;
    return visiblePartners.find((p) => data?.[p.id]) ?? visiblePartners[0] ?? null;
  }, [activityQuery.data, activityQuery.isPending, visiblePartners]);
  const focusedPartner =
    activePartner ?? visiblePartners.find((p) => p.id === focusedId) ?? busyFirst;

  return (
    <CrmShell>
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden px-5 pb-5 pt-5 md:px-8">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-ambient">
          {dataSource === "mock" && dataSourceMessage ? (
            <div className="px-5 pt-5">
              <DataSourceBanner message={dataSourceMessage} />
            </div>
          ) : null}
          {/* 카드 도구줄 — 검색 + 신규 거래처(페이지 머리 없음, 2026-10-21 오너). 찾기는 목록 위(왼쪽), 만들기는 오른쪽. */}
          <section className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-5 py-2">
            <InputGroup className="w-54 shrink-0 border border-slate-200 bg-white h-9 rounded-lg shadow-soft-sm">
              <InputGroupAddon>
                {localQuery !== query ? (
                  <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin text-muted-foreground" />
                ) : (
                  <SearchIcon aria-hidden="true" className="h-4 w-4 text-slate-500" />
                )}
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
                placeholder="거래처 검색"
                aria-label="거래처 검색"
                className="h-full border-0 focus-visible:ring-0 text-xs md:text-xs"
              />
            </InputGroup>
            {/* 검색 상태 스크린리더 고지 (4.1.3) */}
            <span className="sr-only" role="status" aria-live="polite">
              {localQuery !== query ? "검색 중" : `거래처 ${visiblePartners.length}개`}
            </span>
            <Button
              size="sm"
              className="shrink-0 rounded-lg h-9 text-xs"
              onClick={() => {
                setSelectedPartner(null);
                setPartnerPanelMode("create");
              }}
            >
              <PlusIcon aria-hidden="true" data-icon="inline-start" />
              신규 거래처
            </Button>
          </section>

          {partners.length === 0 && !query ? (
            <div className="flex h-64 items-center justify-center">
              <DataEmpty
                icon={Building2}
                title="등록된 거래처 없음"
                description="거래처를 추가하여 관리하세요."
              >
                <Button
                  size="sm"
                  onClick={() => {
                    setSelectedPartner(null);
                    setPartnerPanelMode("create");
                  }}
                >
                  <PlusIcon className="mr-1 h-3.5 w-3.5" />
                  신규 거래처 등록
                </Button>
              </DataEmpty>
            </div>
          ) : (
            <PartnerWorkspace
              partners={visiblePartners}
              activity={activity}
              selected={focusedPartner}
              query={query}
              onSelect={(partner) => setFocusedId(partner.id)}
              onEdit={(partner) => {
                setPartnerPanelMode("view");
                setSelectedPartner(partner);
              }}
              onRetry={() => void activityQuery.refetch()}
            />
          )}
        </div>
      </section>

      {/* Side Panels */}
      <PartnersPanel
        partner={activePartner}
        open={activePartner !== null || partnerPanelMode === "create"}
        onOpenChange={(open) => {
          if (!open) {
            if (activePartner) setFocusedId(activePartner.id);
            setSelectedPartner(null);
            setPartnerPanelMode("view");
            if (routeSelectedPartnerId) {
              const from = searchParams.get("from");
              const dealId = searchParams.get("dealId");
              if (from === "deals" && dealId) {
                router.push(`/deals?dealId=${dealId}`);
              } else {
                const params = new URLSearchParams(searchParams.toString());
                params.delete("selectedPartner");
                params.delete("partnerId");
                params.delete("from");
                params.delete("dealId");
                const queryString = params.toString();
                router.push(`/partners${queryString ? `?${queryString}` : ""}`);
              }
            }
          }
        }}
        mode={partnerPanelMode}
        onUpdated={handlePartnerUpdated}
        onCreated={handlePartnerCreated}
        onDeleted={handlePartnerDeleted}
        onSyncBusinessInfo={syncBusinessInfo}
        onUploadBusinessCardOcr={uploadBusinessCardOcr}
        onSubmitContact={submitContact}
        onUpdateContact={updateContact}
        onDeleteContact={deleteContact}
        onPatchPartner={updatePartnerField}
      />
    </CrmShell>
  );
}
