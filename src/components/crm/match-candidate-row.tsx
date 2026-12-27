"use client";

// 딜↔셀러 후보 행의 공통 표시 규약 — 두 진입점이 같은 어휘·같은 색을 쓰게 한다.
//
// 색 규약(P8): 「거래 리듬」은 셀러 목록 열과 동일하게 **휴면만 유채색**, 건강·제외는
// 무채색, 판정 불가는 대시다. 이 행에는 이미 사유 배지와 우선순위 배지가 있어 세 번째
// hue 를 상시로 얹으면 D2 가 회수한 "행당 무지개"가 재발한다.
// ⛔ `fitLevel` 과 거래 리듬을 하나의 점수로 합치지 않는다(D10) — 나란히 둔다.

import Link from "next/link";
import { useUserRole } from "@/hooks/use-user-role";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StatusDot } from "@/components/crm/status-dot";
import { cn } from "@/lib/utils";
import { MATCH_REASON_LABEL, type MatchReason } from "@/lib/deal-seller-matching";
import { DORMANCY_TIER_LABEL, type DormancyVerdict } from "@/lib/seller-dormancy";

export function MatchReasonBadge({ reason }: { reason: MatchReason }) {
  return (
    <Badge
      variant="outline"
      className="h-5 px-1.5 text-[10px] font-normal text-muted-foreground bg-slate-50 border-border/70 rounded-md shrink-0"
    >
      {MATCH_REASON_LABEL[reason]}
    </Badge>
  );
}

/** D3 — 쌍 매출이 문턱 이상. 정렬 상단 + 이 배지까지가 전부다(필터 아님). */
export function PriorityBadge() {
  return (
    <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold bg-status-caution-bg text-status-caution shrink-0">
      우선검토
    </span>
  );
}

/**
 * 「기안」 버튼 ↔ 「기안됨」 상태 자리 — 딜→셀러 후보·셀러→딜 후보·재캠페인 적기 카드 공용.
 *
 * 상태 표시 기준(오너 확정 2026-10-08):
 * - 두 상태가 **같은 고정 폭·높이의 자리**를 쓴다(⑥) — 종전엔 버튼이 「기안됨 · 승인함에서 확인」
 *   문장으로 바뀌며 폭이 두 배가 돼 같은 줄의 이름이 잘려 나갔다.
 * - 「기안됨」은 정상 진행이라 무채색 점 + 낱말(성공색 금지, P8 §2).
 * - 승인함 이동은 상태 낱말이 아니라 옆의 별도 링크 「승인함」이 맡는다(④).
 */
export function ProposalSlot({
  proposed,
  pending,
  onPropose,
  align = "end",
}: {
  proposed: boolean;
  pending: boolean;
  onPropose: () => void;
  align?: "start" | "end";
}) {
  const isOperator = useUserRole() === "operator";
  return (
    <span
      className={cn(
        "inline-flex h-6 w-24 shrink-0 items-center",
        align === "end" ? "justify-end" : "justify-start",
      )}
    >
      {proposed ? (
        <span className="inline-flex items-center gap-1.5">
          <StatusDot tone="neutral" label="기안됨" className="text-[10px]" />
          {!isOperator && (
            <Link
              href="/approvals"
              // 누를 면적 24px(WCAG 2.5.8) — 10px 글자만으로는 14px 남짓이다.
              className="inline-flex h-6 items-center rounded-sm px-1 text-[10px] font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring"
            >
              승인함
            </Link>
          )}
        </span>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="h-6 px-2 text-[10px]"
          disabled={pending}
          onClick={onPropose}
        >
          {pending ? "기안 중..." : "기안"}
        </Button>
      )}
    </span>
  );
}

export function DormancyBadge({ verdict }: { verdict: DormancyVerdict }) {
  // 건강은 할 일이 없다 — 낱말 대신 「—」(상태 낱말 기준 2026-10-08, 셀러 목록 「거래 리듬」 열과 같다).
  if (verdict.tier === "HEALTHY") {
    return (
      <span className="text-[10px] text-slate-500" title={`마지막 진행 시작 후 ${verdict.daysSinceLastRun}일 경과`}>
        —
      </span>
    );
  }
  if (verdict.tier === "UNKNOWN") {
    // 과거 진행 0건은 '판정 불가'다 — 0일(=건강)로 그리지 않는다.
    return (
      <span className="text-[10px] text-slate-500" title="판정에 필요한 과거 진행 기록이 없습니다">
        {DORMANCY_TIER_LABEL.UNKNOWN}
      </span>
    );
  }
  return (
    <span
      className={cn(
        "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold shrink-0",
        verdict.tier === "DORMANT"
          ? "bg-status-caution-bg text-status-caution"
          : "border border-slate-200 bg-slate-100 text-slate-600",
      )}
      title={`마지막 진행 시작 후 ${verdict.daysSinceLastRun}일 경과`}
    >
      {DORMANCY_TIER_LABEL[verdict.tier]}
    </span>
  );
}

/**
 * 만원 단위 표기.
 * ⚠️ **미입력(null)일 때 호출부가 아예 부르지 않는다** — 0원으로 그리면 "실적 없음"으로
 * 오독된다(판정 보류와 실적 0은 다르다).
 */
export function formatPairSales(amount: number): string {
  return `${Math.round(amount / 10_000).toLocaleString()}만원`;
}

/** 경과일 표기. 이력이 없으면 호출부가 부르지 않는다. */
export function formatElapsed(iso: string): string {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return `${days.toLocaleString()}일 전`;
}
