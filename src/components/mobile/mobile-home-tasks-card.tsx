"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";

import { PHONE_FOCUS, PRESS } from "./mobile-cash-flow-parts";
import { SECTION_TITLE } from "./mobile-top-bar";
import { useApprovalInbox } from "@/hooks/useApprovalInbox";
import { INTEGRITY_ISSUE_WORD } from "@/lib/data-integrity-words";
import type { DesktopDashboardData } from "@/lib/desktop-dashboard";
import { OUTREACH_ATTENTION_LABELS } from "@/lib/outreach-attention";
import { cn } from "@/lib/utils";

/**
 * 홈의 「확인할 일」. 사람이 손대야 하는 것만 종류별 건수로 보이고, 0건인 종류는 줄을 만들지 않는다.
 *
 * - 결재 대기 → 결재함. 결재함은 관리자 전용이라 관리자에게만 있다.
 * - 리마인더 지연, 전환 대기 → 영업 확인. 전환 대기는 영업 테스크 수이지 결재함의 기안 수가 아니다.
 * - 데이터 점검(매출음수, 정산불일치 등) → 누르면 그 자리에서 펼쳐져 캠페인이 모두 나온다. 판정은 PC 데이터
 *   점검 카드와 같은 `computeDataIntegrityIssues` 이고 순서도 심각한 것부터다.
 *   캠페인 줄은 `/settlement?campaign=<id>` 로 간다 — 정산 단계가 아닌 캠페인도 서버에서 한 건 읽어 연다.
 *
 * ⛔ 입금·지급 대기를 여기에 더하지 말 것 — 아래 「곧 오갈 돈」이 갖는다.
 */
type IntegrityIssue = DesktopDashboardData["dataIntegrityIssues"][number];

const ROW = "flex min-h-11 w-full items-center gap-2 px-5 text-left text-[15px] text-slate-800";

function Count({ value, urgent }: { value: number; urgent: boolean }) {
  return <strong className={cn("ml-auto font-bold tabular-nums", urgent ? "text-status-urgent-text" : "text-foreground")}>{value}건</strong>;
}

function LinkRow({ href, label, count, urgent = false }: { href: string; label: string; count: number | null; urgent?: boolean }) {
  return (
    <li>
      <Link href={href} className={cn(ROW, PRESS, PHONE_FOCUS)}>
        {label}
        {count == null ? <span className="ml-auto text-[13px] text-slate-600">확인 못 함</span> : <Count value={count} urgent={urgent} />}
        <ChevronRightIcon aria-hidden className="size-[18px] shrink-0 text-slate-400" />
      </Link>
    </li>
  );
}

function IssueRow({ label, issues, urgent }: { label: string; issues: IntegrityIssue[]; urgent: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn(ROW, PRESS, PHONE_FOCUS)}>
        {label}
        <Count value={issues.length} urgent={urgent} />
        <ChevronDownIcon aria-hidden className={cn("size-[18px] shrink-0 text-slate-400 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <ul className="bg-slate-50">
          {issues.map((issue) => (
            <li key={issue.campaignId}>
              <Link
                href={`/settlement?campaign=${encodeURIComponent(issue.campaignId)}`}
                className={cn("block min-h-11 px-5 py-2", PRESS, PHONE_FOCUS)}
              >
                <span className="block truncate text-sm font-semibold text-foreground">{issue.campaignName}</span>
                <span className="block text-xs text-slate-600">{issue.label}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function MobileHomeTasksCard({
  issues,
  exceptions,
  isAdmin,
}: {
  issues: IntegrityIssue[];
  exceptions: DesktopDashboardData["exceptions"];
  isAdmin: boolean;
}) {
  const byType = new Map<IntegrityIssue["type"], IntegrityIssue[]>();
  for (const issue of issues) byType.set(issue.type, [...(byType.get(issue.type) ?? []), issue]);
  const others = issues.length + exceptions.overdueReminders + exceptions.pendingApprovals;
  const rows = (
    <>
      {exceptions.overdueReminders > 0 && <LinkRow href="/outreach" label="리마인더 지연" count={exceptions.overdueReminders} urgent />}
      {exceptions.pendingApprovals > 0 && <LinkRow href="/outreach" label={OUTREACH_ATTENTION_LABELS.PENDING_APPROVAL} count={exceptions.pendingApprovals} />}
      {[...byType].map(([type, list]) => (
        <IssueRow key={type} label={INTEGRITY_ISSUE_WORD[type]} issues={list} urgent={type === "NEGATIVE_SALES"} />
      ))}
    </>
  );
  return isAdmin ? <WithApprovals others={others}>{rows}</WithApprovals> : others > 0 ? <Shell>{rows}</Shell> : null;
}

/** 결재함 조회는 관리자에게만 나간다. */
function WithApprovals({ others, children }: { others: number; children: React.ReactNode }) {
  const { count, isError } = useApprovalInbox("PENDING_APPROVAL");
  if (count + others === 0 && !isError) return null;
  return (
    <Shell>
      {/* 못 읽은 것을 「없음」으로 보이지 않는다. */}
      {(count > 0 || isError) && <LinkRow href="/approvals" label="결재 대기" count={isError ? null : count} />}
      {children}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <section aria-label="확인할 일">
      <h2 className={cn(SECTION_TITLE, "px-1 pb-2.5")}>확인할 일</h2>
      <ul className="phone-card overflow-hidden py-1.5">{children}</ul>
    </section>
  );
}
