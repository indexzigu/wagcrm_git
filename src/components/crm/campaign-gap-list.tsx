"use client";

import { CircleAlert } from "lucide-react";
import { badgeSizeClassName } from "@/components/ui/badge";
import { getCampaignGaps, type CampaignGapKey, type CampaignGapTone } from "@/lib/campaign-gaps";
import type { CampaignRow } from "@/lib/crm-types";
import { cn } from "@/lib/utils";

/**
 * 캠페인 상세 패널의 「빠진 것」 목록 — 실행 단계(제안~정산대기)에서 단계 체크리스트 자리를 대신한다
 * (오너 A안 2026-12-06, 근거 `campaign-gaps.ts` doc).
 *
 * 빠진 것이 없으면 **구역 자체를 그리지 않는다** — 「다 됐음」 상자를 남기면 매번 보이는 빈 칸이
 * 되어 체크리스트와 같은 이유로 무시된다. 배지 색은 판매 관리 카드와 같은 토큰을 쓴다
 * (같은 값이면 같은 색).
 */
const GAP_TONE_CLASS: Record<CampaignGapTone, string> = {
  caution: "text-status-caution bg-status-caution-bg",
  info: "text-status-info bg-status-info/10",
};

type CampaignGapListProps = {
  campaign: Pick<
    CampaignRow,
    "status" | "startDate" | "salesChannel" | "isOrderRegistered" | "actualSales" | "periodUnset"
  >;
  /** 다른 구역이 이미 보여 주는 항목(예: 「오픈 준비」 — `GAPS_OWNED_BY_LAUNCH_READINESS`). */
  omit?: ReadonlySet<CampaignGapKey>;
};

export function CampaignGapList({ campaign, omit }: CampaignGapListProps) {
  const gaps = getCampaignGaps(campaign).filter((gap) => !omit?.has(gap.key));
  if (gaps.length === 0) return null;

  return (
    <section
      aria-labelledby="campaign-gap-list-title"
      className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-soft-sm"
    >
      <h3 id="campaign-gap-list-title" className="flex items-center text-sm font-semibold text-foreground">
        <CircleAlert className="mr-2 size-4 text-muted-foreground" aria-hidden="true" />
        빠진 것 {gaps.length}건
      </h3>
      <ul className="space-y-2">
        {gaps.map((gap) => (
          <li key={gap.key} className="flex items-start gap-2">
            <span className={cn("mt-0.5 shrink-0", badgeSizeClassName.compact, GAP_TONE_CLASS[gap.tone])}>
              {gap.label}
            </span>
            <p className="text-xs leading-5 text-muted-foreground">{gap.hint}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
