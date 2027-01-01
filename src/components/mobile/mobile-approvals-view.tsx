"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRightIcon, ChevronLeftIcon } from "lucide-react";

import { DetailLine, DetailSheet, PHONE_FOCUS, PRESS, PhoneEmpty } from "./mobile-cash-flow-parts";
import { MobileTopBar } from "./mobile-top-bar";
import type { ApprovalInboxItem } from "@/components/crm/approvals/approval-cards";
import type { ApprovalInboxHook } from "@/components/crm/approvals/approval-hub-types";
import { APPROVALS_TABS, EMPTY_MESSAGES, getTabDef, parseTab, type ApprovalsTab } from "@/components/crm/approvals/approvals-tabs";
import { formatShortDateTime } from "@/components/crm/approvals/format-time";
import { LOAD_ERROR_MESSAGE } from "@/components/crm/approvals/hub-states";
import { groupProposals, proposalActionLabel, proposalLine } from "@/components/crm/approvals/proposal-line";
import { ProposalPayloadPreview, previewShowsChangeValues } from "@/components/crm/approvals/proposal-payload-preview";
import { Button } from "@/components/ui/button";
import { DataLoadError } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useApprovalInbox } from "@/hooks/useApprovalInbox";
import { useFilterParams } from "@/hooks/use-filter-params";
import { useUserRole } from "@/hooks/use-user-role";
import { ACTION_LABELS } from "@/lib/agent/action-labels";
import { sourceLabelOf } from "@/lib/agent/proposal-source-label";
import { cn } from "@/lib/utils";

/** 조회 결과·봇 활동은 PC 에서만 본다. 휴대폰 결재함이 답하는 것은 「무엇이 내 결재를 기다리는가」다. */
const PHONE_TABS = APPROVALS_TABS.filter((tab) => tab.segment === "기안");

/** 값 표(`ProposalPayloadPreview`)가 없는 기안. 상세에서 바뀔 값을 한 줄로 적는다. */
const ACTIONS_WITHOUT_TABLE = new Set(["confirm_settlement", "change_deal_status", "add_entity_memo"]);

/** 대상 이름을 표에 다시 적는 기안. 상세 제목이 이미 그 이름이라 표에는 넘기지 않는다. */
const ACTIONS_REPEATING_TARGET = new Set(["update_record", "add_campaign_items", "update_campaign_items"]);

/** 값 표가 그려지지 않는 기안인가. 모르는 액션이나 깨진 내용도 여기에 든다. */
function lacksTable(item: ApprovalInboxItem): boolean {
  const { action, args } = item.payload ?? {};
  if (!action || !Object.hasOwn(ACTION_LABELS, action) || ACTIONS_WITHOUT_TABLE.has(action)) return true;
  return (action === "update_record" || action === "update_settlement_amount") && !previewShowsChangeValues(action, args);
}

const useTabFromUrl = () => useFilterParams().filters.tab;

/**
 * 휴대폰용 결재함. 밖에서 어떤 기안이 기다리는지, 무엇을 바꾸는지 본다.
 *
 * ⛔ 승인·반려·재시도·종결 버튼을 두지 말 것. 휴대폰 결재는 쓰기 경로 신설이라 오너가 정한다(product-ux P3).
 * `hooks` 는 테스트 주입구다.
 */
