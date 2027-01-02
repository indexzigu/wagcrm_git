"use client";

import { useState } from "react";
import { ExternalLink } from "lucide-react";

import { Photo } from "@/components/mobile/mobile-campaign-parts";
import { Button } from "@/components/ui/button";
import { formatSnsHandle, sellerChannelHref } from "@/lib/channel-url";
import { campaignStatusLabels, snsTypeLabels, type SellerSummary } from "@/lib/crm-types";
import { formatDateRange } from "@/lib/date-utils";
import { displayLabel } from "@/lib/display-label";
import { filterNotionTemp } from "@/lib/notion-temp-filter";
import { campaignRecency, formatFollowerCount } from "@/lib/partner-seller-display";
import { sellerDisplayName } from "@/lib/seller-display-name";
import { DockedPane, PaneFigure, PaneRows } from "./docked-pane";

/** 칸에 보이는 최근 캠페인 수. 나머지는 「전체 정보」에 있다. */
const RECENT_LIMIT = 4;

/** 셀러 목록 옆 정보 칸 — 표에서 뺀 「정보 갱신」이 여기 산다. */
export function SellerQuickPane({
  seller,
  staleDays,
  onClose,
  onOpenFull,
}: {
  seller: SellerSummary;
  /** 이 일수를 넘긴 수집은 재수집 후보로 알린다. */
  staleDays: number;
  onClose: () => void;
  onOpenFull: () => void;
}) {
  const [now] = useState(() => Date.now());
  const name = sellerDisplayName({ name: seller.name, alias: seller.alias ?? null });
  const href = sellerChannelHref(seller);
  const handle = filterNotionTemp(seller.snsHandle);
  const syncedDays = seller.lastSyncedAt
    ? Math.floor((now - new Date(seller.lastSyncedAt).getTime()) / 86_400_000)
    : null;
  const campaigns = seller.campaigns ?? [];

  return (
    <DockedPane
      sticky
      label="셀러 정보"
      photo={<Photo src={seller.profilePicUrl} name={name} className="size-11 rounded-full text-base" />}
      title={name}
      meta={[displayLabel(snsTypeLabels, seller.snsType), handle ? formatSnsHandle(seller.snsType, handle) : null]
        .filter(Boolean)
        .join(" ")}
      onClose={onClose}
      footer={
        <>
          {href ? (
            <Button variant="outline" asChild>
              <a href={href} target="_blank" rel="noopener noreferrer">
                <ExternalLink data-icon="inline-start" aria-hidden="true" />
                채널 열기
              </a>
            </Button>
          ) : null}
          <Button variant="outline" onClick={onOpenFull}>
            전체 정보
          </Button>
        </>
      }
    >
      <PaneFigure label="팔로워">{formatFollowerCount(seller.currentFollowers ?? 0)}</PaneFigure>
      <PaneRows
        rows={[
          { label: "카테고리", value: seller.category || "—" },
          { label: "지금", value: campaignRecency(seller.campaigns, now, seller)?.label ?? "—" },
          { label: "평가", value: seller.fitLevel || "—" },
          { label: "AI 점수", value: seller.aiComposite ?? "미분석" },
          {
            label: "정보 갱신",
            value: syncedDays === null ? "미수집" : syncedDays <= 0 ? "오늘" : `${syncedDays}일 전`,
            tone: syncedDays === null || syncedDays > staleDays ? "caution" : undefined,
          },
        ]}
      />
      {campaigns.length > 0 ? (
        <section className="mt-3">
          <h3 className="mb-0.5 text-[13px] font-medium text-foreground">캠페인</h3>
          <ul>
            {campaigns.slice(0, RECENT_LIMIT).map((campaign) => (
              <li key={campaign.id} className="flex items-baseline justify-between gap-3 py-1.5 text-[13px]">
                <span className="min-w-0 truncate text-foreground" title={campaign.dealName}>
                  {campaign.dealName}
                </span>
                <span
                  className="shrink-0 text-xs tabular-nums text-muted-foreground"
                  title={campaignStatusLabels[campaign.status]}
                >
                  {campaign.periodUnset ? "미정" : formatDateRange(campaign.startDate, campaign.endDate)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </DockedPane>
  );
}
