"use client";

import Link from "next/link";
import { AlertCircleIcon, CheckCircle2Icon, ChevronLeftIcon, Clock3Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { EntityIdentity } from "@/components/crm/entity-identity";
import { SellerIdentityInfo } from "@/components/crm/seller-identity-info";
import { getDealIdentityParts } from "@/lib/deal-display";
import type { OutreachRow } from "@/components/crm/outreach-list";
import type { OutreachStatus } from "@/lib/validations/outreach";
import { ActionBadge } from "@/components/crm/action-badge";
import { StatusDot } from "@/components/crm/status-dot";
import { calculateFollowUp } from "@/lib/followup-engine";
import {
  daysSince,
  isAwaitingResponse,
  isPendingApproval,
  isReminderDue,
  OUTREACH_ATTENTION_LABELS,
} from "@/lib/outreach-attention";
import { HEADER_BUTTON, MobileTopBar } from "./mobile-top-bar";

type MobileOutreachViewProps = {
  tasks: OutreachRow[];
  loading: boolean;
  onSelectTask: (task: OutreachRow) => void;
  onReminderSent: (taskId: string) => Promise<void>;
  onCreateCampaign: (taskId: string) => Promise<void>;
  onStatusChange: (taskId: string, status: OutreachStatus) => Promise<void>;
};

function MobileOutreachCard({
  task,
  action,
  onSelectTask,
  onReminderSent,
  onCreateCampaign,
  onStatusChange,
}: {
  task: OutreachRow;
  action: "reminder" | "approval" | "response";
  onSelectTask: (task: OutreachRow) => void;
  onReminderSent: (taskId: string) => Promise<void>;
  onCreateCampaign: (taskId: string) => Promise<void>;
  onStatusChange: (taskId: string, status: OutreachStatus) => Promise<void>;
}) {
  const elapsedDays = daysSince(task.updatedAt ?? task.proposedAt);

  // 경과일 색 — 단일 에스컬레이션 램프(무채색→주의→위험). 락 팔레트 정합(소유자 승인 2026-07-09):
  // 지연 심각도 1개 의미축만 색으로, 종결 상태(전환·드랍)는 무채색. violet/orange/rose/amber 다색 제거.
  const isTerminalStatus = task.status === "CONVERTED" || task.status === "DROPPED";
  // 색만으로 전하지 않는다(상태 표시 기준 ③, 2026-10-08) — 3일↑ 머문 건은 점 + 「정체 N일」 낱말,
  // 그 아래는 값(「N일째」)만. 데스크톱 영업 목록(`outreach-list.tsx` getElapsedBadge)과 같은 낱말·문턱이다.
  const elapsedNode =
    elapsedDays == null ? (
      <span className="shrink-0 text-[11px] font-medium text-muted-foreground">—</span>
    ) : !isTerminalStatus && elapsedDays >= 3 ? (
      <StatusDot
        tone={elapsedDays >= 7 ? "urgent" : "caution"}
        label={`정체 ${elapsedDays}일`}
        className="shrink-0 text-[11px]"
      />
    ) : (
      <span className="shrink-0 text-[11px] font-medium text-muted-foreground">{elapsedDays}일째</span>
    );

  // 메모 내용 가져오기 (JSON 파싱 포함 안전장치)
  const getMemoText = () => {
    let rawMemo = null;
    if (task.status === "NEGOTIATION" && task.negotiationMemo) rawMemo = task.negotiationMemo;
    else if (task.status === "TESTING" && task.testingMemo) rawMemo = task.testingMemo;
    else if (task.status === "PROPOSED" && task.proposalMessage) rawMemo = task.proposalMessage;
    else if ((task.status === "PENDING_APPROVAL" || task.status === "CONVERTED") && task.negotiationMemo)
      rawMemo = task.negotiationMemo;
    else if (task.status === "DROPPED" && task.dropReason) rawMemo = task.dropReason;

    if (!rawMemo) return null;
    try {
      const parsed = JSON.parse(rawMemo);
      return typeof parsed === "object" ? parsed.memoText || rawMemo : rawMemo;
    } catch {
      return rawMemo;
    }
  };

  const memo = getMemoText();
  const followUp = calculateFollowUp(task);

  // 후속 필요 카드 = 단일 info 액센트(좌측 보더). 리마인드 종류(수동/1차/2차)는 색으로 구분하지
  // 않는다 — 무지개 제거(amber·blue 삭제), 심각도는 위 경과일 텍스트 램프가 담당(소유자 승인 2026-07-09).
  // 기본 카드는 다른 탭과 같은 불투명 흰 카드(애플 UI 리뉴얼 묶음 3 B). followUp 액센트는 의미를 담은
  // 상태 표시라 그대로 둔다 — 흰 카드로 덮으면 "후속 필요"가 안 읽힌다.
  let cardBorder = "border-border bg-card";
  if (followUp) {
    cardBorder = "border-status-info/20 bg-status-info/[0.06] border-l-4 border-l-status-info";
  }

  return (
    <article className={`rounded-2xl border p-3.5 shadow-soft-sm transition-colors ${cardBorder}`}>
      <button
        type="button"
        onClick={() => onSelectTask(task)}
        // 프레스 틴트 — 네거티브 마진으로 시각 레이아웃은 그대로 두고 탭 피드백 면적만 확보.
        // 카드 전체가 아니라 이 영역만 탭 대상이라(하단 액션 버튼 별도) scale 대신 행 틴트를 쓴다.
        className="-m-1.5 flex w-full flex-col gap-2 rounded-xl p-1.5 text-left transition-colors duration-150 active:bg-black/[0.06]"
      >
        {/* 1행: 셀러이름 | 딜명 (브랜드명) */}
        <div className="flex items-center justify-between gap-2 min-w-0 w-full">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <SellerIdentityInfo
              sellerName={task.sellerName}
              snsType={task.snsType}
              snsHandle={task.snsHandle}
              variant="compact"
              hideSns={true}
            />
            <ActionBadge task={task} />
          </div>
          <EntityIdentity
            parts={getDealIdentityParts({
              dealName: task.dealName,
              brandName: task.brandName,
              partnerName: task.partnerName,
            })}
            variant="compact"
            className="max-w-[50%] shrink-0"
          />
        </div>

        {/* 2행: 협의 수수료 (협의중 단계부터) 및 경과일 표기 */}
        {task.status !== "PROPOSED" ? (
          <div className="mt-1 flex items-center justify-between gap-2 min-w-0 w-full">
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <span>총수수료 <span className="font-semibold text-muted-foreground">{task.totalMarginRate}%</span></span>
              <span className="text-border/60">·</span>
              <span>셀러수수료율(협의) <span className="font-semibold text-muted-foreground">{task.sellerMarginRate}%</span></span>
            </div>
            {elapsedNode}
          </div>
        ) : null}

        {/* 3행: 메모 & 경과일 (제안중 단계용 스마트 요약 및 경과일 배치) */}
        {task.status === "PROPOSED" ? (
          <div className="mt-1 flex items-center justify-between gap-3 text-[11px] w-full">
            {memo ? (
              <div className="rounded-md bg-muted border border-border px-2 py-0.5 text-slate-600 truncate flex-1 max-w-[75%]">
                {memo}
              </div>
            ) : (
              <div className="flex-1" />
            )}
            {elapsedNode}
          </div>
        ) : (
          <>
            {memo && (
              <div className="mt-1.5 w-full rounded-md bg-muted border border-border px-2.5 py-1.5 text-[11px] text-slate-600 line-clamp-1 leading-relaxed">
                {memo}
              </div>
            )}
          </>
        )}
      </button>

      <div className="mt-3 flex gap-2">
        {action === "reminder" ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-11 flex-1 rounded-xl"
            onClick={() => void onReminderSent(task.id)}
          >
            리마인드 완료
          </Button>
        ) : null}
        {action === "approval" ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-11 flex-1 rounded-xl"
            onClick={() => void onCreateCampaign(task.id)}
          >
            캠페인 전환
          </Button>
        ) : null}
        {action === "response" ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-11 flex-1 rounded-xl"
            onClick={() => void onStatusChange(task.id, "NEGOTIATION")}
          >
            협의중으로 이동
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-11 flex-1 rounded-xl"
          onClick={() => onSelectTask(task)}
        >
          메모 확인
        </Button>
      </div>
    </article>
  );
}

