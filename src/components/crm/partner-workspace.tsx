"use client";

import { useState } from "react";
import Link from "next/link";
import { SearchX } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DataEmpty } from "@/components/ui/empty";
import { campaignStatusLabels, partnerStatusLabel, partnerTypeLabels, type PartnerSummary } from "@/lib/crm-types";
import { displayLabel } from "@/lib/display-label";
import { formatBusinessNumber } from "@/lib/format";
import type { PartnerActivity } from "@/lib/partner-activity";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { StatusDot } from "./status-dot";

/** 거래처 목록(왼쪽)과 고른 거래처(오른쪽). 자세한 편집은 「수정」이 여는 기존 패널이 맡는다. */
export type PartnerActivityState =
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; partners: Record<string, PartnerActivity> };

const EMPTY: PartnerActivity = { sales: [], settlements: [] };
const monthDay = (ymd: string) => ymd.slice(5, 10).replace("-", ".");
const contactDate = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date(iso)).slice(2).replaceAll("-", ".");

function activityNote(partner: PartnerSummary, activity: PartnerActivity): string {
  if (activity.settlements.length > 0) return `정산 ${activity.settlements.length}건`;
  if (activity.sales.length > 0) return `판매 ${activity.sales.length}건`;
  return partner.lastContactAt ? `${contactDate(partner.lastContactAt)} 연락` : "";
}

