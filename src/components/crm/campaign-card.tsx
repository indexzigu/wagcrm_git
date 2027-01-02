"use client";

import { CURRENT_ROW_CLASS } from "./docked-pane";
import * as React from "react";
import {
  MoreHorizontal,
  Globe,
  Calendar,
  CalendarClock,
  CalendarX2,
  Boxes,
  type LucideIcon,
} from "lucide-react";
import { useUserRole } from "@/hooks/use-user-role";
import { isSettlementLocked } from "@/lib/operator-limits";
import { Photo } from "@/components/mobile/mobile-campaign-parts";
import { Button } from "@/components/ui/button";
import { Badge, badgeSizeClassName } from "@/components/ui/badge";
import { ProgressCircle } from "@/components/ui/progress-circle";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { DraggableAttributes, DraggableSyntheticListeners } from "@dnd-kit/core";
import { cn } from "@/lib/utils";
import { type CampaignRow, type CampaignStatus, salesChannelLabels } from "@/lib/crm-types";
import {
  formatCampaignActionDate,
  getCampaignAction,
  getSaleRemaining,
  type CampaignActionTone,
} from "@/lib/campaign-actions";
import { GAPS_OWNED_BY_LAUNCH_READINESS, getCampaignGaps } from "@/lib/campaign-gaps";
import { getSettlementProgress } from "@/lib/settlement-progress";
import { formatDateRange, getDateUrgency, type DateUrgency } from "@/lib/date-utils";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** 「단계 이동」 메뉴의 목적지 1칸 — 보드가 지금 드래그로 닿을 수 있는 컬럼만 넘긴다. */
export interface CampaignStageMoveTarget {
  status: CampaignStatus;
  label: string;
}

export interface CampaignCardProps {
  campaign: CampaignRow;
  onOpen: (campaign: CampaignRow) => void;
  /** 옆 정보 칸에 열려 있는 카드. */
  isCurrent?: boolean;
  onDelete: (campaign: CampaignRow) => void;
  onDuplicate: (campaign: CampaignRow) => void;
  /** dnd-kit useDraggable 배선(없으면 정적 카드 — DragOverlay/비드래그 컨텍스트용). */
  dragRef?: (element: HTMLElement | null) => void;
  dragListeners?: DraggableSyntheticListeners;
  dragAttributes?: DraggableAttributes;
  /** 원본 카드가 들려 있는 중(오버레이가 대신 보임) → 흐리게. */
  isDragging?: boolean;
  /** DragOverlay 안에서 렌더되는 들린 카드 → 살짝 떠 보이게. */
  isOverlay?: boolean;
  /**
   * 키보드로도 단계를 옮기는 경로(interfaces 점검 묶음 G1, 2026-09-24). 드래그는 포인터 전용이라
   * 키보드·화면낭독기 사용자는 단계를 옮길 수 없었다 — 카드 메뉴의 「단계 이동」이 그 대체 경로다.
   * 목적지는 드래그가 지금 닿을 수 있는 컬럼과 같게 보드가 계산해 넘긴다(새 능력이 아니라 같은 능력).
   * 비었거나 없으면 메뉴 항목을 그리지 않는다.
   */
  moveTargets?: readonly CampaignStageMoveTarget[];
  onMove?: (campaign: CampaignRow, status: CampaignStatus) => void;
}

// ---------------------------------------------------------------------------
// Urgency color mapping for date range text
// ---------------------------------------------------------------------------

// 심각도 축(P8 §1)에 이미 올바르게 앉아 있던 색을 리터럴이 아니라 --status-* 토큰으로 표현한다.
// 흰 카드 위 text-[10px] 소형 텍스트라 원색이 아니라 어두운 변형을 쓴다 — status-badge.tsx 가
// 12px 배지에 대해 같은 규칙을 이미 명문화했고, mobile-campaign-parts 의 마진 숫자도 같은 근거로
// 같은 선택을 했다. 실측: overdue #8F3C3C 7.29(구 red-600 4.83) ·
// imminent #B45309 5.02 — 구 orange-500 은 2.80 으로 AA 미달이었다(교정).
const urgencyTextClass: Record<DateUrgency, string> = {
  overdue: "text-status-urgent-text",
  imminent: "text-status-caution",
  normal: "text-muted-foreground",
  unset: "text-muted-foreground",
};

