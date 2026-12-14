"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Link2 } from "lucide-react";
import { dealStatusLabels } from "@/lib/crm-types";
import { displayLabel } from "@/lib/display-label";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type DealLinkSectionProps = {
  dealId: string | null;
  dealName: string | null;
  brandName: string | null;
  partnerName?: string | null;
  dealStatus: string | null;
  onLinkDeal?: () => void;
  /**
   * 품목으로 함께 파는 다른 판매 조건 id(대표 판매 조건 제외). 여러 상품을 한 캠페인·한 정산으로
   * 파는 기획전이 한 상품짜리로 읽히지 않게 이름·브랜드를 대표 아래에 함께 보인다.
   */
  extraDealIds?: readonly string[];
};

const EXTRA_DEALS_PREVIEW = 3;

type ExtraDeal = { id: string; dealName: string; brandName: string | null };

/** 다른 판매 조건의 이름·브랜드를 읽는다. 읽지 못한 것은 조용히 빠진다(건수는 id 기준이라 그대로다). */
function useExtraDeals(ids: readonly string[]): ExtraDeal[] {
  const key = ids.join(",");
  // 결과를 요청한 목록(key)과 함께 둔다 — 패널이 다른 캠페인으로 넘어가면 앞 캠페인 목록을 보이지 않는다.
  const [loaded, setLoaded] = useState<{ key: string; deals: ExtraDeal[] }>({ key: "", deals: [] });
  useEffect(() => {
    let active = true;
    const targetIds = key ? key.split(",") : [];
    const run = async () => {
      const results = await Promise.all(
        targetIds.map(async (id) => {
          try {
            const response = await fetch(`/api/deals/${id}`);
            if (!response.ok) return null;
            const data = (await response.json()) as { dealName?: unknown; brandName?: unknown };
            if (typeof data.dealName !== "string") return null;
            return {
              id,
              dealName: data.dealName,
              brandName: typeof data.brandName === "string" && data.brandName.trim() ? data.brandName : null,
            };
          } catch {
            return null;
          }
        }),
      );
      if (active) {
        setLoaded({ key, deals: results.filter((deal): deal is ExtraDeal => deal !== null) });
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [key]);
  return key && loaded.key === key ? loaded.deals : [];
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function DealLinkSection({
  dealId,
  dealName,
  brandName,
  partnerName,
  dealStatus,
  onLinkDeal,
  extraDealIds = [],
}: DealLinkSectionProps) {
  const extraDeals = useExtraDeals(dealId ? extraDealIds : []);
  // 펼침 상태도 목록에 묶는다 — 다른 캠페인으로 넘어가면 다시 접힌 상태로 시작한다.
  const extraKey = extraDealIds.join(",");
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const showAllExtras = expandedKey === extraKey;
  const setShowAllExtras = (next: boolean) => setExpandedKey(next ? extraKey : null);
  // 옆 셀러 칸과 한 줄에 놓여 있어 열 줄씩 늘어나면 패널이 길어진다 — 처음엔 몇 개만 보인다.
  const visibleExtras = showAllExtras ? extraDeals : extraDeals.slice(0, EXTRA_DEALS_PREVIEW);
  const hiddenExtraCount = extraDeals.length - visibleExtras.length;
  const dealCount = dealId ? 1 + extraDealIds.length : 0;

  return (
    <div className="space-y-2 rounded-2xl border border-border bg-card p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h3 className="text-xs font-semibold text-foreground">
            연결된 판매 조건 ({dealCount}건)
          </h3>
          {dealStatus && (
            <Badge className="bg-slate-100 text-slate-700 text-[10px] font-medium px-2 py-0 h-5">
              {displayLabel(dealStatusLabels, dealStatus)}
            </Badge>
          )}
        </div>
        {onLinkDeal && (
          <Button
            variant="outline"
            className="h-6 text-[10px] px-2 py-0 gap-0.5 rounded-md border-border/70 text-muted-foreground inline-flex items-center"
            onClick={onLinkDeal}
          >
            <Link2 className="size-2.5" />
            <span>연결</span>
          </Button>
        )}
      </div>

      {dealId ? (
        <div className="group rounded-xl border border-border/50 bg-white hover:bg-slate-50/50 transition-colors p-3 flex items-center justify-between">
          <div className="flex items-center min-w-0 gap-2.5">
            <Badge variant="outline" className="h-5 px-2 text-[10px] font-normal text-muted-foreground bg-slate-50 border-border/70 rounded-md shrink-0">
              판매 조건
            </Badge>
            <span className="font-semibold text-[11px] text-foreground truncate">
              {dealName}
            </span>
            {brandName && (
              <div className="flex items-center gap-1.5 shrink-0">
                <Badge variant="outline" className="h-5 px-2 text-[10px] font-normal text-muted-foreground bg-slate-50 border-border/70 rounded-md">
                  브랜드
                </Badge>
                <span className="text-[11px] text-muted-foreground truncate">{brandName}</span>
              </div>
            )}
            {partnerName && (
              <div className="flex items-center gap-1.5 shrink-0">
                <Badge variant="outline" className="h-5 px-2 text-[10px] font-normal text-muted-foreground bg-slate-50 border-border/70 rounded-md">
                  거래처
                </Badge>
                <span className="text-[11px] text-muted-foreground truncate">{partnerName}</span>
              </div>
            )}
          </div>
          {dealStatus && (
            <Badge className="bg-slate-100 text-slate-700 hover:bg-slate-100 text-[11px] font-semibold px-2.5 py-1 rounded-md shrink-0 border-0 shadow-none">
              {displayLabel(dealStatusLabels, dealStatus)}
            </Badge>
          )}
        </div>
      ) : null}
      {dealId && extraDeals.length > 0 ? (
        <ul className="space-y-1.5" aria-label="품목으로 함께 파는 판매 조건">
          {visibleExtras.map((deal) => (
            <li
              key={deal.id}
              className="flex min-w-0 items-center gap-2.5 rounded-xl border border-border/50 bg-white px-3 py-2"
            >
              <span className="truncate text-[11px] font-medium text-foreground">{deal.dealName}</span>
              {deal.brandName ? (
                <span className="shrink-0 truncate text-[11px] text-muted-foreground">{deal.brandName}</span>
              ) : null}
            </li>
          ))}
          {hiddenExtraCount > 0 || showAllExtras ? (
            <li>
              <button
                type="button"
                onClick={() => setShowAllExtras(!showAllExtras)}
                className="rounded px-1 text-[11px] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                {showAllExtras ? "접기" : `외 ${hiddenExtraCount}건 더 보기`}
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
      {dealId ? null : (
        <div className="flex items-center justify-center rounded-xl border border-dashed border-slate-200 p-6 bg-slate-50/30">
          <p className="text-xs text-slate-500">연결된 판매 조건 없음</p>
        </div>
      )}
    </div>
  );
}