export function PartnerWorkspace({
  partners,
  activity,
  selected,
  query,
  onSelect,
  onEdit,
  onRetry,
}: {
  partners: PartnerSummary[];
  activity: PartnerActivityState;
  selected: PartnerSummary | null;
  query: string;
  onSelect: (partner: PartnerSummary) => void;
  onEdit: (partner: PartnerSummary) => void;
  onRetry: () => void;
}) {
  if (partners.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center">
        <DataEmpty icon={SearchX} title={`'${query.trim()}'에 맞는 거래처 없음`} description="이름, 담당자, 전화번호, 사업자번호로 찾습니다." />
      </div>
    );
  }

  const activityOf = (id: string) => (activity.state === "ready" ? activity.partners[id] ?? EMPTY : EMPTY);
  const isBusy = (partner: PartnerSummary) => activityOf(partner.id).sales.length + activityOf(partner.id).settlements.length > 0;
  // 현황을 아직 못 읽었으면 「지금 거래 없음」이라고 말하지 않는다.
  const groups =
    activity.state === "ready"
      ? [
          { label: "진행중", rows: partners.filter(isBusy) },
          { label: "지금 거래 없음", rows: partners.filter((partner) => !isBusy(partner)) },
        ].filter((group) => group.rows.length > 0)
      : [{ label: "거래처", rows: partners }];

  return (
    <div className="flex min-h-[30rem] flex-1">
      <nav aria-label="거래처 목록" className="w-64 shrink-0 overflow-y-auto border-r border-border lg:w-80">
        {groups.map((group) => (
          <section key={group.label}>
            <h2 className="sticky top-0 z-10 flex h-9 items-center gap-2 border-b border-border bg-muted px-5 text-xs font-semibold text-slate-800">
              {group.label}
              <span className="font-medium tabular-nums text-slate-500">{group.rows.length}</span>
            </h2>
            <ul>
              {group.rows.map((partner) => {
                const isSelected = partner.id === selected?.id;
                return (
                  <li key={partner.id} className="border-b border-border">
                    <button
                      type="button"
                      aria-current={isSelected ? "true" : undefined}
                      onClick={() => onSelect(partner)}
                      className={cn(
                        "flex h-11 w-full items-center justify-between gap-3 px-5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring",
                        isSelected ? "bg-primary/10" : "hover:bg-muted/60",
                      )}
                    >
                      <span className={cn("min-w-0 truncate text-[13px]", isSelected ? "font-bold text-primary" : "font-semibold text-slate-800")}>
                        {partner.name}
                      </span>
                      {activity.state === "loading" ? (
                        <span className="h-3 w-12 shrink-0 animate-pulse rounded bg-muted motion-reduce:animate-none" aria-hidden="true" />
                      ) : (
                        <span className="shrink-0 text-xs tabular-nums text-slate-600">{activityNote(partner, activityOf(partner.id))}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </nav>
      {selected ? (
        <PartnerDetail
          key={selected.id}
          partner={selected}
          activity={activity.state === "ready" ? activityOf(selected.id) : null}
          isError={activity.state === "error"}
          onEdit={() => onEdit(selected)}
          onRetry={onRetry}
        />
      ) : (
        <div className="min-w-0 flex-1 space-y-4 px-6 py-5" aria-hidden="true">
          <div className="h-6 w-40 animate-pulse rounded bg-muted motion-reduce:animate-none" />
          <div className="h-4 w-full animate-pulse rounded bg-muted motion-reduce:animate-none" />
          <div className="h-4 w-full animate-pulse rounded bg-muted motion-reduce:animate-none" />
        </div>
      )}
    </div>
  );
}

function PartnerDetail({
  partner,
  activity,
  isError,
  onEdit,
  onRetry,
}: {
  partner: PartnerSummary;
  activity: PartnerActivity | null;
  isError: boolean;
  onEdit: () => void;
  onRetry: () => void;
}) {
  const contact = partner.contacts?.[0];
  const status = partnerStatusLabel(partner.status);
  const abnormalCompany = partner.companyStatus && partner.companyStatus !== "계속사업자" ? partner.companyStatus : null;
  const businessNumber = partner.businessNumber ? formatBusinessNumber(partner.businessNumber) : null;

  return (
    <section aria-label={`${partner.name} 상세`} className="min-w-0 flex-1 overflow-y-auto px-6 py-5">
      <div className="flex h-9 items-center gap-2">
        <h2 className="min-w-0 truncate text-base font-semibold text-slate-800">{partner.name}</h2>
        <span className="shrink-0 rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-slate-600">
          {displayLabel(partnerTypeLabels, partner.type)}
        </span>
        {status && status !== "거래중" ? (
          <StatusDot tone={status === "거래중단" ? "urgent" : status === "거래보류" ? "caution" : "neutral"} label={status} className="shrink-0 text-xs" />
        ) : null}
        {abnormalCompany ? <StatusDot tone="urgent" label={abnormalCompany} className="shrink-0 text-xs" /> : null}
        <Button variant="outline" size="sm" className="ml-auto h-8 px-3.5 shrink-0 text-xs" onClick={onEdit}>수정</Button>
      </div>

      <dl className="mt-3">
        <DetailRow label="담당자" value={contact ? [contact.name, contact.role].filter(Boolean).join(" · ") : null} />
        <DetailRow label="전화" value={contact?.phoneNumber ?? null} copy />
        {contact?.email ? <DetailRow label="이메일" value={contact.email} copy /> : null}
        <DetailRow label="사업자번호" value={businessNumber} copy />
        <DetailRow label="최근 연락" value={partner.lastContactAt ? contactDate(partner.lastContactAt) : null} />
      </dl>

      {isError ? (
        <p role="alert" className="mt-6 flex items-center gap-2 text-xs text-status-urgent-text">
          거래 현황을 불러오지 못했습니다
          <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onRetry}>다시 시도</Button>
        </p>
      ) : activity ? (
        <>
          <ActivityList title="진행 중인 판매" count={activity.sales.length}>
            {activity.sales.map((sale) => (
              <ActivityRow
                key={sale.campaignId}
                href={`/pipeline?campaignId=${sale.campaignId}`}
                cells={[sale.dealName, sale.sellerName, campaignStatusLabels[sale.status]]}
                end={`${monthDay(sale.endDate)} 종료`}
              />
            ))}
          </ActivityList>
          <ActivityList title="남은 정산" count={activity.settlements.length}>
            {activity.settlements.map((item) => (
              <ActivityRow
                key={`${item.campaignId}-${item.step}`}
                href={`/settlement?campaign=${item.campaignId}`}
                cells={[item.dealName, item.sellerName, item.step]}
                end={item.dueDate ? `${monthDay(item.dueDate)} ${item.overdue ? "지남" : "예정"}` : "미완료"}
                caution={item.overdue || !item.dueDate}
              />
            ))}
          </ActivityList>
        </>
      ) : (
        <div className="mt-6 space-y-3" aria-hidden="true">
          <div className="h-4 w-28 animate-pulse rounded bg-muted motion-reduce:animate-none" />
          <div className="h-4 w-full animate-pulse rounded bg-muted motion-reduce:animate-none" />
        </div>
      )}
    </section>
  );
}

function DetailRow({ label, value, copy = false }: { label: string; value: string | null; copy?: boolean }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value ?? "");
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("복사하지 못했습니다");
    }
  };
  return (
    <div className="flex h-10 items-center border-b border-border">
      <dt className="w-24 shrink-0 text-xs text-slate-500">{label}</dt>
      <dd className="flex min-w-0 flex-1 items-center justify-between gap-3 text-[13px] text-slate-800">
        <span className={cn("min-w-0 truncate tabular-nums", !value && "text-slate-500")}>{value ?? "—"}</span>
        {copy && value ? (
          <Button variant="outline" size="sm" className="h-7 w-16 shrink-0 text-xs" aria-label={`${label} 복사`} onClick={() => void handleCopy()}>
            <span aria-live="polite">{copied ? "복사됨" : "복사"}</span>
          </Button>
        ) : null}
      </dd>
    </div>
  );
}

function ActivityList({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h3 className="mb-1 text-xs font-semibold text-slate-800">
        {title} <span className="font-medium tabular-nums text-slate-500">{count}</span>
      </h3>
      {count > 0 ? <ul>{children}</ul> : null}
    </section>
  );
}

function ActivityRow({ href, cells, end, caution = false }: { href: string; cells: [string, string, string]; end: string; caution?: boolean }) {
  return (
    <li className="border-b border-border">
      <Link
        href={href}
        className="grid h-10 grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_84px] items-center gap-x-4 rounded-sm text-xs text-slate-700 transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      >
        {cells.map((cell, i) => (
          <span key={i} title={cell} className={cn("truncate", i === 0 && "font-medium text-slate-800")}>{cell}</span>
        ))}
        <span className={cn("text-right tabular-nums", caution && "font-semibold text-status-caution-text")}>{end}</span>
      </Link>
    </li>
  );
}