// 긴급도를 **색 하나로** 말하지 않는다(WCAG 1.4.1 · interfaces 묶음 F, 2026-09-24). 색을 못 가르는
// 사용자에게는 모양이 다른 아이콘이, 화면낭독기에는 sr-only 문구가 같은 신호를 전한다. 칸이 좁은
// 10px 줄이라 보이는 문구는 더하지 않는다(ss-ux-designer 판정). normal·unset 은 "볼 것 없음"
// 등급이라(P8 §2) 기본 달력 아이콘·문구 없음 그대로다.
const urgencyIcon: Record<DateUrgency, LucideIcon> = {
  overdue: CalendarX2,
  imminent: CalendarClock,
  normal: Calendar,
  unset: Calendar,
};

const urgencySrText: Partial<Record<DateUrgency, string>> = {
  overdue: "종료일 지남",
  imminent: "종료 임박",
};

// StatusBadge(P8 가드레일 2)의 dedicated-tint 짝을 그대로 쓴다 — 각각 DROPPED · SETTLEMENT_WAIT ·
// COMPLETED 와 같은 토큰 쌍이다.
//
// 알파 틴트(bg-status-*/10)가 아니라 **불투명 -bg 토큰**인 이유: 이 배지들은 흰 카드가 아니라
// 아래 `bg-slate-50` 체크리스트 박스 위에 얹힌다. 원색/10 을 slate-50 에 합성하면 caution 이
// 4.47 로 AA(4.5) 미달이 된다(흰 배경에서는 4.65 로 통과 — badge.tsx 의 status-pending 변형이
// 흰 배경 전용인 것과 같은 이유다). P8 §5 "토큰은 표면 종속". 실측(slate-50 박스 위):
// overdue 6.42 · today 4.84 · done 5.21.
//
// upcoming 은 무채색을 유지한다 — 부재가 아니라 "볼 것 없음" 등급 선언이다(P8 §2).
//
// `done` 이 여기 없는 건 누락이 아니다. `campaign-actions` 에서 tone==="done" 은 dueDate==null 과
// **동치**이고(addDays 가 파싱 불가 날짜에 null 을 돌려주므로 dueDate 는 null 이거나 항상 파싱
// 가능한 YMD 다), 이 맵의 유일한 소비처는 `action.dueDate` 가드 뒤다 — 즉 done 배지는 그려질 수
// 없다(전 status × 날짜 조합 완전탐색으로 확인). 죽은 색 매핑을 남겨두면 다음 사람이 "쓰이는
// 색"으로 오인해 그 위에 근거를 쌓는다. 소비처의 `tone !== "done"` 이 이 불변식을 **타입으로**
// 증명한다 — 캐스트가 아니라 좁히기라, 나중에 done 이 정말 렌더되게 바뀌면 컴파일이 깨져서 알려준다.
type RenderableActionTone = Exclude<CampaignActionTone, "done">;

const actionToneClass: Record<RenderableActionTone, string> = {
  overdue: "bg-status-urgent-bg text-status-urgent-text",
  today: "bg-status-caution-bg text-status-caution",
  upcoming: "bg-slate-100 text-slate-700",
};

function InstagramIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
      <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
    </svg>
  );
}

function YoutubeIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M2.5 17a24.12 24.12 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.56 49.56 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24.12 24.12 0 0 1 0 10 2 2 0 0 1-1.4 1.4 49.55 49.55 0 0 1-16.2 0A2 2 0 0 1 2.5 17z" />
      <polygon points="10 15 15 12 10 9" />
    </svg>
  );
}

const renderSnsIcon = (snsType?: string) => {
  if (!snsType) return null;
  const type = snsType.toUpperCase();
  if (type === "INSTAGRAM") {
    return <InstagramIcon className="size-3 text-muted-foreground shrink-0" />;
  }
  if (type === "YOUTUBE") {
    return <YoutubeIcon className="size-3 text-muted-foreground shrink-0" />;
  }
  return <Globe className="size-3 text-slate-400/80 shrink-0" />;
};

// ---------------------------------------------------------------------------
// CampaignCard Component
// ---------------------------------------------------------------------------