export function MobileApprovalsView({
  useInbox = useApprovalInbox,
  useTab = useTabFromUrl,
}: {
  useInbox?: ApprovalInboxHook;
  useTab?: () => string | undefined;
}) {
  const requested = parseTab(useTab());
  const tab = PHONE_TABS.some((item) => item.id === requested) ? requested : "pending";
  const counts: Partial<Record<ApprovalsTab, number>> = {
    pending: useInbox("PENDING_APPROVAL", "WRITE").count,
    failed: useInbox("FAILED", "WRITE").count,
  };

  return (
    <div className="min-h-[calc(100dvh+1px)] bg-slate-50 pb-[calc(env(safe-area-inset-bottom)+5rem)]">
      <div className="mobile-tab-safe-top border-b border-slate-200/60 bg-white">
        <MobileTopBar
          title="결재함"
          className="rounded-none border-0 px-2 py-0 shadow-none!"
          left={
            <Link href="/" aria-label="홈으로" className={cn("-mr-3 grid size-11 shrink-0 place-items-center rounded-xl text-slate-700", PRESS, PHONE_FOCUS)}>
              <ChevronLeftIcon aria-hidden className="size-6" />
            </Link>
          }
        />
        <nav aria-label="결재함 탭" className="flex h-11 gap-5 px-5">
          {PHONE_TABS.map((item) => {
            const active = item.id === tab;
            const count = counts[item.id] ?? 0;
            return (
              <Link
                key={item.id}
                href={`/approvals?tab=${item.id}`}
                replace
                scroll={false}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-w-11 items-center justify-center gap-1 border-b-2 text-[15px] font-semibold transition-opacity duration-150 active:opacity-60",
                  PHONE_FOCUS,
                  active ? "border-primary text-primary" : "border-transparent text-muted-foreground",
                )}
              >
                {`${item.label} `}
                {count > 0 && <span className={cn("tabular-nums", item.id === "failed" && "text-status-urgent-text")}>{count}</span>}
              </Link>
            );
          })}
        </nav>
      </div>
      <ProposalList key={tab} tab={tab} useInbox={useInbox} />
    </div>
  );
}

function ProposalList({ tab, useInbox }: { tab: ApprovalsTab; useInbox: ApprovalInboxHook }) {
  // 역할을 알기 전에는 조회가 나가지 않는다. 그 사이를 「기안이 없다」로 보이지 않게 한다.
  const roleKnown = useUserRole() !== null;
  const { items, isLoading, isError, refetch, hasMore, loadMore, isLoadingMore } = useInbox(
    getTabDef(tab).status ?? "PENDING_APPROVAL",
    "WRITE",
  );
  const [picked, setPicked] = useState<{ item: ApprovalInboxItem; open: boolean } | null>(null);

  if (!roleKnown || isLoading) return <ListSkeleton />;
  const open = (item: ApprovalInboxItem) => setPicked({ item, open: true });
  // 30초마다 다시 읽는다. 보던 목록이 있으면 한 번의 실패로 지우지 않는다.
  return (
    <div className="space-y-5 px-5 pt-4">
      {items.length === 0 ? (
        isError ? (
          <DataLoadError title={LOAD_ERROR_MESSAGE} onRetry={() => refetch()} bordered={false} touch />
        ) : (
          <PhoneEmpty>{EMPTY_MESSAGES[tab]}</PhoneEmpty>
        )
      ) : tab === "pending" ? (
        groupProposals(items).map((group) => (
          <section key={group.key} aria-label={group.label}>
            <h2 className="flex items-baseline gap-1.5 px-6 pb-2 text-[13px] font-semibold text-slate-700">
              {group.label}
              {group.items.length > 1 && <span className="font-medium tabular-nums text-muted-foreground">{group.items.length}</span>}
            </h2>
            <Rows items={group.items} tab={tab} onOpen={open} />
          </section>
        ))
      ) : (
        <Rows items={items} tab={tab} onOpen={open} />
      )}
      {isError && items.length > 0 && <p role="status" className="text-center text-xs text-slate-600">새로 불러오지 못해 이전 목록입니다.</p>}
      {hasMore && (
        <Button type="button" variant="outline" className="h-11 w-full rounded-xl text-sm" disabled={isLoadingMore} onClick={() => loadMore()}>
          더 보기
        </Button>
      )}
      {picked && (
        <ProposalSheet item={picked.item} tab={tab} open={picked.open} onClose={() => setPicked((now) => now && { ...now, open: false })} />
      )}
    </div>
  );
}

function Rows({ items, tab, onOpen }: { items: ApprovalInboxItem[]; tab: ApprovalsTab; onOpen: (item: ApprovalInboxItem) => void }) {
  return (
    <ul className="overflow-hidden rounded-2xl border border-border bg-card shadow-soft-sm">
      {items.map((item) => (
        <li key={item.id} className="border-b border-slate-100 last:border-b-0">
          <ProposalRow item={item} tab={tab} onOpen={() => onOpen(item)} />
        </li>
      ))}
    </ul>
  );
}

