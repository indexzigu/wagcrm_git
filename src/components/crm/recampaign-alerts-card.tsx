"use client";

// F1 재캠페인 적기 카드 (GROWTH_FLYWHEEL_PLAN.md §F1) — 읽기 전용 알림 + 승인함 기안(Phase B).
// DUE 셀러는 "기안" 버튼으로 ActionProposal(add_entity_memo)을 승인 대기함에 올린다. 승인 시
// 셀러에 재접촉 결정이 메모로 기록되고, 이미 열린 기안이 있으면 버튼 대신 "기안됨"으로 표시한다
// (버튼↔상태 자리는 후보 목록과 같은 `ProposalSlot` — 같은 폭, 승인함 링크는 별도).
// 대시보드에서 영업 관리(/outreach)로 이관되며 GET /api/recampaign-alerts에서 스스로 데이터를 조회한다.

import * as React from "react";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import type { RecampaignAlert } from "@/lib/recampaign-timing";
import { HelpTip } from "./help-tip";
import { ProposalSlot } from "./match-candidate-row";

const TIMING_HELP =
  "셀러마다 지난 캠페인 시작 간격의 가운데 값으로 다음 제안 시기를 계산합니다. 시기가 지난 셀러는 기안을 올려 승인함으로 보낼 수 있습니다. 주기와 진행 횟수는 셀러에 마우스를 올리면 보입니다.";

export function RecampaignAlertsCard({ className }: { className?: string }) {
  const [alerts, setAlerts] = React.useState<RecampaignAlert[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  // 서버가 이미 알던 기안 셀러 + 이번 세션에서 방금 기안한 셀러를 합쳐 버튼 상태를 관리
  const [proposed, setProposed] = React.useState<Set<string>>(() => new Set());
  const [pendingId, setPendingId] = React.useState<string | null>(null);

  React.useEffect(() => {
    async function fetchAlerts() {
      try {
        const res = await fetch("/api/recampaign-alerts");
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error ?? "재캠페인 알림을 불러오지 못했습니다.");
        setAlerts(data.alerts ?? []);
        setProposed(new Set<string>(data.proposedSellerIds ?? []));
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "재캠페인 알림 조회 중 오류가 발생했습니다.");
      } finally {
        setLoading(false);
      }
    }
    fetchAlerts();
  }, []);

  // 로딩 중엔 skeleton 대신 null — 알림 0건이면 카드 자체가 사라지므로,
  // skeleton을 보여줬다 즉시 제거되는 레이아웃 깜빡임이 더 나쁘다.
  if (loading) return null;
  if (loadError) {
    return (
      <div className={cn("rounded-xl border border-border bg-card shadow-soft-sm px-4 py-3", className)}>
        <p className="text-[11px] text-[var(--status-urgent)]">재캠페인 적기 알림: {loadError}</p>
      </div>
    );
  }
  if (alerts.length === 0) return null;

  const handlePropose = async (sellerId: string, sellerName: string) => {
    if (pendingId) return;
    setPendingId(sellerId);
    try {
      const res = await fetch("/api/recampaign-proposals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sellerId }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error ?? "기안 생성에 실패했습니다.");
      }
      // created든 skipped(이미 존재)든 결과적으로 열린 기안이 있으므로 '기안됨'으로 표시
      setProposed((prev) => new Set(prev).add(sellerId));
      toast.success(
        data?.skipped
          ? `${sellerName}: 이미 승인 대기 중인 기안이 있습니다.`
          : `${sellerName} 재캠페인 기안을 승인함에 올렸습니다.`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "기안 생성 중 오류가 발생했습니다.");
    } finally {
      setPendingId(null);
    }
  };

  return (
    <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border border-border bg-card px-4 py-2 shadow-soft-sm", className)}>
      <span className="text-xs font-semibold text-foreground">재캠페인 적기</span>
      <span className="text-xs tabular-nums text-muted-foreground">{alerts.length}</span>
      <HelpTip label="재캠페인 적기" text={TIMING_HELP} className="-ml-1" />
      <ul className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {alerts.slice(0, 8).map((alert) => (
          <li
            key={alert.sellerId}
            // 주기·횟수·일정은 줄을 늘리지 않고 올렸을 때만 보인다(목록은 셀러 한 명에 한 줄).
            title={[
              `${alert.medianIntervalDays}일 주기 · ${alert.runCount}회 진행`,
              alert.availabilityNote ? `일정: ${alert.availabilityNote}` : null,
            ].filter(Boolean).join("\n")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-muted/60 pl-3 pr-3 text-xs"
          >
            <span className="max-w-40 truncate font-medium text-foreground">{alert.sellerName}</span>
            <span className={alert.state === "DUE" ? "font-semibold text-status-caution-text" : "text-slate-600"}>
              {alert.state === "DUE" ? `${-alert.daysUntilDue}일 경과` : `${alert.daysUntilDue}일 후`}
            </span>
            {alert.state === "DUE" && (
              <ProposalSlot
                align="end"
                proposed={proposed.has(alert.sellerId)}
                pending={pendingId === alert.sellerId}
                onPropose={() => handlePropose(alert.sellerId, alert.sellerName)}
              />
            )}
          </li>
        ))}
      </ul>
      {alerts.length > 8 && (
        <span className="text-xs text-muted-foreground" title="나머지는 셀러 목록에서 볼 수 있습니다">외 {alerts.length - 8}명</span>
      )}
    </div>
  );
}