/**
 * Campaign card for the StageKanbanBoard.
 *
 * Layout:
 * 1. 딜명 (최대 2줄)
 * 2. 셀러명 · 차수 · 그룹 (1줄)
 * 3. SubStageBadge (세부 상태)
 * 4. 기간 정보 ("MM.DD ~ MM.DD" or "일정 미정", urgency color)
 *
 * Supports HTML5 native drag and drop with visual feedback.
 */
export function CampaignCard({
  campaign,
  onOpen,
  isCurrent = false,
  onDelete,
  onDuplicate,
  dragRef,
  dragListeners,
  dragAttributes,
  isDragging = false,
  isOverlay = false,
  moveTargets,
  onMove,
}: CampaignCardProps) {
  const isOperator = useUserRole() === "operator";
  // 옆 칸이 열리며 보드가 좁아지면 오른쪽 열의 카드가 가려진다 — 누른 카드가 보이게 당긴다.
  React.useEffect(() => {
    if (!isCurrent) return;
    const card = document.querySelector(`[data-campaign-card-id="${campaign.id}"]`);
    card?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [isCurrent, campaign.id]);
  // 정산 완료로 넘기거나 정산이 시작된 뒤 되돌리는 것은 관리자 몫이다(서버도 막는다).
  const canMove = Boolean(onMove) && !(isOperator && isSettlementLocked(campaign.status));
  const stageTargets = canMove
    ? (moveTargets ?? []).filter((t) => t.status !== campaign.status && !(isOperator && t.status === "COMPLETED"))
    : [];
  // 기간 미정(T-313)이면 날짜는 자리표시다 — 「미정」만 쓰고 긴급도도 매기지 않는다.
  const dateRange = campaign.periodUnset ? "미정" : formatDateRange(campaign.startDate, campaign.endDate);
  const urgency: DateUrgency = campaign.periodUnset ? "unset" : getDateUrgency(campaign.endDate);
  const UrgencyIcon = urgencyIcon[urgency];
  const action = getCampaignAction(campaign);
  // 「빠진 것」 판정 SSOT(세팅 창 채널·주문관리 등록, 실매출) — 상세 패널 목록과 같은 함수를 읽는다.
  // 단계 체크리스트 막대는 오너 A안(2026-12-06)으로 걷어냈다(근거 `campaign-gaps.ts` doc).
  const gaps = getCampaignGaps(campaign);
  const setupGap = gaps.find((gap) => GAPS_OWNED_BY_LAUNCH_READINESS.has(gap.key)) ?? null;
  const salesGap = gaps.find((gap) => gap.key === "SALES_MISSING") ?? null;
  const showDue = Boolean(action.dueDate) && action.tone !== "done";
  // 판매중 카드만 마감 날짜 대신 남은 날을 말한다(오너 승인 2026-12-27) — 종료일은 위 기간 줄에 이미 있다.
  // 오늘 마감·지연·기간 미정이면 null 이라 아래 기한 배지가 종전대로 말한다.
  const remaining = getSaleRemaining(campaign);
  const showStagnant = !setupGap && action.isStagnant && Boolean(action.stagnantDays);
  // 정산진행 단계 카드는 다음 할 일과 진행 막대를 보인다 — 수동 체크가 아니라 이미 기록된 계산서
  // 수취·발행일과 입금·지급 완료에서 자동 판정한다(오너 요청 2026-12-09, 근거 `settlement-progress.ts`).
  // 판정할 단계가 0개면(판정표상 현재 없음) 패널처럼 아무것도 그리지 않는다 — 「0/0」 막대를 남기지 않는다.
  const computedSettlementProgress =
    campaign.status === "SETTLEMENT_IN_PROGRESS" ? getSettlementProgress(campaign) : null;
  const settlementProgress =
    computedSettlementProgress && computedSettlementProgress.totalCount > 0 ? computedSettlementProgress : null;
  const settlementPercent = settlementProgress
    ? Math.round((settlementProgress.doneCount / settlementProgress.totalCount) * 100)
    : 0;
  const hasSignals = showDue || gaps.length > 0 || showStagnant;

  return (
    <div
      ref={dragRef}
      {...dragAttributes}
      {...dragListeners}
      // dnd-kit 이 붙이는 영어 역할 설명 "draggable" 이 role=button 을 덮어 읽힌다 — 「버튼」으로 읽혀야
      // Enter 로 열린다는 걸 안다. 조작법은 DndContext 의 한국어 안내가 전한다(kanban-dnd-a11y.ts).
      aria-roledescription={undefined}
      data-campaign-card-id={campaign.id}
      aria-current={isCurrent || undefined}
      style={dragListeners ? { touchAction: "none" } : undefined}
      className={cn(
        "group relative rounded-2xl border border-panel-edge bg-card shadow-soft-sm transition-[translate,scale,rotate,opacity,box-shadow,border-color] duration-200",
        // 키보드 드래그/열기(role=button·KeyboardSensor) 포커스 링 — 앱 전역 --focus-ring 토큰(WCAG 1.4.11).
        // 카드류는 inset이라 틴트 배경에도 흰 테 아티팩트 없음 + 컬럼 outer 하이라이트와 시각 구분. OutreachCardContent와 동일.
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring",
        dragListeners && "cursor-grab active:cursor-grabbing",
        // 오버레이가 아닐 때만 hover 리프트(들린 복제엔 hover 무의미)
        !isOverlay && "hover:-translate-y-0.5 hover:shadow-soft-md hover:border-primary/15",
        // 원본은 드래그 중 흐리게(오버레이가 실제로 보이는 카드)
        isDragging && "opacity-40",
        isCurrent && ["border-primary/40", CURRENT_ROW_CLASS],
        // 들린 카드: 살짝 떠서 기울어짐
        isOverlay && "cursor-grabbing rotate-1 scale-[1.02] shadow-soft-lg border-primary/20"
      )}
      onClick={() => onOpen(campaign)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        // 카드 **자신**이 포커스일 때만 연다. 메뉴 버튼·메뉴 항목(포털이지만 React 트리로는 카드
        // 안)에서 누른 Enter 가 여기까지 올라와 상세 패널까지 같이 열던 것을 막는다.
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(campaign);
        }
      }}
    >
      <div className="px-2.5 pb-2.5 pt-2.5">
        {/* 머리 — 상품명이 한 줄을 다 쓰고(길면 두 줄), 셀러·차수·그룹은 그다음 줄이다.
            한 줄에 몰면 둘 다 잘려 어느 상품인지 알 수 없었다(오너 승인 2027-01-01). */}
        <div className="flex min-w-0 items-start gap-2.5">
        <Photo src={campaign.productImageUrl} name={campaign.dealName} className="size-10 rounded-lg text-sm" />
        <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-start justify-between gap-1">
          <div className="flex min-w-0 flex-1 items-start gap-1.5 text-[13px] font-semibold leading-5 text-foreground">
            {/* 라이브 도트의 초록은 **오너 확정 예외다(2026-07-16) — 토큰으로 정렬하지 말 것.**
                정본의 ACTIVE 는 청록(--status-active #0F5F67)라 얼핏 "리터럴이 정본에서 갈라진 것"
                처럼 보이지만 아니다: 이 도트가 말하는 건 생애주기 등급이 아니라 **"지금 살아 움직인다"**
                이고, "초록=라이브"는 앱 밖에서 온 관용이다. 청록으로 바꾸면 카드 제목 옆에서 상태 배지와
                같은 색이 되어 도트가 배지의 중복이 된다. 심각도 배지 리터럴 정렬(2026-07-16)에서 이 2줄만
                의도적으로 제외했다 — "일관성"을 이유로 회수하지 말 것. */}
            {campaign.status === "ACTIVE" && (
              <span className="relative mt-1.5 flex h-2 w-2 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
              </span>
            )}
            <span className="line-clamp-2 min-w-0 break-keep" title={campaign.dealName}>{campaign.dealName}</span>
          </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  // hover 로만 보이면 키보드로 도착해도 버튼이 안 보인다 — 포커스·열림 중에도 보인다
                  // (선례 campaign-group-section 의 제외 버튼).
                  className="-mr-1 shrink-0 rounded-md opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                  onClick={(e) => e.stopPropagation()}
                >
                  <MoreHorizontal className="size-3.5" />
                  <span className="sr-only">캠페인 메뉴</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="w-32"
                // 메뉴는 포털이지만 React 이벤트는 카드까지 올라온다 — 항목 클릭이 카드 onClick(상세 열기)을
                // 함께 부르지 않게 여기서 끊는다.
                onClick={(e) => e.stopPropagation()}
              >
                {stageTargets.length > 0 ? (
                  <>
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>단계 이동</DropdownMenuSubTrigger>
                      <DropdownMenuSubContent onClick={(e) => e.stopPropagation()}>
                        {stageTargets.map((target) => (
                          <DropdownMenuItem
                            key={target.status}
                            onSelect={() => onMove?.(campaign, target.status)}
                          >
                            {target.label}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                    <DropdownMenuSeparator />
                  </>
                ) : null}
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onSelect={(e) => {
                      e.stopPropagation?.();
                      onDuplicate(campaign);
                    }}
                  >
                    복제
                  </DropdownMenuItem>
                  {!isOperator && (
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={(e) => {
                        e.stopPropagation?.();
                        onDelete(campaign);
                      }}
                    >
                      삭제
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

        <div className="mt-0.5 flex min-w-0 items-center gap-1 text-xs font-medium text-muted-foreground">
          {campaign.snsType && renderSnsIcon(campaign.snsType)}
          <span className="min-w-0 truncate" title={campaign.sellerName}>
            {campaign.sellerName}
          </span>
          {campaign.roundNumber ? (
            <Badge variant="secondary" size="compact" className="font-semibold bg-slate-100 text-slate-600 border-none shrink-0">
              {campaign.roundNumber}차
            </Badge>
          ) : null}
          {/* CG-1 그룹 배지(ⓓ): 네이비 틴트 + Boxes. 비인터랙티브 인디케이터(카드 전체가 이미 button). */}
          {campaign.groupId != null ? (
            <span
              title={
                typeof campaign.groupMemberCount === "number"
                  ? `이 셀러의 조합 그룹 · ${campaign.groupMemberCount}건`
                  : "이 셀러의 조합 그룹"
              }
              className={`inline-flex shrink-0 items-center gap-0.5 ${badgeSizeClassName.compact} font-semibold bg-primary/10 text-primary`}
            >
              <Boxes className="size-2.5 shrink-0" aria-hidden="true" />
              {typeof campaign.groupMemberCount === "number"
                ? campaign.groupMemberCount
                : null}
              <span className="sr-only">
                {typeof campaign.groupMemberCount === "number"
                  ? `조합 그룹 ${campaign.groupMemberCount}건 소속`
                  : "조합 그룹 소속"}
              </span>
            </span>
          ) : null}
        </div>

        </div>
        </div>

        {/* Date range & Channel Badge */}
        <div className="flex items-center gap-1.5 mt-2">
          {/* 채널은 범주라 색을 받지 않는다(P8 색 원칙 4) — 손익 리포트가 이미 쓰는 맨
              outline 배지와 같은 형태다. 이 카드에 남은 색은 전부 판단색(지연·정체·
              최저가 위반·총거래액 미입력)이라, 채널색을 걷어내면 그것들이 더 또렷해진다. */}
          <Badge variant="outline" size="compact" className="shrink-0">
            {salesChannelLabels[campaign.salesChannel]}
          </Badge>
          {campaign.hasPriceViolation ? (
            <span title={`최저가 위반 판매 조건 ${campaign.violatedDealCount ?? 0}건`}>
              {/* 리터럴 red → status-urgent 변형. mobile-campaign-parts 가 같은 배지에 대해 이미
                  같은 스왑을 마쳐서, 같은 "최저가 위반"이 두 표면에서 다른 빨강이던 상태였다.
                  이 배지는 흰 카드 위라 변형의 알파 틴트(/10 → #F9EEEE)로도 6.42 로 통과한다. */}
              <Badge
                variant="status-urgent"
                size="compact"
                className="shrink-0"
              >
                최저가위반
              </Badge>
            </span>
          ) : null}
          <span
            className={cn(
              "text-[11px] font-medium flex items-center min-w-0 truncate",
              // 기간 미정 준비 카드(T-313)는 「볼 것 없음」 회색이 아니다 — 날짜를 정해야 다음 단계로 간다.
              // 새 색을 들이지 않고 제목과 같은 진한 글자로 올린다(종료 임박 주황과 섞지 않는다).
              campaign.periodUnset && campaign.status === "PREPARATION"
                ? "text-foreground font-semibold"
                : urgencyTextClass[urgency],
            )}
            title={dateRange}
          >
            <UrgencyIcon className="size-3 mr-1 shrink-0" aria-hidden="true" />
            {urgencySrText[urgency] ? (
              <span className="sr-only">{urgencySrText[urgency]}: </span>
            ) : null}
            <span className="truncate">{dateRange}</span>
          </span>
        </div>
        {hasSignals || settlementProgress ? (
          <div className="mt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* 기한 배지 — 지연·오늘을 틴트 색만으로 말하지 않는다(WCAG 1.4.1). 문구가 같은 신호를
                진다: 오늘이면 날짜 대신 「오늘」, 지났으면 날짜 뒤에 「지연」(압축 문체 「정체 N일」과 같다).
                `tone !== "done"` 은 타입 좁히기다 — actionToneClass 가 도달 가능한 3개만 갖는 근거. */}
            {remaining ? (
              <span className="flex shrink-0 items-center gap-1.5">
                <ProgressCircle
                  value={remaining.dayNumber}
                  max={remaining.totalDays}
                  size={16}
                  strokeWidth={3}
                  color="var(--primary)"
                  trackColor="var(--color-slate-300)"
                />
                <span
                  className={cn(
                    "text-xs font-bold tabular-nums",
                    remaining.isSoon ? "text-status-caution" : "text-foreground",
                  )}
                >
                  {remaining.daysLeft}일 남음
                </span>
                <span className="sr-only">
                  판매 {remaining.totalDays}일 중 {remaining.dayNumber}일째
                </span>
              </span>
            ) : showDue && action.dueDate && action.tone !== "done" ? (
              <span className={cn("shrink-0", badgeSizeClassName.compact, actionToneClass[action.tone])}>
                {action.label}{" "}
                {action.tone === "today" ? "오늘" : formatCampaignActionDate(action.dueDate)}
                {action.tone === "overdue" ? " 지연" : null}
              </span>
            ) : null}
            {/* 빠진 것(세팅) — caution 티어. status-badge.tsx(가드레일 2)의 SETTLEMENT_WAIT 와 같은 토큰
                쌍이고, slate-50 상자 위라 알파 틴트가 아니라 불투명 -bg 를 쓴다. 낱말은 붙여 쓴 상태 명사
                (상태 표시 기준 ①) — 조작은 카드 자체(눌러서 패널 열기)가 맡고, 카드가 눌리는 요소라
                설명창은 달지 않는다(풀이는 패널 「빠진 것」 목록에 있다). */}
            {setupGap ? (
              <span className={cn("shrink-0", badgeSizeClassName.compact, "text-status-caution bg-status-caution-bg")}>
                {setupGap.label}
              </span>
            ) : showStagnant ? (
              /* 정체 = 같은 caution 티어. 일정 앵커가 없는 단계(PROPOSAL 등)에만 남은 약한 신호다. */
              <span className={cn("shrink-0", badgeSizeClassName.compact, "text-status-caution bg-status-caution-bg")}>
                정체 {action.stagnantDays}일
              </span>
            ) : null}
            {/* 총거래액 미입력 — --status-info(오너 결정 2026-07-16, 정체 앰버와 구분되는 쿨 계열).
                slate-50 상자 위 합성 4.75 로 AA. info 는 전용 -bg 가 없어 알파 틴트를 쓰는 유일한 자리다. */}
            {salesGap ? (
              <span className={cn("shrink-0", badgeSizeClassName.compact, "text-status-info bg-status-info/10")}>
                {salesGap.label}
              </span>
            ) : null}
            {settlementProgress ? (
              <div className="min-w-0 flex-1 truncate text-right text-[11px] font-medium text-foreground">
                {settlementProgress.next ? `다음 ${settlementProgress.next.label}` : "정산 항목 모두 완료"}
              </div>
            ) : null}
          </div>
          {settlementProgress ? (
            <div className="mt-1.5 flex items-center justify-between gap-2">
              {/* 트랙 = 정산 단계 전체(100%) — slate-50 박스 위 slate-200 은 1.18:1 로 흐려 slate-300(1.42)으로.
                  채움 slate-900 은 트랙 대비 12.02 그대로. */}
              <div className="flex-1 h-1 overflow-hidden rounded-full bg-slate-300">
                <div
                  className="h-full rounded-full bg-slate-900 transition-[width]"
                  style={{ width: `${settlementPercent}%` }}
                />
              </div>
              <div className="shrink-0 text-[11px] text-muted-foreground">
                {settlementProgress.doneCount}/{settlementProgress.totalCount} 완료
              </div>
            </div>
          ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
