"use client";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getDealContextParts } from "@/lib/deal-display";
import type { OutreachRow } from "@/components/crm/outreach-list";
import type { OutreachStatus } from "@/lib/validations/outreach";
import { ActionBadge } from "@/components/crm/action-badge";
import { StatusDot } from "@/components/crm/status-dot";
import { cn } from "@/lib/utils";
import {
  daysSince,
  isAwaitingResponse,
  isPendingApproval,
  isReminderDue,
  OUTREACH_ATTENTION_LABELS,
} from "@/lib/outreach-attention";
import { CARD_LIST, Photo } from "./mobile-campaign-parts";
import { PHONE_FOCUS, PRESS } from "./mobile-cash-flow-parts";
import { HERO_LABEL, HomeLink, MobileTopBar, SECTION_TITLE } from "./mobile-top-bar";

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
  const source = getDealContextParts({ brandName: task.brandName, partnerName: task.partnerName })
    .map((part) => part.value)
    .join(" · ");

  return (
    <li className="phone-card overflow-hidden">
      <button type="button" onClick={() => onSelectTask(task)} className={cn("block w-full pb-2.5 pl-3 pr-4 pt-3 text-left", PRESS, PHONE_FOCUS)}>
        <span className="flex items-center gap-3">
          <Photo src={task.sellerImageUrl} name={task.sellerName} className="size-12 rounded-full text-base" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-semibold leading-5 text-foreground">{task.sellerName}</span>
            <span className="line-clamp-2 break-keep text-[13px] leading-[18px] text-slate-700 [overflow-wrap:anywhere]">{task.dealName}</span>
            {source && <span className="block truncate text-xs leading-[18px] text-slate-600">{source}</span>}
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1.5">
            {elapsedNode}
            <ActionBadge task={task} className="rounded-md" />
          </span>
        </span>
        {task.status !== "PROPOSED" ? (
          <span className="mt-2 flex gap-4 text-xs tabular-nums text-slate-600">
            <span>총수수료 <strong className="font-semibold text-foreground">{task.totalMarginRate}%</strong></span>
            <span>셀러 <strong className="font-semibold text-foreground">{task.sellerMarginRate}%</strong></span>
          </span>
        ) : null}
        {memo && <span className="mt-2 block truncate rounded-md bg-slate-100 px-2.5 py-1.5 text-xs text-slate-700">{memo}</span>}
      </button>

      <div className="flex gap-2 px-3 pb-3">
        {action === "reminder" ? (
          <Button type="button" variant="outline" className="h-11 flex-1 rounded-xl" onClick={() => void onReminderSent(task.id)}>
            리마인드 완료
          </Button>
        ) : null}
        {action === "approval" ? (
          <Button type="button" variant="outline" className="h-11 flex-1 rounded-xl" onClick={() => void onCreateCampaign(task.id)}>
            캠페인 전환
          </Button>
        ) : null}
        {action === "response" ? (
          <Button type="button" variant="outline" className="h-11 flex-1 rounded-xl" onClick={() => void onStatusChange(task.id, "NEGOTIATION")}>
            협의중으로 이동
          </Button>
        ) : null}
        <Button type="button" variant="ghost" className="h-11 flex-1 rounded-xl" onClick={() => onSelectTask(task)}>
          메모 확인
        </Button>
      </div>
    </li>
  );
}

/** 휴대폰에서는 급한 것부터 이만큼만 펼친다. 건수는 전부 센다. */
const VISIBLE = 5;

const PAGE = "flex min-h-[calc(100dvh+1px)] flex-1 flex-col bg-white pb-[calc(env(safe-area-inset-bottom,0px)+6rem)]";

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
    .sort((left, right) => (left.nextReminderAt ?? "").localeCompare(right.nextReminderAt ?? ""));
  const pendingApprovalTasks = tasks
    .filter((task) => isPendingApproval(task))
    .sort((left, right) => (left.updatedAt ?? left.proposedAt).localeCompare(right.updatedAt ?? right.proposedAt));
  const responseGapTasks = tasks
    .filter((task) => isAwaitingResponse(task))
    .filter((task) => !reminderDueTasks.some((reminderTask) => reminderTask.id === task.id));
  const visibleCount = reminderDueTasks.length + pendingApprovalTasks.length + responseGapTasks.length;

  if (loading) {
    return (
      <section className={PAGE}>
        <MobileTopBar title="영업 확인" left={<HomeLink />} />
        <div aria-busy="true" className="space-y-2.5 px-5 pt-1.5">
          <Skeleton className="h-[68px] w-full rounded-2xl" />
          {Array.from({ length: 3 }, (_, index) => (
            <Skeleton key={index} className="h-40 w-full rounded-2xl" />
          ))}
        </div>
      </section>
    );
  }

  const groups = [
    { count: OUTREACH_ATTENTION_LABELS.REMINDER_DUE, title: "리마인드 기한", action: "reminder", tasks: reminderDueTasks },
    { count: OUTREACH_ATTENTION_LABELS.PENDING_APPROVAL, title: "캠페인 전환 대기", action: "approval", tasks: pendingApprovalTasks },
    { count: OUTREACH_ATTENTION_LABELS.RESPONSE_GAP, title: "응답 공백", action: "response", tasks: responseGapTasks },
  ] as const;

  return (
    <section className={PAGE}>
      <MobileTopBar title="영업 확인" left={<HomeLink />} />
      <div className="space-y-6 px-5 pt-1.5">
        {visibleCount === 0 ? (
          <p className="phone-card px-5 py-4 text-sm text-slate-600">지금 확인할 영업 큐 없음</p>
        ) : (
          <dl className="phone-card grid grid-cols-3 gap-4 px-5 py-3">
            {groups.map((group) => (
              <div key={group.action}>
                <dt className={HERO_LABEL}>{group.count}</dt>
                <dd className="text-lg font-bold leading-6 tabular-nums text-foreground">{group.tasks.length}건</dd>
              </div>
            ))}
          </dl>
        )}
        {groups.map(
          (group) =>
            group.tasks.length > 0 && (
              <section key={group.action}>
                <h2 className={cn(SECTION_TITLE, "px-1 pb-2.5")}>{group.title}</h2>
                <ul className={CARD_LIST}>
                  {group.tasks.slice(0, VISIBLE).map((task) => (
                    <MobileOutreachCard
                      key={task.id}
                      task={task}
                      action={group.action}
                      onSelectTask={onSelectTask}
                      onReminderSent={onReminderSent}
                      onCreateCampaign={onCreateCampaign}
                      onStatusChange={onStatusChange}
                    />
                  ))}
                </ul>
                {group.tasks.length > VISIBLE && <p className="px-1 pt-2.5 text-[13px] text-slate-600">급한 {VISIBLE}건만 보입니다. 나머지는 PC에서 확인하세요.</p>}
              </section>
            ),
        )}
      </div>
    </section>
  );
}