function ProposalRow({ item, tab, onOpen }: { item: ApprovalInboxItem; tab: ApprovalsTab; onOpen: () => void }) {
  const line = proposalLine(item);
  const note = tab === "failed" && item.alreadyApplied ? "반영완료" : tab === "rejected" && item.closedFromFailure ? "종결됨" : null;
  return (
    <button type="button" onClick={onOpen} className={cn("block min-h-[60px] w-full px-6 py-3 text-left", PRESS, PHONE_FOCUS)}>
      <span className="flex items-baseline justify-between gap-3">
        {/* 셀러와 차수가 이름 끝에 있다. 한 줄로 자르면 어느 캠페인인지 모른다. */}
        <strong className="line-clamp-2 min-w-0 break-words text-[15px] font-semibold text-foreground">{line.name}</strong>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatShortDateTime(item.createdAt)}</span>
      </span>
      {/* 대기 탭은 묶음 제목이 종류를 말한다. 나머지 탭은 시간순이라 줄마다 적는다. */}
      {tab !== "pending" && (
        <span className="mt-0.5 block text-xs text-muted-foreground">
          {proposalActionLabel(item)}
          {note && <span className="font-semibold text-slate-700"> · {note}</span>}
        </span>
      )}
      {(line.before || line.after) && <ChangeLine line={line} className="mt-1 text-sm" />}
      {tab === "failed" && item.errorMessage && (
        <span className="mt-1 block truncate text-xs text-status-urgent-text">{item.errorMessage}</span>
      )}
    </button>
  );
}

/** 지금 값은 흐리게, 바꿀 값은 진하게. */
function ChangeLine({ line, className }: { line: Pick<ReturnType<typeof proposalLine>, "before" | "after">; className?: string }) {
  return (
    <span className={cn("flex flex-wrap items-center gap-x-1.5 tabular-nums", className)}>
      {line.before && (
        <>
          <span className="break-words text-muted-foreground">{line.before}</span>
          <ArrowRightIcon aria-label="바꿀 값" className="size-3.5 shrink-0 text-muted-foreground" />
        </>
      )}
      <span className="line-clamp-2 min-w-0 break-words font-semibold text-slate-800">{line.after}</span>
    </span>
  );
}

function ProposalSheet({ item, tab, open, onClose }: { item: ApprovalInboxItem; tab: ApprovalsTab; open: boolean; onClose: () => void }) {
  const line = proposalLine(item);
  const action = item.payload?.action;
  const writesValue = line.after !== null && lacksTable(item);
  return (
    <DetailSheet open={open} onClose={onClose} title={line.name} sub={proposalActionLabel(item)} amount={null}>
      <div className="space-y-3 border-b border-slate-100 py-4 empty:hidden [&>div]:text-sm">
        {writesValue && (
          <p className="whitespace-pre-wrap break-words text-base font-semibold tabular-nums text-slate-800">
            {line.before && <span className="font-normal text-muted-foreground">{line.before} → </span>}
            {line.after}
          </p>
        )}
        <ProposalPayloadPreview
          action={action}
          args={item.payload?.args}
          sourceRef={item.sourceRef}
          argLabels={item.argLabels}
          targetEntityName={action && ACTIONS_REPEATING_TARGET.has(action) ? null : item.targetEntityName}
        />
      </div>
      {tab === "failed" && (
        <p className="break-words border-b border-slate-100 py-3 text-sm text-status-urgent-text">
          {item.errorMessage || "실패 사유가 기록되지 않았습니다."}
        </p>
      )}
      <DetailLine label="올린 곳">{sourceLabelOf(item.createdBy)}</DetailLine>
      {/* 버튼이 없는 이유를 모르면 찾아 헤맨다. 할 일이 남은 두 탭에서만 어디서 하는지 알린다. */}
      {tab === "pending" && <p className="pt-3 text-[13px] text-slate-600">승인과 반려는 PC 결재함에서 합니다.</p>}
      {tab === "failed" && <p className="pt-3 text-[13px] text-slate-600">재시도와 종결은 PC 결재함에서 합니다.</p>}
    </DetailSheet>
  );
}

function ListSkeleton() {
  return (
    <div role="status" aria-busy="true" className="px-5 pt-4">
      <span className="sr-only">불러오는 중</span>
      <Skeleton aria-hidden className="mb-2 h-5 w-24 rounded-md" />
      <Skeleton aria-hidden className="h-48 w-full rounded-2xl" />
    </div>
  );
}
