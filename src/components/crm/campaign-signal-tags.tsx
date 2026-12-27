import type { ReactNode } from "react";

import { getCampaignAction, summarizeCampaignAction, type CampaignActionSummary } from "@/lib/campaign-actions";
import { GAPS_OWNED_BY_LAUNCH_READINESS, getCampaignGaps, type CampaignGapTone } from "@/lib/campaign-gaps";
import type { CampaignRow } from "@/lib/crm-types";
import { cn } from "@/lib/utils";

// 칸반 카드(`campaign-card.tsx`)와 같은 색 짝이다. 색만으로 말하지 않는다 — 「지연」·「N일 남음」이 글자로 있다.
const actionToneClass: Record<CampaignActionSummary["tone"], string> = {
  overdue: "bg-status-urgent-bg text-status-urgent-text",
  soon: "bg-status-caution-bg text-status-caution",
  plain: "bg-slate-100 text-slate-700",
};

const gapToneClass: Record<CampaignGapTone, string> = {
  caution: "bg-status-caution-bg text-status-caution",
  info: "bg-status-info/10 text-status-info",
};

function Tag({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span className={cn("inline-flex h-5 shrink-0 items-center rounded-md px-1.5 text-xs font-medium tabular-nums", className)}>
      {children}
    </span>
  );
}

/** 빠진 것(채널·주문관리·총거래액) — 판정 정본은 `campaign-gaps.ts`. 없으면 아무것도 그리지 않는다. */
export function CampaignGapTags({ campaign, now }: { campaign: CampaignRow; now: Date }) {
  return getCampaignGaps(campaign, now).map((gap) => (
    <Tag key={gap.key} className={gapToneClass[gap.tone]}>
      {gap.label}
    </Tag>
  ));
}

/** 테이블 「다음 할 일」 칸 — 카드 아래 신호 줄과 같은 내용(할 일 · 빠진 것 · 정체). */
export function CampaignSignalTags({ campaign, now }: { campaign: CampaignRow; now: Date }) {
  const summary = summarizeCampaignAction(campaign, now);
  const gaps = getCampaignGaps(campaign, now);
  const action = getCampaignAction(campaign, now);
  const showStagnant =
    action.isStagnant && Boolean(action.stagnantDays) && !gaps.some((gap) => GAPS_OWNED_BY_LAUNCH_READINESS.has(gap.key));

  if (!summary && gaps.length === 0 && !showStagnant) return <span className="text-muted-foreground">-</span>;
  return (
    <div className="flex items-center gap-1">
      {summary ? <Tag className={actionToneClass[summary.tone]}>{summary.text}</Tag> : null}
      <CampaignGapTags campaign={campaign} now={now} />
      {showStagnant ? <Tag className={gapToneClass.caution}>정체 {action.stagnantDays}일</Tag> : null}
    </div>
  );
}
