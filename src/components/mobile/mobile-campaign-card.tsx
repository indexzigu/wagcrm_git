"use client";

import { UserRoundIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { type CampaignRow, type CampaignStatus } from "@/lib/crm-types";
import { StatusBadge } from "@/components/crm/status-badge";
import { formatCampaignActionDate, getCampaignAction } from "@/lib/campaign-actions";
import { GAPS_OWNED_BY_LAUNCH_READINESS, getCampaignGaps } from "@/lib/campaign-gaps";
import { formatCurrency } from "@/lib/format";
import { resolveCampaignMoneySlots } from "@/lib/tax-filing-board";
import { cn } from "@/lib/utils";

type MobileCampaignCardProps = {
  campaign: CampaignRow;
  variant?: "monitor" | "pipeline" | "settlement";
  /**
   * 그룹 카드(조합 캠페인 1장 표시)일 때 멤버 수. 2 이상이면 "N개 딜" 배지를
   * 노출하고, 개별 멤버 값이라 그룹 합성 행에서 의미가 깨지는 마진은 숨긴다.
   */
  groupMemberCount?: number;
  onOpen: (campaign: CampaignRow) => void;
};

function toneVariant(tone: ReturnType<typeof getCampaignAction>["tone"]) {
  switch (tone) {
    case "overdue":
      return "status-urgent";
    // 오늘 = caution — 데스크톱 카드 `actionToneClass.today` 와 같은 심각도 단(urgent > caution > pending).
    case "today":
      return "status-caution";
    // 다가옴은 무채색 — 데스크톱 카드 `actionToneClass.upcoming`(slate)과 같은 「볼 것 없음」 등급(P8 §2).
    // ⛔ status-info 로 되돌리지 말 것: 같은 줄의 「총거래액미입력」 배지가 info 라 두 알약이 한 색이 된다.
    case "upcoming":
      return "secondary";
    default:
      return "secondary";
  }
}

export function MobileCampaignCard({
  campaign,
  variant = "pipeline",
  groupMemberCount,
  onOpen,
}: MobileCampaignCardProps) {
  const isGroup = groupMemberCount != null && groupMemberCount > 1;
  const action = getCampaignAction(campaign);
  // 「빠진 것」 판정 SSOT — 데스크톱 판매 관리 카드(`campaign-card.tsx`)와 같은 함수·같은 낱말을 읽는다.
  // ⛔ 여기서 세팅 창·채널·주문관리·실매출 조건을 손으로 다시 쓰지 말 것(종전 사본이 갈라질 뻔했다).
  const gaps = getCampaignGaps(campaign);
  const setupGap = gaps.find((gap) => GAPS_OWNED_BY_LAUNCH_READINESS.has(gap.key)) ?? null;
  const salesGap = gaps.find((gap) => gap.key === "SALES_MISSING") ?? null;
  const actionLabel = action.dueDate
    ? `${action.label} - ${formatCampaignActionDate(action.dueDate)}`
    : action.label;
  // 기간 미정(T-313)이면 날짜는 자리표시다 — 「미정」만 쓴다.
  const periodLabel = campaign.periodUnset ? "미정" : `${campaign.startDate.slice(5)} ~ ${campaign.endDate.slice(5)}`;
  // 정산 변형의 상태 문구 — 채널 슬롯 순서의 **첫 미완료 칸**이 곧 다음 할 일이다.
  // ⛔ `!입금 → 입금 확인 필요` 로 되돌리지 말 것: 자사몰은 입금 칸이 없어 그 플래그가
  // 영원히 false 라, 공급사·셀러 지급을 다 끝낸 캠페인도 「입금 확인 필요」로 굳는다.
  const nextMoneySlot = resolveCampaignMoneySlots(campaign.salesChannel).find(
    (slot) => !campaign[slot.flagField],
  );
  // 상대는 남긴다(「셀러 지급대기」) — 자사몰은 공급사·셀러 두 칸이 같은 「지급」이라 상대 없이는
  // 구분이 안 된다(#453). 지시문 「~ 필요」는 쓰지 않는다(상태 낱말 기준 2026-10-08).
  const settlementState = nextMoneySlot
    ? `${nextMoneySlot.counterpartLabel} ${nextMoneySlot.verb}대기`
    : "정산완료";
  // ₩ 프리픽스 — 홈 펄스·정산 카드·시트 금액 표기(₩1,234,567)와 동일 규약으로 통일.
  // null 은 프리픽스 전에 가드한다(안 하면 "₩-" 가 렌더된다) — mobile-sheet-card 등
  // 같은 규약을 쓰는 표면들의 「금액미확정」 관례를 그대로 따른다(붙여 쓴 한 낱말, 2026-10-08 —
  // 오너가 칸에 직접 넣는 값이 비었을 때만 「미입력」, 계산·정산이 정하는 금액이 아직이면 「금액미확정」).
  const primaryMetricAmount =
    variant === "settlement"
      ? (campaign.actualPayoutAmount ?? campaign.sellerExpense)
      : campaign.actualSales;
  const primaryMetric =
    primaryMetricAmount == null
      ? variant === "settlement"
        ? "금액미확정"
        : "미입력" // 실매출은 오너가 넣는 값 — 데스크톱 「총거래액미입력」과 같은 뜻
      : `₩${formatCurrency(primaryMetricAmount)}`;
  const primaryMetricLabel = variant === "settlement" ? settlementState : "총거래액";
  // 마진은 그룹(첫 멤버 값이라 오독)·정산 변형에서 숨긴다 — 적자 배지도 마진의 캐리어라
  // 마진이 안 보이는 카드에는 함께 숨긴다(근거 없는 배지 방지).
  const showMargin = variant !== "settlement" && !isGroup;
  const isLoss = showMargin && campaign.netMarginRate < 0;

  return (
    // 프레스는 아이폰식 회색 하이라이트(P8 프레스 표 ①) — 축소는 그리드 타일 전용.
    <article className="rounded-2xl border border-border bg-card p-3.5 shadow-soft-sm transition-colors duration-150 active:bg-black/[0.06]">
      <button
        type="button"
        onClick={() => onOpen(campaign)}
        className="flex w-full flex-col gap-2.5 text-left"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-[14px] font-bold text-slate-800 tracking-tight">
              {campaign.dealName}
            </div>
            {/* 셀러·브랜드 — 일정 리스트/상세 시트와 동일한 아이콘+뮤트 패턴으로 통일(item 7).
                딜명만 강조 티어, 나머지 부가정보는 text-xs 뮤트 한 티어로 정리. */}
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-medium text-slate-500">
              <span className="inline-flex min-w-0 items-center gap-1">
                <UserRoundIcon aria-hidden="true" className="size-3 shrink-0 text-slate-400" />
                <span className="truncate text-slate-600">{campaign.sellerName}</span>
              </span>
              {isGroup ? (
                // 조합 캠페인 그룹 카드 — 상세 시트 헤더의 "N개 딜" 배지와 동일 스타일.
                <Badge className="shrink-0 bg-primary/10 text-primary hover:bg-primary/10 border-0 h-5 px-1.5 text-[10px]">
                  {groupMemberCount}개 판매 조건
                </Badge>
              ) : null}
              {campaign.deal?.brandName || campaign.partnerName ? (
                <span className="truncate">· {campaign.deal?.brandName || campaign.partnerName}</span>
              ) : null}
            </div>
          </div>
          <StatusBadge status={campaign.status as CampaignStatus} className="shrink-0 text-[10px] h-5 shadow-soft-sm" />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 할 일이 끝난 단계(정산완료·드랍)는 낱말이 없다 — 빈 배지를 그리지 않는다. */}
          {actionLabel ? (
            <Badge variant={toneVariant(action.tone)} className="text-[10px] px-2 py-0.5 h-5">
              {actionLabel}
            </Badge>
          ) : null}
          {/* 세팅 대기의 "업데이트 지연"은 SSOT 에서 제거됐다(updatedAt = 배치 나이라
              구조적 오탐). 그 자리를 대신하는 실제 할 일 — 데스크톱 카드와 같은 판정
              (`campaign-gaps.ts`)을 쓴다. 모바일은 오너가 현장에서 보는 표면이라
              데스크톱에만 신호를 두면 여기만 조용해진다(P3 리스크 감지).
              낱말도 데스크톱 카드와 같다 — 붙여 쓴 상태 명사(「채널미지정」·「주문관리미등록」·
              「정체 N일」, 상태 표시 기준 ①, 2026-10-08). 카드 전체가 버튼이라 설명창(hint)은 달지 않는다. */}
          {setupGap ? (
            <Badge variant="status-caution" className="text-[10px] px-2 py-0.5 h-5">
              {setupGap.label}
            </Badge>
          ) : action.isStagnant ? (
            <Badge variant="status-caution" className="text-[10px] px-2 py-0.5 h-5">
              정체 {action.stagnantDays}일
            </Badge>
          ) : null}
          {/* 총거래액 미입력 — 데스크톱 카드와 같은 info 톤(정체 앰버와 구분되는 쿨 계열, 오너 결정 2026-07-16). */}
          {salesGap ? (
            <Badge variant="status-info" className="text-[10px] px-2 py-0.5 h-5">
              {salesGap.label}
            </Badge>
          ) : null}
          {campaign.hasPriceViolation ? (
            <span title={`최저가 위반 판매 조건 ${campaign.violatedDealCount ?? 0}건`}>
              {/* 리터럴 red-600 → status-urgent 토큰. 같은 카드의 지연 배지(toneVariant)가 이미
                  --status-urgent 를 쓰고 있어 같은 "위험" 의미에 빨강 두 개가 공존했다. */}
              <Badge variant="status-urgent" className="text-[10px] px-2 py-0.5 h-5">
                최저가위반
              </Badge>
            </span>
          ) : null}
          {/* 적자 = 마진 숫자 색과 짝을 이루는 2번째 캐리어. 마진 글씨는 11px 이고 카드가 목록으로
              수십 장 쌓여 실외 시인성이 가장 나쁜 자리라, 숫자 색만으로는 안 읽힌다(P3).
              색은 같은 카드의 지연 배지(toneVariant)와 같은 status-urgent 계열 — 적자는 심각도지
              자금 방향이 아니다. --money-out 은 쓰지 않는다(그 토큰 주석이 "지급은 위험이
              아니라서 --status-urgent 에 흡수할 수 없다"고 선언한 반대편 축이다). */}
          {isLoss ? (
            <Badge variant="status-urgent" className="text-[10px] px-2 py-0.5 h-5">
              적자
            </Badge>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium text-slate-500 mt-0.5">
          <span className="bg-slate-100/80 px-2 py-0.5 rounded-md tabular-nums">{periodLabel}</span>
          <span>
            {primaryMetricLabel} <span className="font-bold tabular-nums text-slate-700">{primaryMetric}</span>
          </span>
          {/* 마진은 음수(적자)일 때만 색이 붙는다 — 카드가 목록으로 수십 장 쌓이므로 흑자까지
              칠하면 적자가 안 튄다("주의가 필요한 소수에만", P8). 실매출은 모든 카드가 가지므로
              색을 줘도 변별력이 0이라 손대지 않는다.
              -text 변형인 이유: 이 값은 11px 소형 텍스트다. 기본 --status-urgent(#BF5050)은 흰
              배경에서 4.69:1 로 AA 경계라 --status-urgent-text(#8F3C3C, 7.29:1)를 쓴다 —
              mobile-outreach-view 의 경과일 램프가 같은 근거로 같은 선택을 했다. 적자 배지와
              같은 hex 라 배지·숫자가 한 색으로 읽힌다. */}
          {showMargin ? (
            <span>
              마진{" "}
              <span className={cn("font-bold tabular-nums", isLoss ? "text-status-urgent-text" : "text-slate-700")}>
                {campaign.netMarginRate}%
              </span>
            </span>
          ) : null}
        </div>
      </button>
    </article>
  );
}