const HomeLink = () => (
  <Link href="/" aria-label="홈으로" className={HEADER_BUTTON}>
    <ChevronLeftIcon aria-hidden className="size-6" />
  </Link>
);

export function MobileOutreachView({
  tasks,
  loading,
  onSelectTask,
  onReminderSent,
  onCreateCampaign,
  onStatusChange,
}: MobileOutreachViewProps) {
  const reminderDueTasks = tasks
    .filter((task) => isReminderDue(task))
    .sort((left, right) => (left.nextReminderAt ?? "").localeCompare(right.nextReminderAt ?? ""))
    .slice(0, 5);
  const pendingApprovalTasks = tasks
    .filter((task) => isPendingApproval(task))
    .sort((left, right) => (left.updatedAt ?? left.proposedAt).localeCompare(right.updatedAt ?? right.proposedAt))
    .slice(0, 5);
  const responseGapTasks = tasks
    .filter((task) => isAwaitingResponse(task))
    .filter((task) => !reminderDueTasks.some((reminderTask) => reminderTask.id === task.id))
    .slice(0, 5);
  const visibleCount = reminderDueTasks.length + pendingApprovalTasks.length + responseGapTasks.length;

  if (loading) {
    return (
      <section className="flex min-h-[calc(100dvh+1px)] flex-1 flex-col pb-24">
        <MobileTopBar title="영업 확인" left={<HomeLink />} />
        <div aria-busy="true" className="animate-pulse px-5 pt-4">
        <div className="flex flex-col gap-5 border border-border bg-card rounded-2xl p-5 shadow-soft-sm">
          <div className="pb-3 border-b border-slate-100">
            <Skeleton className="h-5 w-32 mb-2" />
            <Skeleton className="h-3 w-48" />
          </div>
          <div className="flex flex-col gap-3">
            {Array.from({ length: 2 }).map((_, i) => (
              <div key={i} className="border border-border bg-card rounded-xl p-4 shadow-soft-sm space-y-3">
                <div className="flex justify-between items-start">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-4 w-12" />
                </div>
                <Skeleton className="h-3 w-36" />
                <div className="flex justify-between items-center pt-2">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="h-6 w-14 rounded-full" />
                </div>
              </div>
            ))}
          </div>
        </div>
        </div>
      </section>
    );
  }

  return (
    <section className="flex min-h-[calc(100dvh+1px)] flex-1 flex-col pb-24">
      <MobileTopBar title="영업 확인" left={<HomeLink />}>
        {visibleCount > 0 ? (
          <dl className="grid grid-cols-3 gap-4 px-6 pb-4 pt-1">
            {(
              [
                [OUTREACH_ATTENTION_LABELS.REMINDER_DUE, reminderDueTasks.length],
                [OUTREACH_ATTENTION_LABELS.PENDING_APPROVAL, pendingApprovalTasks.length],
                [OUTREACH_ATTENTION_LABELS.RESPONSE_GAP, responseGapTasks.length],
              ] as const
            ).map(([label, count]) => (
              <div key={label}>
                <dt className="text-sm text-white/75">{label}</dt>
                <dd className="text-xl font-bold leading-7 tabular-nums">{count}건</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </MobileTopBar>

      <div className="flex flex-col gap-4 px-5 pt-4">
      {visibleCount === 0 ? (
        <Empty className="border border-border/70 bg-background py-8">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CheckCircle2Icon />
            </EmptyMedia>
            <EmptyTitle>지금 확인할 영업 큐 없음</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : null}

      {reminderDueTasks.length > 0 ? (
        <section className="mobile-briefing-section flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Clock3Icon className="size-4 text-muted-foreground" />
            <h2 className="text-base font-semibold text-foreground">리마인드 기한</h2>
          </div>
          <div className="flex flex-col gap-3">
            {reminderDueTasks.map((task) => (
              <MobileOutreachCard
                key={task.id}
                task={task}
                action="reminder"
                onSelectTask={onSelectTask}
                onReminderSent={onReminderSent}
                onCreateCampaign={onCreateCampaign}
                onStatusChange={onStatusChange}
              />
            ))}
          </div>
        </section>
      ) : null}

      {pendingApprovalTasks.length > 0 ? (
        <section className="mobile-briefing-section flex flex-col gap-3">
            <h2 className="text-base font-semibold text-foreground">캠페인 전환 대기</h2>
          <div className="flex flex-col gap-3">
            {pendingApprovalTasks.map((task) => (
              <MobileOutreachCard
                key={task.id}
                task={task}
                action="approval"
                onSelectTask={onSelectTask}
                onReminderSent={onReminderSent}
                onCreateCampaign={onCreateCampaign}
                onStatusChange={onStatusChange}
              />
            ))}
          </div>
        </section>
      ) : null}

      {responseGapTasks.length > 0 ? (
        <section className="mobile-briefing-section flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <AlertCircleIcon className="size-4 text-muted-foreground" />
            <h2 className="text-base font-semibold text-foreground">응답 공백</h2>
          </div>
          <div className="flex flex-col gap-3">
            {responseGapTasks.map((task) => (
              <MobileOutreachCard
                key={task.id}
                task={task}
                action="response"
                onSelectTask={onSelectTask}
                onReminderSent={onReminderSent}
                onCreateCampaign={onCreateCampaign}
                onStatusChange={onStatusChange}
              />
            ))}
          </div>
        </section>
      ) : null}
      </div>
    </section>
  );
}
