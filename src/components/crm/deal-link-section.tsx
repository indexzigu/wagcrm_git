"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { dealStatusLabels } from "@/lib/crm-types";
import { DefinitionRow } from "./definition-row";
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
  // 열 줄씩 늘어나면 패널이 길어진다 — 처음엔 몇 개만 보인다.
  const visibleExtras = showAllExtras ? extraDeals : extraDeals.slice(0, EXTRA_DEALS_PREVIEW);
  const hiddenExtraCount = extraDeals.length - visibleExtras.length;
  const dealCount = dealId ? 1 + extraDealIds.length : 0;

  return (
    <DefinitionRow
        label="판매 조건"
        action={
          onLinkDeal ? (
            <Button variant="ghost" size="sm" aria-label={dealId ? "판매 조건 바꾸기" : "판매 조건 연결"} onClick={onLinkDeal}>
              {dealId ? "바꾸기" : "연결"}
            </Button>
          ) : null
        }
      >
        {dealId ? (
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-semibold" title={dealName ?? undefined}>
              {dealName}
            </span>
            {[...new Set([brandName, partnerName].filter(Boolean))].map((name) => (
              <span key={name} className="shrink-0 text-muted-foreground">
                {name}
              </span>
            ))}
            {dealStatus ? (
              <Badge variant="secondary" size="count">
                {displayLabel(dealStatusLabels, dealStatus)}
              </Badge>
            ) : null}
            {dealCount > 1 ? (
              <span className="shrink-0 tabular-nums text-muted-foreground">모두 {dealCount}건</span>
            ) : null}
          </div>
        ) : (
          <span className="text-muted-foreground">없음</span>
        )}
        {dealId && extraDeals.length > 0 ? (
          <ul className="mt-1.5 space-y-1" aria-label="품목으로 함께 파는 판매 조건">
            {visibleExtras.map((deal) => (
              <li key={deal.id} className="flex min-w-0 items-center gap-2">
                <span className="truncate" title={deal.dealName}>{deal.dealName}</span>
                {deal.brandName ? (
                  <span className="shrink-0 text-muted-foreground">{deal.brandName}</span>
                ) : null}
              </li>
            ))}
            {hiddenExtraCount > 0 || showAllExtras ? (
              <li>
                <button
                  type="button"
                  onClick={() => setShowAllExtras(!showAllExtras)}
                  className="min-h-6 rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {showAllExtras ? "접기" : `외 ${hiddenExtraCount}건 더 보기`}
                </button>
              </li>
            ) : null}
          </ul>
        ) : null}
    </DefinitionRow>
  );
}
