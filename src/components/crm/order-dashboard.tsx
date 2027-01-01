'use client';

import React, { useEffect, useRef, useState } from 'react';
import { CrmShell } from './crm-shell';
import { useUserRole } from '@/hooks/use-user-role';
import { Button } from '@/components/ui/button';
import { DataEmpty } from '@/components/ui/empty';
import { BarChart3, ChevronDown, Clock, Lock, LockOpen, MoreVertical, PieChart, PlusIcon, RefreshCw, Settings } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

type Campaign = {
  id: string;
  name: string;
  template: string | null; // 이 필드만 정본 `@/types/campaign` 과 맞춤 — DB 가 비울 수 있다(T-235). 사본 전체 정리는 아래 주석 참조
  sellerName: string;
  toEmail?: string;
  ccEmail?: string;
  tasks: DailyTask[];
  mappings?: any[];
  thumbnailUrl?: string;
  orderConfirmedCount?: number;
  pendingCount?: number;
  shippingCount?: number;
  completedCount?: number;
  totalOrders?: number;
  totalRevenue?: number;
  isActive?: boolean;
  category?: string;
  salePeriod?: string;
};


// ⚠️ 이 파일 위쪽의 로컬 `Campaign`(9행)은 실제 응답보다 좁은 **옛 사본**이다(periodLabel·productStatus
// 등이 빠져 있다). 목록 파이프라인에 그 타입을 끼우면 기존 접근이 전부 타입 오류로 터지므로,
// 서버 페이로드를 다루는 새 코드는 정본 타입을 쓴다. 로컬 사본 정리는 이 변경의 범위 밖이다.
import type { Campaign as CampaignPayload } from '@/types/campaign';
import { buildPurchaseOrderMailDefaults } from '@/lib/order-converter/purchase-order-mail-defaults';
import { mergeExpandedCampaignDetails } from '@/lib/order-converter/settled-campaign-collapse';
import { patchCampaign, type CampaignPatchResult } from '@/lib/campaign-patch';
import { buildStorePeriodPatchBody } from '@/lib/order-converter/sale-window';
import { rankCampaignCardCautions, type CampaignCardCaution } from '@/lib/order-converter/campaign-card-cautions';
import { deriveReplySentDates } from '@/lib/order-converter/invoice-reply-status';
import { InvoiceReplyLine } from './invoice-reply-line';
import { PoReadyLine } from './po-ready-line';
import { StatusDot } from './status-dot';
import { SegmentToggle } from './segment-toggle';
import { cautionLabel, OrderListGroupHeader, OrderListHeader, OrderListLegend, OrderListRow } from './order-campaign-list';
import { shortPeriod } from '@/lib/order-converter/short-period';
import { resolveOrderListStage, sortForOrderList, type OrderListAction } from '@/lib/order-converter/order-list-stage';
import { useOrderViewMode, type OrderViewMode } from '@/hooks/use-order-view-mode';
import { useCampaigns } from '@/hooks/useCampaigns';
import { useNaverProducts } from '@/hooks/useNaverProducts';
import { notify } from '@/lib/toast';
import CampaignCreateModal from './shipping/modals/CampaignCreateModal';
import CampaignEditModal from './shipping/modals/CampaignEditModal';
import EmailSendModal from './shipping/modals/EmailSendModal';
import DelayDispatchModal from './shipping/modals/DelayDispatchModal';
import ProductSelectModal from './shipping/modals/ProductSelectModal';
import SalesReportModal from './shipping/modals/SalesReportModal';
import CampaignInsightsModal from './shipping/modals/CampaignInsightsModal';

import { downloadExcelBlob } from '@/lib/order-converter/export-utils';
import type { TrackingData } from '@/lib/order-converter/order-parser';
import { isNaverProductOrderId } from '@/lib/order-converter/naver-order-id';
import {
  buildNaverDispatchRequests,
  confirmCourierChoices,
  type CourierChoices,
  type UnresolvedCourierGroup,
} from '@/lib/order-converter/courier-code';
import CourierChoiceDialog from './courier-choice-dialog';
import RepeatedOrderDialog from './repeated-order-dialog';
import type { RepeatedOrder } from '@/lib/order-converter/po-file-history';
import { formatLastSyncLabel } from '@/lib/date-utils';
import {
  buildConfirmOrderLog,
  buildRequestPoLog,
  buildFetchInvoiceLog,
  buildRegisterInvoiceLog,
  ORDER_ACTION_LABELS,
  type OrderActionLogInput,
  type OrderAction,
  type OrderActionStatus,
} from '@/lib/order-converter/action-log';
import ClaimList from './claim-list';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useClaims } from '@/hooks/useClaims';
import { displayLabel } from "@/lib/display-label";
import { PURCHASE_ORDER_COPY } from '@/lib/order-converter/purchase-order-client';
import { ListSkeleton } from "@/components/crm/list-skeleton";

type DailyTask = {
  id: string;
  date: string;
  status: string;
};

// 캠페인 카드 배지/요약 바 클릭 시 열리는 클레임 서브뷰 필터.
// 별도 화면(탭)이 아니라 캠페인 맥락 안 서브뷰로 반품/교환을 통합한다(B3).
type ClaimFilter = { kind: 'campaign'; campaignName: string; orderIds?: string[] | null } | { kind: 'unmatched' } | { kind: 'all-in-progress' } | null;

// 송장 지연 상품주문 1건(배송대기 중 발주요청 후 경과 2일↑인 경고 건만). 서버(campaigns-handler)가
// "모든 배송대기"가 아니라 파악이 필요한 경고 건만 골라 카드에 실어 보낸다 — 클릭 시 즉시 팝오버.
type PendingOrderLine = {
  productOrderId: string;
  ordererName: string;
  receiverName: string;
  optionName: string;
  quantity: number;
  paymentDate: string | null;
  poRequestedAt: string | null;
};

// 배송 지연 경고 상품주문 1건(배송중=네이버 DELIVERING 중, 배송 경과가 임계값↑인 건만).
// 서버가 "모든 배송중"이 아니라 파악이 필요한 경고 건만 골라 카드에 실어 보낸다(클릭 시 즉시 팝오버).
// 발송 시각 필드가 스냅샷에 없어, 배송 경과는 결제/주문 시각(paymentDate) 기준(카드 경고와 동일).
type ShippingOrderLine = {
  productOrderId: string;
  ordererName: string;
  receiverName: string;
  optionName: string;
  quantity: number;
  paymentDate: string | null;
};

// 송장 지연 팝오버(배송대기 중 발주요청 후 경과 2일↑인 건). 운영자가 "어떤 건 거래처에 송장을
// 독촉할지" 판단하는 화면이라, "모든 배송대기"가 아니라 파악이 필요한 경고 건만 담는다(서버가 이미
// 걸러 보냄). 핵심 판단값 "발주요청 후 경과일"을 좌측에 크게 세운다. 임계값 2일 = 카드 배송대기
// 경고(pendingDelayDays)와 동일 집합. 데스크톱 카드 전용(P5). 배송 지연 팝오버와 대칭.
// 카드 1행 주의 배지·+N 칩의 눌림 영역 확장(T-180). 보이는 크기(≈22px)는 그대로 두고 투명 의사요소로
// 위아래 1px씩 넓혀 고밀도 화면 기준 24px을 채운다 — 같은 줄 배지가 한 개만 커져 어긋나는 것을 막는다.
const CAUTION_HIT_AREA = 'relative before:absolute before:inset-x-0 before:-inset-y-px';
// 주의 낱말 옆의 조작 버튼(「맞추기」「내역」). 상태 낱말은 누르는 요소가 아니다 — 조작은 이 버튼이
// 따로 맡는다(상태 낱말 기준 ④, 오너 확정 2026-10-08). 색은 옆 낱말의 점이 이미 지므로 버튼은 무채색.
const CAUTION_TRIGGER_CLASS = `inline-flex items-center gap-0.5 rounded-full border border-key-edge bg-card shadow-key active:shadow-key-pressed px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-focus-ring focus:outline-none cursor-pointer whitespace-nowrap ${CAUTION_HIT_AREA}`;

function PendingOrdersPopover({ campName, orders, onClose }: { campName: string; orders: PendingOrderLine[]; onClose: () => void }) {
    // eslint-disable-next-line react-hooks/purity
  const now = Date.now(); // 클릭(마운트 후)에만 렌더되므로 하이드레이션 불일치 없음
  const fmtMd = (iso: string | null) => {
    if (!iso) return '—';
    const d = new Date(iso);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  };
  const elapsedDays = (iso: string | null): number | null =>
    iso ? Math.floor((now - new Date(iso).getTime()) / 86400000) : null;

  return (
    // Radix Popover(포털)로 전환(오너 2026-07-24) — 수제 absolute 배치는 페이지 하단·우측에서 뷰포트
    // 밖으로 잘렸다. 포털+충돌 회피(flip/shift)+available-height 캡으로 어디서 열려도 화면 안에 든다.
    // modal: 구 백드롭과 동일하게 바깥 클릭을 삼켜 카드 아코디언 토글로 번지지 않게 한다.
    <PopoverContent
      align="start"
      sideOffset={8}
      collisionPadding={12}
      aria-label={`${campName} 송장 지연 목록`}
      onClick={(e) => e.stopPropagation()}
      className="flex w-[420px] max-w-[calc(100vw-3rem)] flex-col overflow-hidden rounded-xl border-border bg-popover p-0 shadow-overlay max-h-[min(420px,var(--radix-popover-content-available-height))]"
    >
        <div className="flex shrink-0 items-center justify-between px-4 py-2.5 border-b border-border bg-muted/60">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-destructive shrink-0" aria-hidden="true" />
            <span className="text-[12px] font-bold text-slate-700 shrink-0">송장 지연 {orders.length}건</span>
            <span className="text-[11px] text-slate-500 font-medium truncate">발주요청 2일↑ · 송장 독촉 · 오래된 순</span>
          </div>
          <button type="button" onClick={onClose} className="text-slate-500 hover:text-slate-600 p-0.5 shrink-0" aria-label="닫기">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>
        {orders.length === 0 ? (
          <div className="px-4 py-6 text-center text-[12px] text-slate-500">송장 지연 주문 없음</div>
        ) : (
          <div className="min-h-0 flex-1 max-h-[320px] overflow-y-auto divide-y divide-slate-100">
            {orders.map((o) => {
              const days = elapsedDays(o.poRequestedAt);
              const warn = days != null && days >= 2;
              return (
                <div key={o.productOrderId} className="px-4 py-2.5 flex items-start gap-3">
                  {/* 경과일 — 핵심 판단 값(2일↑ 경고 톤) */}
                  <div className="shrink-0 w-12 flex flex-col items-center pt-0.5">
                    {days != null ? (
                      <span className={`text-[16px] font-black tabular-nums leading-none ${warn ? 'text-destructive' : 'text-slate-700'}`}>{days}<span className="text-[10px] font-bold">일</span></span>
                    ) : (
                      <span className="text-[13px] font-bold text-slate-300 leading-none">·</span>
                    )}
                    <span className={`text-[9px] mt-1 font-semibold ${warn ? 'text-destructive' : 'text-slate-500'}`}>발주경과</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[12px]">
                      <span className="font-bold text-slate-800 truncate">{o.ordererName || '구매자 미상'}</span>
                      {o.receiverName && o.receiverName !== o.ordererName && (
                        <span className="text-slate-500 shrink-0 truncate">→ {o.receiverName}</span>
                      )}
                      <span className="text-slate-300 shrink-0" aria-hidden="true">·</span>
                      <span className="tabular-nums text-slate-500 shrink-0">{o.quantity}개</span>
                    </div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">{o.optionName || '옵션 없음'}</div>
                    <div className="text-[10px] text-slate-500 tabular-nums mt-0.5 flex flex-wrap gap-x-2">
                      <span>주문 {o.productOrderId}</span>
                      <span aria-hidden="true">·</span>
                      <span>결제 {fmtMd(o.paymentDate)}</span>
                      <span aria-hidden="true">·</span>
                      <span>발주 {fmtMd(o.poRequestedAt)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
    </PopoverContent>
  );
}

// 배송 지연 팝오버. 운영자가 "어떤 건이 배송 지연이라 택배사/고객에 확인할지" 판단하는 화면이라,
// "모든 배송중"이 아니라 파악이 필요한 경고 건(배송 경과 5일↑)만 담는다(서버가 이미 걸러 보냄).
// 핵심 판단값인 "배송 경과일"(주문 후 경과)을 좌측에 크게 세운다. 임계값 5일 = 카드 배송중 경고
// (shippingDelayDays)와 동일 집합. 데스크톱 카드 전용(P5). 배송대기 팝오버(PendingOrdersPopover)와 대칭.
// 배송 지연·발주 지연 공용 팝오버. 라벨만 파라미터화(기본값=배송 지연)해 주문확인 후 발주 지연에도 재사용한다.
function DelayOrdersPopover({ campName, orders, onClose, heading = '배송 지연', hint = '5일↑ 배송중 · 택배사/고객 확인 · 오래된 순', elapsedLabel = '배송경과', warnDays = 5 }: { campName: string; orders: ShippingOrderLine[]; onClose: () => void; heading?: string; hint?: string; elapsedLabel?: string; warnDays?: number }) {
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now(); // 클릭(마운트 후)에만 렌더되므로 하이드레이션 불일치 없음
  const fmtMd = (iso: string | null) => {
    if (!iso) return '—';
    const d = new Date(iso);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  };
  const elapsedDays = (iso: string | null): number | null =>
    iso ? Math.floor((now - new Date(iso).getTime()) / 86400000) : null;

  return (
    // Radix Popover(포털)로 전환(오너 2026-07-24) — 클리핑 근절 사유는 PendingOrdersPopover 주석 참조
    <PopoverContent
      align="start"
      sideOffset={8}
      collisionPadding={12}
      aria-label={`${campName} ${heading} 목록`}
      onClick={(e) => e.stopPropagation()}
      className="flex w-[420px] max-w-[calc(100vw-3rem)] flex-col overflow-hidden rounded-xl border-border bg-popover p-0 shadow-overlay max-h-[min(420px,var(--radix-popover-content-available-height))]"
    >
        <div className="flex shrink-0 items-center justify-between px-4 py-2.5 border-b border-border bg-muted/60">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-destructive shrink-0" aria-hidden="true" />
            <span className="text-[12px] font-bold text-slate-700 shrink-0">{heading} {orders.length}건</span>
            <span className="text-[11px] text-slate-500 font-medium truncate">{hint}</span>
          </div>
          <button type="button" onClick={onClose} className="text-slate-500 hover:text-slate-600 p-0.5 shrink-0" aria-label="닫기">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>
        {orders.length === 0 ? (
          <div className="px-4 py-6 text-center text-[12px] text-slate-500">{heading} 주문 없음</div>
        ) : (
          <div className="min-h-0 flex-1 max-h-[320px] overflow-y-auto divide-y divide-slate-100">
            {orders.map((o) => {
              const days = elapsedDays(o.paymentDate);
              const warn = days != null && days >= warnDays;
              return (
                <div key={o.productOrderId} className="px-4 py-2.5 flex items-start gap-3">
                  {/* 경과일 — 핵심 판단 값(5일↑ 경고 톤, 카드 배송중 경고와 동일 기준) */}
                  <div className="shrink-0 w-12 flex flex-col items-center pt-0.5">
                    {days != null ? (
                      <span className={`text-[16px] font-black tabular-nums leading-none ${warn ? 'text-destructive' : 'text-slate-700'}`}>{days}<span className="text-[10px] font-bold">일</span></span>
                    ) : (
                      <span className="text-[13px] font-bold text-slate-300 leading-none">·</span>
                    )}
                    <span className={`text-[9px] mt-1 font-semibold ${warn ? 'text-destructive' : 'text-slate-500'}`}>{elapsedLabel}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[12px]">
                      <span className="font-bold text-slate-800 truncate">{o.ordererName || '구매자 미상'}</span>
                      {o.receiverName && o.receiverName !== o.ordererName && (
                        <span className="text-slate-500 shrink-0 truncate">→ {o.receiverName}</span>
                      )}
                      <span className="text-slate-300 shrink-0" aria-hidden="true">·</span>
                      <span className="tabular-nums text-slate-500 shrink-0">{o.quantity}개</span>
                    </div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">{o.optionName || '옵션 없음'}</div>
                    <div className="text-[10px] text-slate-500 tabular-nums mt-0.5 flex flex-wrap gap-x-2">
                      <span>주문 {o.productOrderId}</span>
                      <span aria-hidden="true">·</span>
                      <span>결제 {fmtMd(o.paymentDate)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
    </PopoverContent>
  );
}

// 판매기간(campEnd) 종료 후 들어온 발주 대상 주문 1건. 발주서엔 실리지만 주문확인 집계엔 미포함 —
// 카드 '판매기간 후 N건' 배지 클릭 시 이 목록으로 어떤 주문인지 보여준다(최신순, 서버 100건 캡).
type PostPeriodOrderLine = {
  productOrderId: string;
  ordererName: string;
  receiverName: string;
  optionName: string;
  quantity: number;
  paymentDate: string | null;
};

// 판매기간 후 주문 팝오버. 핵심 판단값은 "언제 들어왔나"(주문일)라, 좌측에 월/일을 세운다.
// caution 톤(연장 반영 or 마감 확인이 필요한 안내 신호). 데스크톱 카드 전용(P5).
function PostPeriodOrdersPopover({ campName, salePeriod, totalCount, orders, onClose }: { campName: string; salePeriod: string; totalCount: number; orders: PostPeriodOrderLine[]; onClose: () => void }) {
  const fmtMd = (iso: string | null) => {
    if (!iso) return '—';
    const d = new Date(iso);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  };
  return (
    // Radix Popover(포털)로 전환(오너 2026-07-24) — 클리핑 근절 사유는 PendingOrdersPopover 주석 참조
    <PopoverContent
      align="start"
      sideOffset={8}
      collisionPadding={12}
      aria-label={`${campName} 판매기간 후 주문 목록`}
      onClick={(e) => e.stopPropagation()}
      className="flex w-[440px] max-w-[calc(100vw-3rem)] flex-col overflow-hidden rounded-xl border-border bg-popover p-0 shadow-overlay max-h-[min(440px,var(--radix-popover-content-available-height))]"
    >
        <div className="shrink-0 px-4 py-2.5 border-b border-border bg-status-caution-bg/60">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-status-caution shrink-0" aria-hidden="true" />
              <span className="text-[12px] font-bold text-slate-700 shrink-0">판매기간 후 주문 {totalCount.toLocaleString()}건</span>
            </div>
            <button type="button" onClick={onClose} className="text-slate-500 hover:text-slate-600 p-0.5 shrink-0" aria-label="닫기">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>
          <div className="text-[11px] text-slate-500 mt-1 leading-relaxed">
            판매기간({salePeriod || '미상'}) <b>이후</b> 결제된 발주 대상 주문. 발주서엔 실리지만 주문확인 집계엔 미포함.
            이 건들도 회차 성과에 넣으려면 <b>판매관리</b>에서 해당 회차의 종료일을 늘리세요(집계 기간의 정본은 판매관리 일정입니다).
            판매를 끝낼 거면 <b>판매마감</b>으로 확정하세요.
          </div>
        </div>
        {orders.length === 0 ? (
          <div className="px-4 py-6 text-center text-[12px] text-slate-500">표시할 주문 없음</div>
        ) : (
          <div className="min-h-0 flex-1 max-h-[320px] overflow-y-auto divide-y divide-slate-100">
            {orders.map((o) => (
              <div key={o.productOrderId} className="px-4 py-2.5 flex items-start gap-3">
                <div className="shrink-0 w-12 flex flex-col items-center pt-0.5">
                  <span className="text-[13px] font-black tabular-nums leading-none text-status-caution">{fmtMd(o.paymentDate)}</span>
                  <span className="text-[9px] mt-1 font-semibold text-slate-500">주문일</span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[12px]">
                    <span className="font-bold text-slate-800 truncate">{o.ordererName || '구매자 미상'}</span>
                    {o.receiverName && o.receiverName !== o.ordererName && (
                      <span className="text-slate-500 shrink-0 truncate">→ {o.receiverName}</span>
                    )}
                    <span className="text-slate-300 shrink-0" aria-hidden="true">·</span>
                    <span className="tabular-nums text-slate-500 shrink-0">{o.quantity}개</span>
                  </div>
                  <div className="text-[11px] text-slate-500 truncate mt-0.5">{o.optionName || '옵션 없음'}</div>
                  <div className="text-[10px] text-slate-500 tabular-nums mt-0.5">주문 {o.productOrderId}</div>
                </div>
              </div>
            ))}
            {totalCount > orders.length && (
              <div className="px-4 py-2 text-center text-[11px] text-slate-500">외 {(totalCount - orders.length).toLocaleString()}건 (최신 {orders.length}건만 표시)</div>
            )}
          </div>
        )}
    </PopoverContent>
  );
}

type StorePeriodDriftInfo = NonNullable<CampaignPayload['storePeriodDrift']>;

/**
 * 스토어 판매기간이 화면 기간과 다를 때 뜨는 팝오버.
 *
 * 왜 자동 반영이 아닌가: 화면 기간과 매출 집계의 정본은 판매관리 일정이고(오너 2026-07-15),
 * 스토어는 '마감 뒤 취소·교환 주문을 받으려고 잠깐 다시 여는' 운영 때문에 실제 회차 경계와
 * 어긋난다. 그래서 어긋남을 보여주고 **오너가 한 번 눌러** 맞춘다(오너 결정 2026-09-17).
 * 맞추기는 판매관리 캠페인 PATCH 를 그대로 타므로 그룹 일정 팬아웃·구글 캘린더·단축링크
 * 만료가 전부 기존 경로로 따라온다(⛔ 전용 쓰기 경로를 새로 만들지 말 것 — 그 훅들이 빠진다).
 */
function StorePeriodDriftPopover({ campName, currentLabel, drift, isSyncing, onSync, onClose }: {
  campName: string;
  currentLabel: string;
  drift: StorePeriodDriftInfo;
  isSyncing: boolean;
  onSync: () => void;
  onClose: () => void;
}) {
  const canSync = drift.storeEndYmd !== null;
  const endOnly = drift.scope === 'end-only';
  return (
    <PopoverContent
      align="start"
      sideOffset={8}
      collisionPadding={12}
      aria-label={`${campName} 스토어 판매기간 차이`}
      onClick={(e) => e.stopPropagation()}
      className="flex w-[380px] max-w-[calc(100vw-3rem)] flex-col overflow-hidden rounded-xl border-border bg-popover p-0 shadow-overlay"
    >
      <div className="shrink-0 px-4 py-2.5 border-b border-border bg-status-caution-bg/60">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-status-caution shrink-0" aria-hidden="true" />
            <span className="text-[12px] font-bold text-slate-700 shrink-0">
              {endOnly ? '스토어 종료일이 다릅니다' : '스토어 판매기간이 다릅니다'}
            </span>
          </div>
          <button type="button" onClick={onClose} className="text-slate-500 hover:text-slate-600 p-0.5 shrink-0" aria-label="닫기">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>
      </div>
      <div className="px-4 py-3 space-y-2.5">
        {/* 순서는 '지금 값 → 바뀔 값'이다(자연스러운 독해 순서). 색은 바뀔 값(스토어)에만 남겨
            "이게 다른 값이고 버튼이 적용할 값"이 읽히게 한다. */}
        <dl className="space-y-1.5 text-[12px]">
          <div className="flex items-baseline gap-2">
            <dt className="w-[92px] shrink-0 text-slate-500">{endOnly ? '판매관리 종료일' : '판매관리 일정'}</dt>
            <dd className="font-bold tabular-nums text-slate-700">{currentLabel || '기간 정보 없음'}</dd>
          </div>
          <div className="flex items-baseline gap-2">
            <dt className="w-[92px] shrink-0 text-slate-500">{endOnly ? '스토어 종료일' : '네이버 스토어'}</dt>
            <dd className="font-bold tabular-nums text-status-caution">{drift.storeLabel}</dd>
          </div>
        </dl>
        <p className="text-[11px] text-slate-500 leading-relaxed">
          화면의 판매기간과 매출 집계는 <b>판매관리 일정</b>을 따릅니다. 스토어에서 기간을 바꿔도 여기에는
          자동으로 반영되지 않습니다. 아래 버튼을 누르면 이 캠페인에 연결된 회차 {drift.salesCampaignIds.length}건의
          판매관리 {endOnly ? '종료일' : '일정'}이 스토어 {endOnly ? '종료일' : '기간'}로 바뀌고, 정산 명세서와
          구글 캘린더도 같은 날짜가 됩니다.
        </p>
        {/* 판매가 끝난 상태의 스토어 시작일은 네이버가 종료일 기준으로 다시 쓴 값이라 쓰지 않는다
            (실사고 2026-09-17: 그 값을 반영해 회차 시작일이 망가졌다). 왜 종료일만 바뀌는지 알려
            준다 — 이유 없이 항목이 줄면 오너가 기능 고장으로 읽는다. */}
        {endOnly && (
          <p className="text-[11px] text-slate-500 leading-relaxed">
            {drift.startKeptReason === 'sales-before-store-start' ? (
              /* 스토어가 기간을 뒤로 다시 잡아도 회차는 첫 매출일에 이미 시작했다(오너 결정 2026-09-24).
                 시작일을 따라 옮기면 그 사이 매출이 집계에서 빠진다. */
              <>
                스토어 시작일보다 앞선 날에 <b>이미 매출이 있습니다</b>. 시작일을 옮기면 그 매출이 집계에서
                빠지므로 <b>시작일은 그대로 두고 종료일만</b> 맞춥니다.
              </>
            ) : (
              <>
                이 상품은 스토어에서 이미 <b>판매가 끝난 상태</b>입니다. 그때 네이버가 돌려주는 시작일은 실제와
                달라지므로(종료일 기준으로 다시 씁니다) <b>시작일은 건드리지 않고 종료일만</b> 맞춥니다.
              </>
            )}
          </p>
        )}
        {/* 조합 캠페인은 일정이 묶음 단위로 운영돼(fanOutMemberSchedule) 같은 그룹의 형제 회차 날짜도
            함께 바뀐다 — 그 회차가 **다른 카드**에 속할 수 있으므로 누르기 전에 알린다. 실제 건수는
            응답의 groupScheduleSyncedCount 로 토스트에서 고지한다(고지용 일회성 신호). */}
        <p className="text-[11px] text-slate-500 leading-relaxed">
          조합 캠페인으로 묶인 회차가 있으면 <b>다른 카드의 일정까지</b> 함께 바뀝니다. 조합은 일정을 묶음
          단위로 운영하기 때문이며, 몇 건이 함께 바뀌었는지는 실행 후 알려 드립니다.
        </p>
        <p className="text-[11px] text-slate-500 leading-relaxed">
          마감 뒤 취소나 교환 주문을 받으려고 스토어를 잠깐 다시 연 경우라면 맞추지 마세요.
        </p>
        {canSync ? (
          <Button type="button" size="sm" className="w-full" disabled={isSyncing} onClick={onSync}>
            {isSyncing
              ? '맞추는 중…'
              : endOnly
                ? '판매관리 종료일을 스토어 종료일로 맞추기'
                : '판매관리 일정을 스토어 기간으로 맞추기'}
          </Button>
        ) : (
          /* 버튼 자리를 대체하는 문장이라 바로 위 설명과 같은 톤이면 "여기가 끝"이라는 무게가 안 선다. */
          <p className="text-[11px] font-medium text-slate-600 leading-relaxed rounded-lg bg-slate-50 px-3 py-2">
            스토어 종료일이 미정이라 자동으로 맞출 수 없습니다. 판매관리에서 종료일을 직접 입력하세요.
          </p>
        )}
      </div>
    </PopoverContent>
  );
}

type OrderActionLogRow = {
  id: string;
  action: OrderAction;
  status: OrderActionStatus;
  successCount: number;
  failCount: number;
  skipCount: number;
  errorMessage: string | null;
  details: { failed?: Array<{ productOrderId?: string; reason?: string }>; skipped?: Array<{ productOrderId?: string; reason?: string }>; fileName?: string } | null;
  actor: string;
  createdAt: string;
};

const ORDER_VIEW_OPTIONS: ReadonlyArray<{ value: OrderViewMode; label: string }> = [
  { value: 'card', label: '카드' },
  { value: 'list', label: '목록' },
];

/** 서버가 요약으로 접어 보낸 캠페인인가(`settled-campaign-collapse` 가 찍는 표식). */
const isCollapsedCampaign = (camp: CampaignPayload): boolean => (camp as unknown as { isCollapsed?: boolean }).isCollapsed === true;

/**
 * 미리보기 패널의 탭 하나 — 제목 아래에 **그 탭 데이터가 어느 캠페인 것인지** 적는다.
 *
 * 두 탭은 서로 다른 캠페인 것일 수 있는데(발주=A, 송장=B), 패널이 카드 아래에 붙으면서
 * **위치가 소속을 주장**하게 됐다. 이름이 없으면 B 의 송장을 A 의 것으로 읽는다.
 *
 * ⚠️ **소속 줄은 데이터가 없어도 자리를 비워 둔다**(P8 Layout Stability ②) — 조건부로
 * 마운트하면 탭 하나만 이름을 가질 때 두 탭의 높이가 어긋나 탭바가 흔들린다.
 * ⚠️ 캠페인명은 길다(딜+셀러+옵션). 잘라 쓰고 전체는 `title` 로 넘긴다 — 줄바꿈을 허용하면
 * 탭 높이가 이름 길이에 따라 달라져 같은 흔들림이 난다.
 *
 * ⚠️ **표기는 이 레포의 확립된 탭 어휘를 따른다**(`segmented-tab-card.tsx` 선례) —
 * `role="tablist"`/`role="tab"`/`aria-selected`/`aria-controls` + roving `tabIndex`.
 * 여기만 다른 어휘(`aria-current` 등)를 쓰면 같은 일을 하는 방식이 하나 더 생긴다.
 * ⛔ `role="tab"` 만 붙이고 부모의 `role="tablist"` 를 빠뜨리지 말 것 — 짝이 없으면 무효다.
 */
function PreviewTab({ id, panelId, label, campaignName, isActive, onSelect }: {
  id: string;
  panelId: string;
  label: string;
  campaignName: string | null;
  isActive: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      id={id}
      aria-selected={isActive}
      aria-controls={panelId}
      tabIndex={isActive ? 0 : -1}
      onClick={onSelect}
      className={`px-6 py-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
        isActive ? 'bg-card border-b-2 border-primary' : 'hover:bg-slate-100/60'
      }`}
    >
      <span className={`block text-sm font-bold ${isActive ? 'text-primary' : 'text-slate-500'}`}>
        {label}
      </span>
      <span
        className="mt-0.5 block max-w-[220px] truncate text-[10px] text-slate-500"
        // 자리 예약용 `—` 는 낭독에서 뺀다 — 리더마다 "대시"로 읽히거나 묵음이라 결과가
        // 예측 불가이고, 애초에 의미가 아니라 **높이를 맞추려고** 있는 글자다.
        aria-hidden={campaignName === null ? true : undefined}
        title={campaignName ?? undefined}
      >
        {campaignName ?? '—'}
      </span>
    </button>
  );
}

/** 미리보기 탭의 DOM id — 탭과 패널이 `aria-controls`/`aria-labelledby` 로 서로를 가리킨다. */
const previewTabId = (key: 'orders' | 'tracking') => `preview-tab-${key}`;
const previewPanelId = (key: 'orders' | 'tracking') => `preview-panel-${key}`;

/**
 * 정산까지 끝난 캠페인의 **접힌 줄**. 카드 대신 한 줄만 그린다.
 *
 * 줄에 적는 수치는 마감 시점에 이미 확정돼 저장된 값(매출·주문수)뿐이다 — 아직 안 받아 온
 * 일자별 집계·주문 목록은 0 이나 빈칸으로 **표시하지 않는다.** "안 가져왔다"를 "0건이다"로
 * 보여주는 것이 이 레포가 반복해서 데인 형태다(P7).
 */
function SettledCampaignRow({ camp, isLoading, error, onExpand }: {
  camp: CampaignPayload;
  isLoading: boolean;
  error: string | null;
  onExpand: () => void;
}) {
  const revenue = (camp as unknown as { totalRevenue?: number | null }).totalRevenue;
  const orderCount = (camp as unknown as { distinctOrderCount?: number | null }).distinctOrderCount;
  const period = camp.periodLabel || camp.salePeriod || '기간 정보 없음';

  return (
    <div className="bg-card rounded-2xl shadow-soft-sm border border-border">
      <button
        type="button"
        onClick={onExpand}
        disabled={isLoading}
        aria-expanded={false}
        className="w-full px-6 py-4 flex items-center gap-4 text-left rounded-2xl hover:bg-muted/60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-wait"
      >
        <div className="min-w-0 flex-1">
          <div className="font-bold text-sm text-slate-500 truncate">{camp.name}</div>
          <div className="text-xs text-slate-500 mt-0.5" title={period}>정산 완료 · {shortPeriod(period, { withYear: true })}</div>
        </div>
        <div className="hidden sm:flex items-center gap-5 shrink-0 text-xs text-slate-500">
          {typeof orderCount === 'number' && (
            <span><span className="text-slate-500">주문</span> <b className="text-slate-600">{orderCount.toLocaleString()}</b></span>
          )}
          {typeof revenue === 'number' && (
            <span><span className="text-slate-500">판매금액</span> <b className="text-slate-600">{revenue.toLocaleString()}원</b></span>
          )}
        </div>
        <span className="shrink-0 text-xs text-slate-500 font-medium flex items-center gap-1">
          {isLoading ? '불러오는 중…' : '펼치기'}
          {!isLoading && (
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
          )}
        </span>
      </button>
      {error && (
        <div className="px-6 pb-4 -mt-1 text-xs text-destructive">
          {error} — 다시 누르면 재시도합니다.
        </div>
      )}
    </div>
  );
}

/** 카드 보기에서 끝난 캠페인 묶음을 여닫는 줄. */
function ClosedCampaignsToggle({ count, cautionCount, isOpen, onToggle }: { count: number; cautionCount: number; isOpen: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-expanded={isOpen}
      onClick={onToggle}
      className="flex h-9 items-center justify-between rounded-lg px-2 text-left text-sm font-semibold text-slate-700 transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
    >
      <span>끝난 캠페인 <span className="font-medium tabular-nums text-slate-500">{count}</span>{cautionCount > 0 ? <StatusDot tone="caution" label={`확인 필요 ${cautionCount}`} className="ml-2" /> : null}</span>
      <ChevronDown className={`size-4 text-slate-500 transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
    </button>
  );
}

// 작업 기록 패널 — 4개 액션 버튼(주문확인/발주요청/송장회신/송장등록)의 영속 감사 로그를
// 캠페인 아코디언 상세 최상단에 표시한다. 실사고(중복 송장 실패 미인지) 예방이 목적이므로,
// styleseed 색=의미 규칙대로 '정상'은 회색으로 가라앉히고 실패/부분실패만 색으로 끌어올린다.
// 전역 캐시: 작업 기록은 버튼 액션 외에는 변경되지 않으므로, 아코디언 토글 시 매번 DB를 조회하지 않고 메모리에 캐싱한다.
const actionLogCache = new Map<string, { key: number; data: OrderActionLogRow[] }>();

function CampaignActionLog({ campaignId, refreshKey }: { campaignId: string; refreshKey: number }) {
  const [logs, setLogs] = useState<OrderActionLogRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const cached = actionLogCache.get(campaignId);
    if (cached && cached.key === refreshKey) {
      setLogs(cached.data);
      return;
    }
    setLogs(null);
    setError(null);
    fetch(`/order-converter/api/action-log?campaignId=${encodeURIComponent(campaignId)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('작업 기록을 불러오지 못했습니다.'))))
      .then((d) => {
        if (!cancelled) {
          const fetchedLogs = d.logs ?? [];
          actionLogCache.set(campaignId, { key: refreshKey, data: fetchedLogs });
          setLogs(fetchedLogs);
        }
      })
      .catch((e) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [campaignId, refreshKey]);

  const fmtTime = (iso: string) => {
    const d = new Date(iso);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${mm}/${dd} ${hh}:${mi}`;
  };

  const statusPill = (status: OrderActionStatus) => {
    if (status === 'OK') return { cls: 'border-slate-200 bg-slate-50 text-slate-500', label: '정상' };
    if (status === 'PARTIAL') return { cls: 'border-status-caution/30 bg-status-caution-bg text-status-caution-text', label: '부분 실패' };
    return { cls: 'border-destructive/25 bg-destructive/5 text-status-urgent-text', label: '실패' };
  };

  return (
    <div className="mb-5">
      <div className="flex items-center justify-between mb-4">
        <h4 className="text-sm font-bold text-slate-700">작업 기록</h4>
        {logs && logs.length > 1 && (
          <button onClick={() => setIsExpanded(!isExpanded)} className="text-xs text-slate-500 hover:text-slate-700 font-medium flex items-center gap-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded">
            {isExpanded ? '접기' : `전체 보기 (${logs.length})`}
            <svg className={`w-3.5 h-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
          </button>
        )}
      </div>
      {error ? (
        <div className="text-sm text-destructive bg-card p-4 rounded-xl border border-destructive/20">{error}</div>
      ) : logs === null ? (
        <ListSkeleton label="작업 기록 불러오는 중" rows={3} />
      ) : logs.length === 0 ? (
        <div className="text-sm text-slate-500 italic bg-card p-4 rounded-xl border border-border text-center">
          아직 기록된 작업이 없습니다. 주문확인·발주요청·송장회신·송장등록 실행 시 여기에 남습니다.
        </div>
      ) : (
        <div className="space-y-1.5">
          {logs.slice(0, isExpanded ? logs.length : 1).map((log) => {
            const pill = statusPill(log.status);
            const failed = log.details?.failed ?? [];
            const skipped = log.details?.skipped ?? [];
            // 색=의미: 카드 테두리·에러문구도 상태 3단계를 그대로 따른다(부분실패가 완전실패로 뭉개지지 않게).
            const cardBorder =
              log.status === 'ERROR' ? 'border-destructive/20' : log.status === 'PARTIAL' ? 'border-status-caution/30' : 'border-border';
            const msgColor =
              log.status === 'ERROR' ? 'text-destructive' : log.status === 'PARTIAL' ? 'text-status-caution-text' : 'text-slate-500';
            return (
              <div
                key={log.id}
                className={`bg-card rounded-xl border shadow-soft-sm px-4 py-2.5 ${cardBorder}`}
              >
                <div className="flex items-center gap-3 flex-wrap">
                  <span className="text-[11px] text-slate-500 tabular-nums w-[78px] shrink-0">{fmtTime(log.createdAt)}</span>
                  <span className="text-[13px] font-medium text-slate-700 w-[72px] shrink-0">{displayLabel(ORDER_ACTION_LABELS, log.action)}</span>
                  <span className={`text-[11px] px-2 py-0.5 rounded border ${log.status === 'OK' ? 'font-medium' : 'font-bold'} ${pill.cls}`}>{pill.label}</span>
                  <div className="flex items-center gap-3 text-[12px] tabular-nums ml-auto">
                    {log.successCount > 0 && <span className="text-slate-600">성공 {log.successCount.toLocaleString()}</span>}
                    {log.failCount > 0 && <span className="text-destructive font-bold">실패 {log.failCount.toLocaleString()}</span>}
                    {log.skipCount > 0 && <span className="text-slate-500">스킵 {log.skipCount.toLocaleString()}</span>}
                  </div>
                </div>
                {(log.errorMessage || failed.length > 0 || skipped.length > 0 || log.details?.fileName) && (
                  <div className="mt-1.5 pl-[90px]">
                    {log.errorMessage && (
                      <p className={`text-[12px] ${msgColor}`}>{log.errorMessage}</p>
                    )}
                    {failed.length > 0 && (
                      <details className="mt-1">
                        <summary className="marker:hidden [&::-webkit-details-marker]:hidden text-[11px] font-medium text-destructive underline decoration-destructive/30 underline-offset-2 hover:decoration-destructive/60 cursor-pointer select-none rounded focus-visible:ring-2 focus-visible:ring-focus-ring focus:outline-none">
                          실패 {failed.length.toLocaleString()}건 자세히
                        </summary>
                        <ul className="mt-1 space-y-0.5">
                          {failed.map((f, i) => (
                            <li key={i} className="text-[11px] text-slate-500 font-mono">
                              {f.productOrderId ? `${f.productOrderId}: ` : ''}{f.reason || '사유 미상'}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {skipped.length > 0 && (
                      <details className="mt-1">
                        <summary className="marker:hidden [&::-webkit-details-marker]:hidden text-[11px] text-slate-500 underline decoration-slate-300 underline-offset-2 hover:text-slate-600 hover:decoration-slate-400 cursor-pointer select-none rounded focus-visible:ring-2 focus-visible:ring-focus-ring focus:outline-none">
                          스킵 {skipped.length.toLocaleString()}건 자세히
                        </summary>
                        <ul className="mt-1 space-y-0.5">
                          {skipped.map((s, i) => (
                            <li key={i} className="text-[11px] text-slate-500 font-mono">
                              {s.productOrderId ? `${s.productOrderId}: ` : ''}{s.reason || '사유 미상'}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {log.details?.fileName && (
                      <p className="text-[11px] text-slate-500 mt-1">파일: {log.details.fileName}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function DailyStatusAccordion({ camp }: { camp: any }) {
  const [isExpanded, setIsExpanded] = useState(false);

  const dailyStats = camp.dailyStats || [];
  const tasks = camp.tasks || [];
  const dateSet = new Set<string>([
    ...dailyStats.map((s: any) => s.date),
    ...tasks.map((t: any) => t.date)
  ]);
  const combined = Array.from(dateSet).sort((a, b) => b.localeCompare(a)).map(date => ({
    date,
    stat: dailyStats.find((s: any) => s.date === date) || { orders: 0, revenue: 0 },
    task: tasks.find((t: any) => t.date === date) || null
  }));

  if (combined.length === 0) {
    return (
      <div className="mt-4">
        <h4 className="text-sm font-bold text-slate-700 mb-4">일자별 주문 현황</h4>
        <DataEmpty title="집계된 내역 없음" />
      </div>
    );
  }

  const visibleItems = isExpanded ? combined : combined.slice(0, 1);

  return (
    <div className="mt-4">
      <div className="flex items-center justify-between mb-4">
        <h4 className="text-sm font-bold text-slate-700">일자별 주문 현황</h4>
        {combined.length > 1 && (
          <button onClick={() => setIsExpanded(!isExpanded)} className="text-xs text-slate-500 hover:text-slate-700 font-medium flex items-center gap-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded">
            {isExpanded ? '접기' : `전체 보기 (${combined.length})`}
            <svg className={`w-3.5 h-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
          </button>
        )}
      </div>
      <div className="space-y-3">
        {/* 행은 뷰포트가 아니라 **자기 카드 폭**을 기준으로 한 줄/두 줄을 정한다(`@container`).
            같은 뷰포트라도 사이드바 폭·아코디언 패딩에 따라 이 카드의 실제 폭이 달라지므로
            md/lg 뷰포트 브레이크포인트로는 줄바꿈 시점을 맞출 수 없다(오너 해상도 변경 시
            배송완료 한 칸만 다음 줄로 밀린 실사고).
            문턱 860px = 카드 내부 폭 기준. 실측 최소 필요폭은 814px(매출 칸의 라벨-값 여백이
            0이 되는 지점)이고, 그 아래에서는 고정폭 + 줄바꿈이라는 기존 동작으로 되돌린다.
            ⚠️ 카드 자신에는 `@[...]` 유틸을 붙이지 말 것 — 컨테이너 쿼리는 조상 컨테이너만 찾아서
            자기가 선언한 컨테이너를 자기가 읽을 수 없다. 클래스는 붙는데 스타일만 조용히 죽는다
            (실사고: 묶음 사이 간격 `@[860px]:gap-5` 가 렌더에 도달하지 못하고 16px 로 남았다).
            그래서 좌/우 묶음 경계는 간격이 아니라 자식으로 넣은 구분선이 맡는다.
            ⚠️ `@container` 선언을 `lg:` 로 가둔 것은 의도다 — 컨테이너 선언은 카드 폭을 내용이
            아니라 부모에 고정시켜서, 좁은 화면에서 기존에 카드가 늘어나 담던 내용이 카드 밖으로
            넘친다(실측: 뷰포트 820에서 91px 넘침). lg 미만은 컨테이너를 켜지 않아 기존 동작 그대로다. */}
        {visibleItems.map((item, idx) => {
          const s = item.stat;
          return (
            <div key={idx} className="bg-card p-4 rounded-xl border border-border shadow-soft-sm lg:@container flex flex-col md:flex-row md:items-center justify-between gap-4">
              {/* 좌측: 날짜 / 총주문 / 매출액 */}
              <div className="flex items-center gap-4 @max-[860px]:shrink-0 @[860px]:flex-1 @[860px]:gap-3">
                <span className="font-medium text-slate-700 text-sm w-24 shrink-0 text-center">{item.date}</span>
                <div className="w-px h-4 bg-border shrink-0"></div>
                
                <div className="flex items-center w-[90px] @max-[860px]:shrink-0 justify-between @[860px]:w-auto @[860px]:flex-1">
                  <span className="text-[11px] text-slate-500 font-normal">주문</span>
                  <div className="text-[13px] font-medium text-slate-700 tabular-nums text-right">
                    {(s.orders ?? 0).toLocaleString()}<span className="text-[11px] text-slate-500 ml-0.5 font-normal">건</span>
                  </div>
                </div>
                
                <div className="w-px h-4 bg-border shrink-0"></div>

                <div className="flex items-center w-[90px] @max-[860px]:shrink-0 justify-between @[860px]:w-auto @[860px]:flex-1">
                  <span className="text-[11px] text-slate-500 font-normal">수량</span>
                  <div className="text-[13px] font-medium text-slate-700 tabular-nums text-right">
                    {(s.quantity ?? 0).toLocaleString()}<span className="text-[11px] text-slate-500 ml-0.5 font-normal">개</span>
                  </div>
                </div>
                
                <div className="w-px h-4 bg-border shrink-0"></div>
                
                <div className="flex items-center w-[130px] @max-[860px]:shrink-0 justify-between @[860px]:w-auto @[860px]:flex-[1.4]">
                  <span className="text-[11px] text-slate-500 font-normal">판매금액</span>
                  <div className="text-[13px] font-medium text-slate-700 tabular-nums text-right">
                    {(s.revenue ?? 0).toLocaleString()}<span className="text-[11px] text-slate-500 ml-0.5 font-normal">원</span>
                  </div>
                </div>
              </div>

              {/* 좌/우 묶음 경계 — 한 줄로 붙을 때만 보인다(줄바꿈 상태에서는 줄이 곧 경계다) */}
              <div className="w-px h-4 bg-border shrink-0 hidden @[860px]:block"></div>

              {/* 우측: 일자별 주문 상태 건수 (주문확인, 배송대기, 배송중, 배송완료) */}
              <div className="flex-1 flex flex-wrap gap-x-4 gap-y-2 md:justify-end items-center mt-2 md:mt-0 px-2 md:px-0 @[860px]:flex-nowrap @[860px]:gap-x-3">
                <div className="flex items-center w-[130px] @max-[860px]:shrink-0 justify-between @[860px]:w-auto @[860px]:flex-[1.4]">
                  <span className="text-[11px] text-slate-500 font-normal">주문확인</span>
                  <div className="text-[13px] font-medium text-slate-700 tabular-nums text-right">
                    {(s.newOrderBefore ?? 0).toLocaleString()} / {(s.newOrderAfter ?? 0).toLocaleString()}<span className="text-[11px] text-slate-500 ml-0.5 font-normal">건</span>
                  </div>
                </div>
                <div className="w-px h-3.5 bg-border hidden md:block"></div>
                <div className="flex items-center w-[90px] @max-[860px]:shrink-0 justify-between @[860px]:w-auto @[860px]:flex-1">
                  <span className="text-[11px] text-slate-500 font-normal">배송대기</span>
                  <div className="text-[13px] font-medium text-slate-700 tabular-nums text-right">
                    {(s.pending ?? 0).toLocaleString()}<span className="text-[11px] text-slate-500 ml-0.5 font-normal">건</span>
                  </div>
                </div>
                <div className="w-px h-3.5 bg-border hidden md:block"></div>
                <div className="flex items-center w-[90px] @max-[860px]:shrink-0 justify-between @[860px]:w-auto @[860px]:flex-1">
                  <span className="text-[11px] text-slate-500 font-normal">배송중</span>
                  <div className="text-[13px] font-medium text-slate-700 tabular-nums text-right">
                    {(s.shipping ?? 0).toLocaleString()}<span className="text-[11px] text-slate-500 ml-0.5 font-normal">건</span>
                  </div>
                </div>
                <div className="w-px h-3.5 bg-border hidden md:block"></div>
                <div className="flex items-center w-[90px] @max-[860px]:shrink-0 justify-between @[860px]:w-auto @[860px]:flex-1">
                  <span className="text-[11px] text-slate-500 font-normal">배송완료</span>
                  <div className="text-[13px] font-medium text-slate-700 tabular-nums text-right">
                    {(s.completed ?? 0).toLocaleString()}<span className="text-[11px] text-slate-500 ml-0.5 font-normal">건</span>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function OrderDashboard() {
  const isOperator = useUserRole() === 'operator';
  const { campaigns: rawCampaigns, isLoading, fetchCampaigns, createCampaign, updateCampaign, deleteCampaign, toggleCampaignStatus, syncMeta, refreshNow, refreshing } = useCampaigns();
  const { naverProducts, isFetchingNaver, fetchNaverProducts } = useNaverProducts();
  // 종전 자체 토스트(3.5초·live region 없음·색으로만 종류 구분)를 앱 공용 sonner 로 흡수했다.
  // 자식 모달들의 `addToast(msg, type)` 계약은 그대로 둔다(`notify` 가 같은 모양이다).
  const addToast = notify;
  // 캠페인 카드별 배지 카운트 + 상단 요약 바 카운터에 쓰는 클레임 데이터.
  // claim-list.tsx의 ClaimList가 서브뷰로 열렸을 때 내부에서 별도로 다시 마운트하지만,
  // useClaims는 plain fetch 훅이라 두 번 마운트돼도 상태는 독립적이고 무해하다.
  const { claims: allClaims } = useClaims();
  const [claimFilter, setClaimFilter] = useState<ClaimFilter>(null);
  // 드로어(Sheet) 닫힘 애니메이션(~200ms) 동안 claimFilter는 즉시 null이 되지만, 그 사이에도
  // 제목·목록이 마지막 값으로 남아야 빈 패널이 슬라이드아웃되는 잔상이 안 생긴다. 마지막 비-null
  // 필터를 렌더 중 스냅샷으로 유지한다(React 공식 "렌더 중 파생 state 조정" 패턴 — 열릴 때 즉시 반영).
  const [displayedClaimFilter, setDisplayedClaimFilter] = useState<ClaimFilter>(null);
  if (claimFilter && claimFilter !== displayedClaimFilter) setDisplayedClaimFilter(claimFilter);

  const [isMounted, setIsMounted] = useState(false);
  
  // Create Form
  const [, setIsCreating] = useState(false);
  
  // Data Preview State
  const [previewOrders, setPreviewOrders] = useState<any[]>([]);
  const [previewTracking, setPreviewTracking] = useState<Record<string, TrackingData>>({});
  const [previewTab, setPreviewTab] = useState<'orders' | 'tracking'>('orders');
  const [previewInvoiceBuffer, setPreviewInvoiceBuffer] = useState<ArrayBuffer | null>(null);
  const [previewInvoiceFileName, setPreviewInvoiceFileName] = useState<string>('');
  // **탭마다 자기 캠페인을 따로 든다.** 두 탭은 서로 다른 캠페인 것일 수 있다 — 캠페인 A 를
  // 주문확인한 뒤 B 를 송장회신하면 발주 탭엔 A, 송장 탭엔 B 가 남는다. 종전에는 패널이 목록
  // 끝 중립 위치라 소속을 주장하지 않았지만 지금은 카드 아래에 붙어 **위치가 곧 소속 주장**
  // 이므로, 어긋난 탭을 이름으로 드러내지 않으면 다른 캠페인 데이터를 그 캠페인 것으로 읽는다.
  //
  // ⛔ **어긋났다고 다른 탭을 비우지 말 것(오너 확정 2026-09-18).** 송장 데이터는 발송처리를
  // 기다리는 **대기 작업**이다(송장회신은 자동 제출하지 않는다) — 비우면 아직 처리 안 한 일이
  // 조용히 사라지고, 되살리려면 메일을 다시 조회하거나 파일을 다시 올려야 한다. 지우는 대신
  // 이름을 붙여 어긋남을 보이게 한다.
  const [previewOrdersCampaign, setPreviewOrdersCampaign] = useState<{ id: string; name: string } | null>(null);
  // 송장 탭의 소유자 — '확정'(미리보기 탭) 재등록 경로가 campaign 식별자 없이 previewTracking
  // 만 쓰므로 **감사 로그 귀속도 이 값이 소유한다**(발주 탭 소유자로 갈아끼우면 탭이 어긋날 때
  // 로그가 엉뚱한 캠페인에 붙는다).
  const [previewTrackingCampaign, setPreviewTrackingCampaign] = useState<{ id: string; name: string } | null>(null);
  // 미리보기 표를 어느 캠페인 카드 아래에 붙일지 — 위치 전용이다. 감사 로그 귀속은
  // previewTrackingCampaign 이 따로 소유한다(탭 두 개가 서로 다른 캠페인 것일 수 있어 합치면 어긋난다).
  const [previewAnchorCampaignId, setPreviewAnchorCampaignId] = useState<string | null>(null);
  // 새 작업 로그 기록 시 증가 — 아코디언 '작업 기록' 패널이 이 값을 구독해 재조회한다.
  const [actionLogRefresh, setActionLogRefresh] = useState(0);
  
  // Progress State for SSE
  const [activeProgress, setActiveProgress] = useState<{campaignId: string, progress: number, message: string} | null>(null);

  // 액션 in-flight 가드 — 같은 캠페인에 송장회신/송장등록이 중복 실행되면 여러 런이
  // 같은 주문을 두고 경쟁해 네이버 발송처리 API에 '9999 주문상태 확인' 실패가 무더기로
  // 찍히는 실사고(2026-07-10, 244건에 실패 107건)가 있었다. 액션·캠페인 단위로 실행 중
  // 키를 잡아 버튼을 잠그고(disabled+스피너), 프로그램적 동시 호출도 조용히 무시한다.
  const [busyActions, setBusyActions] = useState<Record<string, boolean>>({});
  const isActionBusy = (key: string) => !!busyActions[key];
  const setActionBusy = (key: string, busy: boolean) =>
    setBusyActions((prev) => {
      if (busy) return { ...prev, [key]: true };
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });

  // 정산까지 끝난 캠페인은 서버가 목록에서 요약으로 접어 보낸다(초기 로딩 제외). 펼친 것만
  // 단건 조회로 받아 여기 담아 두고, 아래 병합본(campaigns)이 요약 자리에 끼워 넣는다.
  // 새로고침하면 목록이 다시 요약으로 오므로 접힌 상태로 돌아간다(의도 — 오너 확정 2026-09-16).
  const [settledDetails, setSettledDetails] = useState<Record<string, CampaignPayload>>({});
  const [expandingSettledId, setExpandingSettledId] = useState<string | null>(null);
  const [settledErrors, setSettledErrors] = useState<Record<string, string>>({});

  const expandSettledCampaign = async (id: string) => {
    if (expandingSettledId) return; // 연타로 같은 요청을 겹쳐 보내지 않는다.
    setExpandingSettledId(id);
    setSettledErrors(prev => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    try {
      const res = await fetch(`/order-converter/api/campaigns/${id}`, { cache: 'no-store' });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || '캠페인을 불러오지 못했습니다.');
      setSettledDetails(prev => ({ ...prev, [id]: body as CampaignPayload }));
    } catch (e) {
      // 실패를 삼키면 눌러도 아무 일이 없는 화면이 된다 — 줄 안에 사유를 남기고 다시 누를 수 있게 한다.
      setSettledErrors(prev => ({ ...prev, [id]: e instanceof Error ? e.message : '캠페인을 불러오지 못했습니다.' }));
    } finally {
      setExpandingSettledId(null);
    }
  };

  /**
   * 펼쳐 둔 상세 사본을 버린다 — 그 캠페인을 바꾸는 쓰기가 성공한 직후에 부른다.
   *
   * 이걸 안 하면 **서버가 최신값을 보내도 낡은 사본이 이긴다**(GPT 검수 지적). 예: 정산종료
   * 캠페인을 펼친 뒤 설정을 저장하면 서버는 갱신된 요약을 주는데 화면은 저장 전 값을 계속
   * 보여주고, 그 상태에서 설정 모달을 다시 열어 저장하면 **되돌아간 값이 다시 쓰인다.**
   */
  const forgetSettledDetail = (id: string) =>
    setSettledDetails(prev => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });

  // 요약으로 온 캠페인 중 이미 펼친 것은 받아 온 전체 데이터로 바꿔 끼운다(순서 보존).
  //
  // ⚠️ **이 병합본이 `campaigns` 라는 이름을 갖는 것이 요점이다.** 원본(rawCampaigns)을 따로
  // 쓸 수 있게 두면 렌더는 펼친 데이터를, 모달·조회는 접힌 요약을 보게 된다 — 카드는 멀쩡한데
  // 매출리포트가 빈 그래프로 뜨고 발송 모달의 수신자가 비는 식으로 **조용히** 어긋난다(리뷰에서
  // 실제로 잡힌 결함). 이름을 덮어써서 이 파일의 모든 조회(`campaigns.find` 6곳 포함)가 자동으로
  // 병합본을 보게 한다 — 규약으로 지키는 대신 실수를 불가능하게 만든다.
  //
  // ⚠️ **서버가 접어 보낸 자리에만 끼운다.** 무조건 사본을 우선하면 서버가 최신 전체 응답을
  // 줘도(마감 취소로 다시 활성이 된 경우 등) 낡은 사본이 이겨 화면이 마감 상태에 머문다.
  const campaigns = mergeExpandedCampaignDetails(rawCampaigns, settledDetails) as CampaignPayload[];

  // 보기 전환 — 목록은 같은 캠페인을 묶음 순서로 세우고, 펼친 줄 아래에 기존 카드를 그대로 그린다.
  const [viewMode, setViewMode] = useOrderViewMode();
  const isListView = viewMode === 'list';
  // 카드 보기는 진행 중인 캠페인을 먼저 두고 끝난 것은 아래에 접는다(받은 순서는 묶음 안에서 지킨다).
  const isClosedCampaign = (camp: CampaignPayload) => camp.isActive === false;
  const orderedCampaigns = isListView
    ? sortForOrderList(campaigns)
    : [...campaigns.filter(c => !isClosedCampaign(c)), ...campaigns.filter(isClosedCampaign)];
  const closedCount = campaigns.filter(isClosedCampaign).length;
  // 접힌 묶음 안에 주의 표시가 있으면 줄에서 알린다.
  const closedCautionCount = campaigns.filter(c => isClosedCampaign(c) && !isCollapsedCampaign(c) && rankCampaignCardCautions(c).length > 0).length;
  // 진행 중인 캠페인이 하나도 없으면 접을 이유가 없다 — 빈 화면으로 보이지 않게 펼쳐 둔다.
  const canFoldClosed = !isListView && closedCount > 0 && closedCount < campaigns.length;
  const [openListCampaignId, setOpenListCampaignId] = useState<string | null>(null);
  const [isClosedOpen, setIsClosedOpen] = useState(false);

  // Accordion State
  const [expandedCampaignId, setExpandedCampaignId] = useState<string | null>(null);
  // 배송대기·배송중 목록 팝오버가 열린 카드 id(각 버킷당 하나만, 서로 배타).
  const [pendingListCampaignId, setPendingListCampaignId] = useState<string | null>(null);
  const [shippingListCampaignId, setShippingListCampaignId] = useState<string | null>(null);
  const [confirmListCampaignId, setConfirmListCampaignId] = useState<string | null>(null);
  const [postPeriodListCampaignId, setPostPeriodListCampaignId] = useState<string | null>(null);
  // 스토어 판매기간 차이 팝오버가 열린 카드 id + 맞추는 중인 카드 id(중복 클릭 차단).
  const [storePeriodDriftCampaignId, setStorePeriodDriftCampaignId] = useState<string | null>(null);
  // 주의 배지 「+N」 칩을 펼친 카드(T-175). 한 번에 한 카드만 — 다른 목록 팝오버 상태와 같은 관례.
  const [expandedCautionCampaignId, setExpandedCautionCampaignId] = useState<string | null>(null);
  const [syncingStorePeriodCampaignId, setSyncingStorePeriodCampaignId] = useState<string | null>(null);

  /**
   * 스토어 기간을 판매관리 일정에 반영한다 — 연결된 회차마다 **기존 캠페인 PATCH** 를 부른다.
   * 그 라우트가 그룹 일정 팬아웃·롤업·단축링크 만료·구글 캘린더(after 훅)를 전부 소유하므로
   * 전용 경로를 새로 만들면 그 훅들이 통째로 빠진다(2026-07-30 실사고와 같은 부류).
   * 부분 실패는 삼키지 않고 몇 건이 실패했는지 그대로 알린다(P0 No Silent Failure).
   */
  const syncStorePeriodToSalesCampaigns = async (campaignId: string, drift: StorePeriodDriftInfo) => {
    const patchBody = buildStorePeriodPatchBody(drift);
    if (patchBody === null) return; // 스토어 종료일이 '계속' — 맞출 근거가 없다
    setSyncingStorePeriodCampaignId(campaignId);
    // 무엇을 맞췄는지 문구가 실제 전송 내용과 어긋나면 오너가 시작일도 바뀐 줄로 읽는다.
    const syncedNoun = drift.scope === 'end-only' ? '판매관리 종료일' : '판매관리 일정';
    try {
      // ⛔ Promise.all 로 동시에 보내지 말 것 — 이 라우트는 그룹 공유 일정 팬아웃과 멤버십
      // 낙관 검사를 한 트랜잭션에서 하므로, 같은 그룹의 형제 회차를 나란히 보내면 서로의
      // 팬아웃 때문에 409(그룹 구성이 바뀜)가 나거나 뒤덮인다. 한 건씩 보내면 앞 건의 팬아웃이
      // 이미 반영돼 뒤 건은 무변경으로 통과한다(한 캠페인의 회차는 소수라 순차 비용이 미미하다).
      const results: CampaignPatchResult<{ groupScheduleSyncedCount?: number }>[] = [];
      for (const salesCampaignId of drift.salesCampaignIds) {
        results.push(
          // 본문 조립은 sale-window SSOT 에 있다 — end-only 에서 시작일 키가 빠지는 것이
          // 이 사고의 방어선이라, 호출부에서 손으로 다시 만들면 그 계약이 표면마다 갈린다.
          await patchCampaign(salesCampaignId, patchBody, {
            fallbackError: '판매관리 일정을 맞추지 못했습니다.',
          }),
        );
      }
      // 조합 캠페인 일정 팬아웃으로 **함께 바뀐 형제 회차 수**. 되돌릴 수 없는 변경이고 그 회차가
      // 다른 주문캠페인 카드에 속할 수 있어 반드시 고지한다(응답의 일회성 신호 —
      // `campaign-side-panel` 이 같은 필드를 같은 문구로 쓴다. 문구를 새로 만들지 말 것).
      const groupSyncedCount = results.reduce(
        (sum, r) => sum + (r.ok ? r.data?.groupScheduleSyncedCount ?? 0 : 0),
        0,
      );
      // 판별 유니온이라 평범한 술어로도 좁혀진다(TS 추론 서술어) — 손으로 쓴 `r is …` 불요.
      const failures = results.filter((r) => !r.ok);
      if (failures.length > 0) {
        // 409(그룹 구성이 방금 바뀜)는 "다시 누르면 되는 상태"라 문구가 다르다 — 헬퍼가 주는
        // 문구를 그대로 쓴다(호출처에서 재시도 안내를 다시 적으면 또 갈린다).
        addToast(`판매관리 일정 ${results.length}건 중 ${failures.length}건 실패: ${failures[0].error}`, 'error');
      } else {
        addToast(
          groupSyncedCount > 0
            ? `${syncedNoun} ${results.length}건을 ${drift.storeLabel}로 맞췄습니다 · 같은 그룹 ${groupSyncedCount}건도 함께 반영`
            : `${syncedNoun} ${results.length}건을 ${drift.storeLabel}로 맞췄습니다.`,
          'success',
        );
        setStorePeriodDriftCampaignId(null);
      }
      await fetchCampaigns(true);
    } finally {
      setSyncingStorePeriodCampaignId(null);
    }
  };

  
  // Naver API Form
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<any>(null);

  // Edit Form (Modal)
  const [editingCampaign, setEditingCampaign] = useState<Campaign | null>(null);

  // Email Modal State
  const [emailModalCampaignId, setEmailModalCampaignId] = useState<string | null>(null);
  const [emailDefaultTo, setEmailDefaultTo] = useState('');
  const [emailDefaultCc, setEmailDefaultCc] = useState('');
  const [emailDefaultSubject, setEmailDefaultSubject] = useState('');
  const [emailDefaultMessage, setEmailDefaultMessage] = useState('');

  // 주문확인으로 받은 발주서에 이미 발주한 주문이 다시 들어 있을 때의 안내 창.
  // 여러 캠페인을 동시에 돌릴 수 있어 줄을 세우고 하나씩 보여 준다.
  const [repeatedOrderQueue, setRepeatedOrderQueue] = useState<{ campaignName: string; orders: RepeatedOrder[] }[]>([]);

  // Sales Report Modal State
  const [salesReportCampaignId, setSalesReportCampaignId] = useState<string | null>(null);
  const [insightsCampaignId, setInsightsCampaignId] = useState<string | null>(null);

  // 발송지연 안내 모달 — 드롭다운(⋮) '발송지연 안내' 진입. 실행 가드는 busyActions(delayDispatch:*).
  const [delayDispatchCampaignId, setDelayDispatchCampaignId] = useState<string | null>(null);

  // 택배사 선택 창 — 송장 등록 중 택배사를 못 읽은 송장이 있으면 여기서 멈춰 운영자에게 묻는다.
  // `resolve` 는 멈춰 있는 submitTrackingData 를 깨운다(선택 = 이어서 등록 / null = 아무것도 안 보냄).
  // 대기 중인 resolve 는 ref 에 둔다 — 창이 떠 있는 동안 다른 캠페인의 송장 등록이 또 물으면, 먼저
  // 묻던 쪽을 「취소」로 끝내야 그 흐름의 잠금(submitTracking:*·uploadInvoice:*)이 풀린다. 덮어쓰기만
  // 하면 앞선 약속이 영영 안 끝나 그 캠페인의 등록 버튼이 잠긴 채 남는다. 화면이 사라질 때도 같다.
  const [courierPrompt, setCourierPrompt] = useState<{ id: number; groups: UnresolvedCourierGroup[] } | null>(null);
  const courierResolveRef = useRef<((choices: CourierChoices | null) => void) | null>(null);
  const courierPromptSeqRef = useRef(0);
  const askCourierChoices = (groups: UnresolvedCourierGroup[]) =>
    new Promise<CourierChoices | null>((resolve) => {
      courierResolveRef.current?.(null);
      courierResolveRef.current = resolve;
      courierPromptSeqRef.current += 1;
      setCourierPrompt({ id: courierPromptSeqRef.current, groups });
    });
  const settleCourierPrompt = (choices: CourierChoices | null) => {
    const resolve = courierResolveRef.current;
    courierResolveRef.current = null;
    resolve?.(choices);
    setCourierPrompt(null);
  };
  useEffect(
    () => () => {
      courierResolveRef.current?.(null);
      courierResolveRef.current = null;
    },
    [],
  );

  useEffect(() => {
    setIsMounted(true);
  }, []);


  const openEditModal = (camp: Campaign) => {
    setEditingCampaign(camp);
  };

  // 주문관리 액션 감사 로그 기록(fire-and-forget). 기록 실패가 원 액션(발송처리 등)을
  // 되돌리지 않도록 절대 throw하지 않는다. actor는 서버가 requireAuth로 도출한다.
  const logOrderAction = (input: OrderActionLogInput) => {
    void fetch('/order-converter/api/action-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
      .then(() => setActionLogRefresh((n) => n + 1))
      .catch((e) => console.warn('작업 로그 기록 실패:', e));
  };



  const openEmailModal = (campaignId: string) => {
    const camp = campaigns.find(c => c.id === campaignId);
    setEmailModalCampaignId(campaignId);
    setEmailDefaultTo(camp?.toEmail || '');
    setEmailDefaultCc(camp?.ccEmail || '');
    // 제목·본문 SSOT — 모바일 간편 전송과 같은 문구를 쓴다(purchase-order-mail-defaults.ts).
    const defaults = buildPurchaseOrderMailDefaults(camp?.sellerName || '');
    setEmailDefaultSubject(defaults.subject);
    setEmailDefaultMessage(defaults.message);
  };

  const handleFetchInvoice = async (campaign: Campaign) => {
    const busyKey = `fetchInvoice:${campaign.id}`;
    if (isActionBusy(busyKey)) return; // 이미 이 캠페인 송장회신 진행 중 — 중복 조회 무시(무음)
    // 거래처 양식이 없는 캠페인은 서버(fetch-emails)가 400 으로 거절한다 — 네트워크를 타기 전에
    // 이유와 다음 행동을 알린다(T-235). 버튼을 비활성하지 않는 이유: 비활성은 이유를 숨기고
    // 터치·키보드에서 설명이 열리지 않는다. 낱말은 실제 표기를 따른다 — 필드 라벨 「거래처 양식」(설정 모달), 진입점은 카드 ⋮ 메뉴 「설정」→ 모달 제목 「캠페인 설정」(ss-ux 검토 2026-10-06).
    if (!campaign.template) {
      addToast(
        '거래처 양식이 지정되지 않아 회신 메일을 확인할 수 없습니다. 캠페인 설정에서 거래처 양식을 지정한 뒤 다시 시도하세요.',
        'error',
      );
      logOrderAction(buildFetchInvoiceLog({
        campaign, trackingCount: 0, hadAttachment: false, error: '거래처 양식 없음',
      }));
      return;
    }
    setActionBusy(busyKey, true);
    try {
      addToast('송장 회신 메일을 확인 중입니다...', 'info');
      
      // 발주를 요청한 날짜(EMAILED 상태 등)를 추적하여 해당 날짜의 회신만 가져오도록 처리.
      // 규칙은 크론 `scan-invoice-replies` 와 공유한다(invoice-reply-status.ts) — 여기서 다시 쓰지 말 것.
      const sentDates = deriveReplySentDates(campaign.tasks);

      const res = await fetch('/order-converter/api/fetch-emails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          template: campaign.template, 
          sellerName: campaign.sellerName, 
          campaignName: campaign.name, 
          toEmail: campaign.toEmail, 
          campaignId: campaign.id,
          sentDates 
        })
      });
      if (!res.ok) {
        const errorData = await res.json();
        addToast(errorData.error || '회신 메일 확인 실패', 'error');
        logOrderAction(buildFetchInvoiceLog({
          campaign, trackingCount: 0, hadAttachment: false,
          error: errorData.error || '회신 메일 확인 실패',
        }));
        return;
      }
      const data = await res.json();

      if (data.fileData) {
        // Base64 디코딩 (원본 저장/미리보기용 버퍼)
        const binaryString = window.atob(data.fileData);
        const len = binaryString.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
          bytes[i] = binaryString.charCodeAt(i);
        }

        // F4 Phase 2 §5단계: 송장 파싱은 서버(fetch-emails)가 브랜드 reply 규칙으로 수행.
        const trackingMap: Record<string, TrackingData> = data.trackingMap ?? {};
        setPreviewTracking(trackingMap);
        setPreviewTab('tracking');
        setPreviewTrackingCampaign({ id: campaign.id, name: campaign.name });
        setPreviewAnchorCampaignId(campaign.id);

        // 다운로드를 위해 버퍼 상태에 저장 (0건이어도 원본 확인용으로 보관)
        setPreviewInvoiceBuffer(bytes.buffer);
        setPreviewInvoiceFileName(data.fileName || '송장회신.xlsx');

        // 파일은 받았어도 송장번호를 못 뽑으면 성공으로 위장하지 말고 이유를 알려준다
        const trackingCount = Object.keys(trackingMap).length;
        if (trackingCount > 0) {
          addToast(`송장 ${trackingCount}건 확보 완료! (${data.fileName || '성공'})`, 'success');
        } else {
          addToast(`메일(${data.fileName || '첨부'})은 받았지만 송장번호를 찾지 못했습니다. 회신 파일에 '송장번호/운송장번호' 컬럼이 없거나 값이 비어 있을 수 있어요. 아래 '저장'으로 원본을 열어 확인하세요.`, 'error');
        }
        logOrderAction(buildFetchInvoiceLog({
          campaign, trackingCount, hadAttachment: true, fileName: data.fileName || '송장회신.xlsx',
        }));
      } else {
        addToast('회신 메일은 찾았지만 첨부 파일이 없습니다.', 'error');
        logOrderAction(buildFetchInvoiceLog({
          campaign, trackingCount: 0, hadAttachment: false,
          error: '회신 메일은 찾았지만 첨부 파일이 없습니다.',
        }));
      }

      fetchCampaigns(true);
    } catch {
      addToast('요청 중 오류가 발생했습니다.', 'error');
      logOrderAction(buildFetchInvoiceLog({
        campaign, trackingCount: 0, hadAttachment: false, error: '요청 중 오류가 발생했습니다.',
      }));
    } finally {
      setActionBusy(busyKey, false);
    }
  };

  const submitTrackingData = async (trackingMap: Record<string, TrackingData>, options: { skipDownload?: boolean, sellerName?: string, campaign?: { id?: string; name: string } } = {}) => {
    // 같은 캠페인 송장등록(발송처리)이 진행 중이면 중복 제출을 무시한다. 카드 업로드
    // 버튼과 미리보기 '발송처리' 버튼이 같은 캠페인을 가리키므로 동일 키로 상호 잠긴다.
    const busyKey = `submitTracking:${options.campaign?.id ?? '__nocampaign__'}`;
    if (isActionBusy(busyKey)) return; // 중복 발송처리 방지(무음) — 버튼도 disabled 처리됨

    const records = Object.keys(trackingMap).map(id => ({
      id,
      courier: trackingMap[id].택배사,
      tracking: trackingMap[id].송장번호
    }));

    if (records.length === 0) {
      addToast('송장번호 데이터가 없습니다.', 'error');
      return;
    }

    // 네이버 제출 대상은 진짜 상품주문번호뿐이다. 발주서 '사은품' 시트는 부모 주문번호에
    // `_02G`를 붙인 가상 번호를 쓰는데(3PL에 사은품 줄을 분리 출고하려는 자체 규약) 네이버엔
    // 없는 번호라, 제출하면 400 '처리 권한이 없는 상품 주문 번호'로 반려된다(2026-07-14·15
    // 실사고: 매 송장등록마다 부분실패 오탐). 사은품은 부모 주문과 송장번호가 같아 동봉
    // 출고되므로 제외해도 실배송에 영향이 없다. 화면·미리보기는 사은품 줄을 그대로 보여주고
    // (오너 확정 2026-07-15), 네이버로 나가는 두 경로 — 일괄등록 엑셀·발송처리 API — 에서만 뺀다.
    const naverRecords = records.filter(r => isNaverProductOrderId(r.id));
    const giftRecords = records.filter(r => !isNaverProductOrderId(r.id));

    if (naverRecords.length === 0) {
      addToast(`송장 ${records.length}건이 모두 네이버 상품주문번호 형식이 아닙니다(사은품 등). 발송처리할 대상이 없습니다.`, 'error');
      return;
    }

    setActionBusy(busyKey, true);
    try {
    // 택배사 이름 → 네이버 코드는 `courier-code.ts` 가 정본이다. 못 읽은 택배사(빈 칸 포함)가
    // 한 건이라도 있으면 **운영자가 택배사를 고를 때까지 아무것도 네이버로 보내지 않는다**(오너 확정
    // 2026-10-05) — 종전의 기본값(CJ대한통운)은 실제 고객 주문에 틀린 택배사를 조용히 등록했다.
    // 엑셀 내려받기·발송처리 API·작업 기록 전부 이 뒤에 있다. 취소하면 무음으로 끝난다(기록도 없음).
    const courierConfirmed = await confirmCourierChoices(naverRecords, askCourierChoices);
    if (!courierConfirmed) return;
    // 고른 택배사는 못 읽은 송장에만 입혀져 있다 — 인식된 송장은 파일 값 그대로다.
    const sendRecords = courierConfirmed.records;
    const built = buildNaverDispatchRequests(sendRecords, new Date().toISOString());
    if (!built.ok) {
      addToast(built.message, 'error');
      return;
    }
    const dispatchRequests = built.requests;

    addToast(`네이버 스토어에 발송 처리를 요청합니다. (${dispatchRequests.length}건)`, 'info');

    // 1. 배송등록용 엑셀 파일 생성 및 다운로드
    if (!options.skipDownload) {
      try {
        const XLSX = await import('xlsx');
        // 네이버 발송처리 일괄등록 양식이므로 사은품 가상 번호를 넣으면 업로드가 반려된다 —
        // API 제출과 동일하게 naverRecords(택배사 선택 반영본 = sendRecords)만 싣는다.
        const excelData = sendRecords.map(r => ({
          '상품주문번호': r.id,
          '배송방법': '택배,등기,소포',
          '택배사': r.courier,
          '송장번호': r.tracking
        }));
        const worksheet = XLSX.utils.json_to_sheet(excelData);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, '발송처리');
        
        const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const sellerStr = options.sellerName ? `_${options.sellerName}` : '';
        XLSX.writeFile(workbook, `네이버_송장등록${sellerStr}_${dateStr}.xls`, { bookType: 'biff8' });
        
        addToast('배송등록용 엑셀 파일 다운로드가 시작되었습니다.', 'success');
      } catch (e) {
        console.error('Excel generation failed:', e);
        addToast('엑셀 파일 생성 중 오류가 발생했습니다.', 'error');
      }
    }

    // 2. 네이버 API 청크 전송 (최대 건수 제한 우회)
    const CHUNK_SIZE = 20;
    let totalSuccess = 0;
    let totalFail = 0;
    let totalSkip = 0;
    let firstFailReason = '';
    let firstSkipReason = '';
    let hadNetworkError = false;
    // 감사 로그 details 용 — 어느 주문이 왜 실패/스킵됐는지 건별로 보존한다(중복 송장 등).
    const allFailed: Array<{ productOrderId?: string; reason?: string }> = [];
    const allSkipped: Array<{ productOrderId?: string; reason?: string }> = [];

    for (let i = 0; i < dispatchRequests.length; i += CHUNK_SIZE) {
      const chunk = dispatchRequests.slice(i, i + CHUNK_SIZE);
      try {
        const res = await fetch('/order-converter/api/naver/dispatch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dispatchRequests: chunk })
        });

        if (!res.ok) {
          const errorData = await res.json();
          console.error('Chunk dispatch error:', errorData);
          totalFail += chunk.length; // API 자체 실패도 실패 건수에 반영
          if (!firstFailReason) firstFailReason = errorData.error || '서버 오류';
          // 청크 전체 실패 — 개별 주문 귀속 없이 사유만 있으므로 주문별로 사유를 붙여 보존.
          for (const c of chunk) allFailed.push({ productOrderId: c.productOrderId, reason: errorData.error || '서버 오류' });
          continue;
        }

        const result = await res.json();
        totalSuccess += result.successCount || 0;
        totalFail += result.failCount || 0;
        if (Array.isArray(result.failed)) allFailed.push(...result.failed);
        if (result.failCount && !firstFailReason) {
          firstFailReason = result.firstFailReason || (result.failed?.[0]?.reason ?? '');
          console.warn(`[Chunk ${i}] 발송 실패 내역:`, result.failed);
        }
        if (result.skipCount) {
          totalSkip += result.skipCount;
          if (Array.isArray(result.skipped)) allSkipped.push(...result.skipped);
          if (!firstSkipReason) firstSkipReason = result.skipped?.[0]?.reason || '';
          console.log(`[Chunk ${i}] 스킵된 주문 내역:`, result.skipped);
        }
      } catch (e: any) {
        console.error('Network error during dispatch chunk:', e);
        hadNetworkError = true;
        totalFail += chunk.length; // 네트워크 실패분도 실패로 집계
        if (!firstFailReason) firstFailReason = '네트워크 오류';
        for (const c of chunk) allFailed.push({ productOrderId: c.productOrderId, reason: '네트워크 오류' });
      }
    }

    // 네이버에 제출하지 않은 사은품 줄 — 작업기록(감사 로그)에만 남기고 토스트에는 싣지
    // 않는다(오너 확정 2026-07-15). 매 송장등록마다 반복되는 정상 동작이라 토스트로 알리면
    // 이 수정이 없애려는 '배지 무감각'을 그대로 되풀이하게 되고, 액션당 토스트 1곳 소유·
    // 콜백 무음화 규약과도 어긋난다. 사후 추적은 작업기록 details.skipped가 담당한다.
    const giftSkips = giftRecords.map(g => ({
      productOrderId: g.id,
      reason: '사은품(네이버 미제출)',
    }));

    // 결과를 성공/실패/스킵으로 명확히 구분해 안내한다 — 토스트는 네이버 응답분만 집계한다
    // (사은품 제외분은 위 정책에 따라 의도적으로 빠져 있다).
    let resultMsg = `발송처리 결과: 성공 ${totalSuccess}건`;
    if (totalFail > 0) resultMsg += ` · 실패 ${totalFail}건${firstFailReason ? ` (${firstFailReason})` : ''}`;
    if (totalSkip > 0) resultMsg += ` · 스킵 ${totalSkip}건${firstSkipReason ? ` (${firstSkipReason} 등)` : '(이미 배송중 등)'}`;

    const toastType = (totalFail > 0 || hadNetworkError) ? 'error' : (totalSkip > 0 ? 'info' : 'success');
    addToast(resultMsg, toastType);

    // 송장등록 감사 로그 — 이 실사고(중복 송장 실패 미인지)의 핵심 기록. 부분 실패가
    // failed[]로 여기 보존되어 소유자가 사후 조회할 수 있다. campaign은 호출부가 제공하며
    // (업로드=현재 캠페인 / 미리보기 확정=previewTrackingCampaign), 없으면 미상 캠페인으로 남긴다.
    const logCampaign = options.campaign ?? previewTrackingCampaign ?? { name: options.sellerName ? `${options.sellerName}` : '(미상 캠페인)' };
    logOrderAction(buildRegisterInvoiceLog({
      campaign: logCampaign,
      successCount: totalSuccess,
      failCount: totalFail,
      // 토스트와 달리 감사 로그에는 사은품 제외분까지 싣는다 — 회신 송장 N건이 어디로
      // 갔는지(제출 vs 사은품 제외) 사후에 전량 대사할 수 있어야 한다. failCount에는
      // 넣지 않으므로 작업기록 배지는 '정상'을 유지한다(deriveCountStatus는 fail만 본다).
      skipCount: totalSkip + giftSkips.length,
      failed: allFailed,
      skipped: [...allSkipped, ...giftSkips],
      firstFailReason: firstFailReason || (hadNetworkError ? '네트워크 오류' : undefined),
      fileName: previewInvoiceFileName || undefined,
      // 운영자가 택배사 선택 창에서 직접 고른 내역(파일 글자 → 코드 · 건수). 고르지 않았으면 빈 배열.
      courierOverrides: courierConfirmed.overrides,
    }));

    // 송장등록은 네이버 발송처리(→배송중)로 주문상태를 바꾸므로, stale 스냅샷 캐시를
    // 그대로 반환하는 fetchCampaigns() 대신 refreshNow()로 CHANGED 동기화를 await한 뒤
    // 재조회한다. 그래야 배송대기→배송중 카운트가 즉시 갱신됨.
    refreshNow();
    } finally {
      setActionBusy(busyKey, false);
    }
  };

  const handleInvoiceUpload = async (e: React.ChangeEvent<HTMLInputElement>, campaign: Campaign) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    // 파일 파싱→발송처리까지 한 캠페인 단위로 잠근다. submitTrackingData는 자체 키
    // (submitTracking:*)를 별도로 잡으므로 여기선 업로드 전용 키를 쓴다(자기 자신을 막지 않도록).
    const uploadKey = `uploadInvoice:${campaign.id}`;
    if (isActionBusy(uploadKey) || isActionBusy(`submitTracking:${campaign.id}`)) return;
    setActionBusy(uploadKey, true);
    try {
      addToast('송장 파일을 분석 중입니다...', 'info');
      const buffer = await file.arrayBuffer();

      // F4 Phase 2 §5단계: 파싱을 서버 parse-reply로 이동 — 서버가 브랜드 reply 규칙을 해석한다
      // (클라이언트는 formatAdapter를 몰라 신규 브랜드 회신을 오파싱하던 문제 해소).
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(`/order-converter/api/campaigns/${campaign.id}/parse-reply`, { method: 'POST', body: fd });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        addToast(data?.error || '회신 파일 분석에 실패했습니다.', 'error');
        return;
      }
      const trackingMap: Record<string, TrackingData> = data.trackingMap ?? {};
      setPreviewTracking(trackingMap);
      setPreviewTab('tracking');
      setPreviewTrackingCampaign({ id: campaign.id, name: campaign.name });
      setPreviewAnchorCampaignId(campaign.id);

      setPreviewInvoiceBuffer(buffer);
      setPreviewInvoiceFileName(file.name);

      await submitTrackingData(trackingMap, { skipDownload: false, sellerName: campaign.sellerName, campaign: { id: campaign.id, name: campaign.name } });
    } catch (error: any) {
      addToast(error.message, 'error');
    } finally {
      setActionBusy(uploadKey, false);
    }
  };



  // 주문확인 in-flight 가드 — 이 스트림 라우트가 네이버 발주확인을 실행하므로 연타하면 발주확인이
  // 두 번 돈다. 버튼 잠금은 busyActions(confirmOrder:*)가 맡고, 판정은 이 ref 로 한다: busyActions 는
  // state 라 리렌더 전 같은 틱의 두 번째 호출이 아직 옛 값을 보고 통과한다(settlement-section 의 ref 가드와 같은 이유).
  const confirmOrderInFlightRef = useRef<Set<string>>(new Set());

  const handleDownloadExcel = async (campaignId: string) => {
    const busyKey = `confirmOrder:${campaignId}`;
    if (confirmOrderInFlightRef.current.has(campaignId)) return; // 이미 이 캠페인 주문확인 진행 중 — 무음 무시
    confirmOrderInFlightRef.current.add(campaignId);
    setActionBusy(busyKey, true);
    const campRef = { id: campaignId, name: campaigns.find(c => c.id === campaignId)?.name ?? campaignId };
    // 100% 도달 시 1초 뒤 지우는 타이머가 진행률을 소유한다 — 그 외 종료 경로(본문 없음·100% 없이 끝난
    // 스트림)는 finally 에서 지워 진행률 표시가 화면에 남지 않게 한다.
    let completed = false;
    try {
      setActiveProgress({ campaignId, progress: 0, message: '스트림 연결 중...' });
      const res = await fetch(`/order-converter/api/campaigns/${campaignId}/execute/stream?action=download`);

      if (!res.ok) {
        throw new Error('서버 통신 오류');
      }

      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      if (!reader) return;

      let done = false;
      let partialLine = '';

      while (!done) {
        const { value, done: doneReading } = await reader.read();
        done = doneReading;
        if (value) {
          const chunk = decoder.decode(value, { stream: true });
          const lines = (partialLine + chunk).split('\n');
          partialLine = lines.pop() || ''; // 마지막 불완전한 라인 보관
          
          for (const line of lines) {
            if (line.trim() === '') continue;
            if (line.startsWith('data: ')) {
              try {
                const data = JSON.parse(line.slice(6));
                if (data.error) {
                  addToast(`에러: ${data.error}`, 'error');
                  logOrderAction(buildConfirmOrderLog({ campaign: campRef, fatalError: data.error }));
                  setActiveProgress(null);
                  return;
                }
                if (data.progress !== undefined) {
                  setActiveProgress({ campaignId, progress: data.progress, message: data.message || '' });
                }
                if (data.progress === 100 && data.fileData) {
                  // base64 decode and download
                  const binaryString = window.atob(data.fileData);
                  const len = binaryString.length;
                  const bytes = new Uint8Array(len);
                  for (let i = 0; i < len; i++) {
                    bytes[i] = binaryString.charCodeAt(i);
                  }
                  downloadExcelBlob(bytes.buffer, data.fileName);
                  const deferred = data.confirmDeferredCount ?? 0;
                  if (data.confirmFailCount > 0) {
                    // 발주확인이 일부/전체 실패해도 파일은 내려주되, 실패 사실을 명확히 알린다
                    // (과거: 실패가 서버 로그로만 삼켜져 스토어는 발주전인데 파일만 받는 사고)
                    addToast(`⚠️ 발주서 다운로드됨. 스토어 ${PURCHASE_ORDER_COPY.needsConfirm} 실패 ${data.confirmFailCount}건 (성공 ${data.confirmSuccessCount ?? 0}건)${deferred > 0 ? ` · 확인 대기 ${deferred}건` : ''}${data.confirmFirstError ? `: ${data.confirmFirstError}` : ''}`, 'error');
                  } else if (deferred > 0) {
                    // 서버가 잔여분을 자동 재시도(최대 3회)했는데도 네이버가 끝내 확인 못한 잔여 —
                    // 실패는 아니고 네이버 처리 지연이므로 info 톤. 다음 주문확인 때 자연 반영된다.
                    addToast(`${PURCHASE_ORDER_COPY.needsConfirm} ${data.confirmSuccessCount ?? 0}건 완료 · ${deferred}건은 네이버 처리 지연으로 대기 중입니다(자동 재시도했으나 미확정). 잠시 후 다시 시도하면 반영됩니다.`, 'info');
                  } else {
                    addToast('발주서가 성공적으로 다운로드 되었습니다.', 'success');
                  }
                  if (data.repeatedOrders?.length > 0) {
                    setRepeatedOrderQueue((prev) => [...prev, { campaignName: campRef.name, orders: data.repeatedOrders }]);
                  }
                  if (data.repeatCheckFailed) {
                    addToast('이미 발주한 주문이 또 들어 있는지 확인하지 못했습니다. 보내기 전에 전 발주서와 비교하세요.', 'error');
                  }
                  if (data.repeatRecordFailed) {
                    addToast('이번 발주서의 주문 목록을 저장하지 못했습니다. 다음 발주서에서는 중복 알림이 빠질 수 있습니다.', 'error');
                  }
                  logOrderAction(buildConfirmOrderLog({
                    campaign: campRef,
                    confirmSuccessCount: data.confirmSuccessCount,
                    confirmFailCount: data.confirmFailCount,
                    confirmDeferredCount: deferred,
                    confirmFirstError: data.confirmFirstError,
                  }));
                  // 방금 네이버 발주확인 API를 호출했으므로, stale 캐시를 그대로 반환하는
                  // fetchCampaigns()(서버 SWR: 백그라운드 sync만 트리거) 대신 refreshNow()로
                  // CHANGED 동기화를 await한 뒤 재조회한다. 그래야 발주확인전→후 카운트가 즉시 갱신됨.
                  refreshNow();
                  
                  import('xlsx').then(XLSX => {
                    const workbook = XLSX.read(bytes.buffer, { type: 'array' });
                    if (workbook.SheetNames.length > 0) {
                      const sheetName = workbook.SheetNames[0];
                      const worksheet = workbook.Sheets[sheetName];
                      const jsonData = XLSX.utils.sheet_to_json(worksheet, { defval: "" });
                      setPreviewOrders(jsonData as any[]);
                      setPreviewOrdersCampaign(campRef);
                      setPreviewAnchorCampaignId(campRef.id);
                      setPreviewTab('orders');
                    }
                  }).catch(e => console.error("XLSX load error for preview", e));

                  completed = true;
                  setTimeout(() => setActiveProgress(null), 1000);
                }
              } catch (e) {
                console.error("SSE parse error", e, line);
              }
            }
          }
        }
      }
    } catch (e) {
      console.error(e);
      addToast('요청 중 오류가 발생했습니다.', 'error');
      logOrderAction(buildConfirmOrderLog({
        campaign: campRef,
        fatalError: e instanceof Error ? e.message : '요청 중 오류가 발생했습니다.',
      }));
      setActiveProgress(null);
    } finally {
      if (!completed) setActiveProgress(null);
      confirmOrderInFlightRef.current.delete(campaignId);
      setActionBusy(busyKey, false);
    }
  };


  // B3: 캠페인 맥락 통합 — matchedCampaignName(claim-derive.ts 경량 매칭) 기준으로
  // 매칭되지 않은 진행중 클레임을 별도로 센다.
  const inProgressClaims = allClaims.filter((c) => !c.isCompleted);
  const inProgressClaimCount = inProgressClaims.length;
  const unmatchedInProgressCount = inProgressClaims.filter((c) => !c.matchedCampaignName).length;

  // 상태 바 '취소/반품' 카운터용 집계. 배송완료가 "정상 종결"이라면 이 값은 "이탈 종결"
  // (취소=발송 전 철회, 반품=수령 후 반송)을 보여준다. 교환(EXCHANGE)은 판매가 유지되는
  // 성격이라 제외하고, 카드 제목 옆 '반품/교환' 진행 배지와 역할을 분리한다.
  // 배송완료처럼 진행/완료 구분 없는 누적 건수이므로 isCompleted를 따지지 않는다.
  const cancelReturnCountByCampaign = allClaims.reduce<Record<string, number>>((acc, c) => {
    if ((c.claimType === 'CANCEL' || c.claimType === 'RETURN') && c.matchedCampaignName) {
      acc[c.matchedCampaignName] = (acc[c.matchedCampaignName] ?? 0) + 1;
    }
    return acc;
  }, {});

  // 제목은 스냅샷(displayedClaimFilter) 기준 — 닫힘 애니메이션 중 제목이 기본값으로 튀지 않게 한다.
  const claimFilterTitle = displayedClaimFilter?.kind === 'campaign'
    ? `${displayedClaimFilter.campaignName}: 반품·교환`
    : displayedClaimFilter?.kind === 'unmatched'
      ? '캠페인 미매칭 반품·교환'
      : displayedClaimFilter?.kind === 'all-in-progress'
        ? '진행중인 반품·교환 전체'
        : undefined;

  // 판매상태는 배지가 아니라 평문 라벨로 표기(2026-07-08 소유자 확정 — 배지 남발 지양)
  const getProductStatusLabel = (status?: string | null) => {
    switch (status) {
      case 'SALE': return '판매중';
      case 'OUTOFSTOCK': return '품절';
      case 'SUSPENDED':
      case 'SUSPENSION': return '판매중지';
      case 'CLOSE': return '판매종료';
      case 'WAIT': return '대기';
      default: return status || '상태 미확인';
    }
  };

  // 미리보기 표(발주·송장)는 방금 조회한 **그 캠페인 카드 바로 아래**에 붙인다. 목록 끝에 두면
  // 정산이 끝난 캠페인이 한 줄로 접히면서 카드와 표 사이에 다른 캠페인들이 끼어들어, 눌러서 받은
  // 데이터가 화면 밖으로 밀려난다(마감 캠페인 접기 도입 뒤 실제로 그렇게 보였다).
  // 귀속 캠페인이 목록에 없을 때만 종전처럼 목록 끝에 둔다.
  // ⚠️ **접힌 요약 줄도 앵커 대상이다.** 접혔다는 이유로 목록 끝으로 보내면 오너가 신고한 바로
  // 그 화면(접힌 줄들 아래 페이지 끝)이 그대로 재현된다 — 폴백이 증상을 되살리면 폴백이 아니다.
  const isPreviewAnchored =
    !!previewAnchorCampaignId && campaigns.some(c => c.id === previewAnchorCampaignId);
  const dataPreviewPanel: React.ReactElement | null = (previewOrders.length > 0 || Object.keys(previewTracking).length > 0) ? (
    // ⚠️ key 는 장식이 아니다 — 이 패널은 목록 배열 안에서 **자리를 옮긴다**(앵커 카드 아래 ↔ 목록 끝).
    // 같은 부모 배열에서 같은 key 를 유지해야 React 가 언마운트·리마운트 대신 **이동**으로 처리한다.
    // 리마운트되면 패널 안(탭·저장·발송처리 버튼)에 있던 포커스가 body 로 떨어지고 표 스크롤이 튄다.
    // ℹ️ 보장 범위는 **그 배열 안**이다 — 목록이 아예 없는 상태(로딩·0건)의 자리는 부모가 다르므로
    //    그 전환에서는 리마운트가 난다. 데이터가 오기 전 구간이라 포커스가 걸릴 일이 사실상 없다.
    // 앵커됐을 때는 **위 카드에 딸린 상세**로 읽혀야 한다(오너 확정 2026-09-17). 흰 배경 + 카드와
    // 같은 그림자·간격이면 "목록의 다음 항목"으로 읽혀, 위치만 옮겨도 소속이 전달되지 않는다.
    // 그래서 아코디언 상세와 같은 무채색 틴트를 쓰고, 그림자를 빼고(떠 있으면 독립 카드다),
    // 카드와의 간격을 24 → 8px 로 좁힌다. 목록 끝으로 밀려났을 때는 붙을 카드가 없으므로
    // 종전의 독립 카드 모양(흰 배경 + sm 그림자)을 그대로 쓴다.
    <div
      key="campaign-data-preview"
      // 목록 보기는 줄들이 한 카드 안에 붙어 있어 사방 여백을 직접 준다(카드 보기의 끌어올림 여백을 대신한다).
      style={isListView ? { margin: 16 } : undefined}
      // 테두리 등급이 앵커 여부에 따라 갈린다(P8 「구분선 2단」): 붙었을 때는 **섹션 경계**
      // (`border-slate-200/60`) 라 위 카드에 딸린 영역으로 읽히고, 독립 카드로 설 때는 카드
      // 테두리(`border-border`) 를 그대로 쓴다. ⛔ 앵커 변형에 카드 테두리를 두르면 틴트로
      // 지운 "독립 박스" 인상이 테두리에서 되살아난다.
      className={`rounded-2xl border overflow-hidden ${
        isPreviewAnchored
          ? '-mt-4 bg-slate-50/50 border-slate-200/60'
          : 'bg-card shadow-soft-sm border-border'
      }`}
    >
      <div
        role="tablist"
        aria-orientation="horizontal"
        onKeyDown={(e) => {
          // tablist 는 Tab 키가 아니라 **화살표로** 탭 사이를 옮긴다(선례와 같은 규약).
          const order: Array<'orders' | 'tracking'> = ['orders', 'tracking'];
          const idx = order.indexOf(previewTab);
          let next = -1;
          if (e.key === 'ArrowRight') next = (idx + 1) % order.length;
          else if (e.key === 'ArrowLeft') next = (idx - 1 + order.length) % order.length;
          else if (e.key === 'Home') next = 0;
          else if (e.key === 'End') next = order.length - 1;
          if (next < 0) return;
          e.preventDefault();
          setPreviewTab(order[next]);
          // ⚠️ 인덱스로 DOM 을 집지 말 것 — 배열 순서와 화면 순서가 같다는 **적히지 않은
          // 전제**에 기대게 되고, 탭을 더하거나 순서를 바꾸면 조용히 어긋난다. id 로 찾는다.
          document.getElementById(previewTabId(order[next]))?.focus();
        }}
        className="flex border-b border-border bg-muted"
      >
        <PreviewTab
          id={previewTabId('orders')}
          panelId={previewPanelId('orders')}
          label={`발주 데이터 (${previewOrders.length}건)`}
          campaignName={previewOrdersCampaign?.name ?? null}
          isActive={previewTab === 'orders'}
          onSelect={() => setPreviewTab('orders')}
        />
        <PreviewTab
          id={previewTabId('tracking')}
          panelId={previewPanelId('tracking')}
          label={`송장 데이터 (${Object.keys(previewTracking).length}건)`}
          campaignName={previewTrackingCampaign?.name ?? null}
          isActive={previewTab === 'tracking'}
          onSelect={() => setPreviewTab('tracking')}
        />
      </div>

      <div className="p-0">
        {previewTab === 'orders' && (
          <div
            role="tabpanel"
            id={previewPanelId('orders')}
            aria-labelledby={previewTabId('orders')}
            className="overflow-x-auto max-h-[400px]"
          >
            {previewOrders.length > 0 ? (
              <table className="w-full text-[10px] text-left whitespace-nowrap">
                <thead className="bg-muted border-b border-border sticky top-0 shadow-soft-sm z-10">
                  <tr>
                    {Object.keys(previewOrders[0]).map(key => (
                      <th key={key} className="px-3 py-2 font-bold text-slate-500 text-[10px]">{key}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 relative z-0">
                  {previewOrders.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      {Object.values(row).map((val: any, vIdx) => (
                        <td key={vIdx} className="px-3 py-1.5 text-slate-500">{val}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="p-8 text-center text-slate-500 text-sm">확보된 발주 데이터가 없습니다. 주문확인 시 자동 등록됩니다.</div>
            )}
          </div>
        )}

        {previewTab === 'tracking' && (
          <div
            role="tabpanel"
            id={previewPanelId('tracking')}
            aria-labelledby={previewTabId('tracking')}
            className="flex flex-col h-full"
          >
            <div className="p-4 bg-card flex justify-between items-center border-b border-border">
              <p className="text-sm text-slate-600 font-medium">송장회신 메일을 통해 확보된 임시 송장 데이터입니다.</p>
              {/* 파일을 받았으면(버퍼 존재) 0건이어도 원본 확인용 '저장'은 항상 노출 */}
              {previewInvoiceBuffer && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      if (previewInvoiceBuffer) {
                        downloadExcelBlob(previewInvoiceBuffer, previewInvoiceFileName);
                      }
                    }}
                    className="flex items-center gap-1.5 hover:bg-slate-50 text-slate-700 border border-key-edge bg-card shadow-key active:shadow-key-pressed px-4 py-2 rounded-lg font-bold text-sm transition-colors"
                  >
                    <svg className="w-4 h-4 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                    저장
                  </button>
                  {Object.keys(previewTracking).length > 0 && (() => {
                    const submitBusy = isActionBusy(`submitTracking:${previewTrackingCampaign?.id ?? '__nocampaign__'}`);
                    return (
                      <button
                        onClick={() => submitTrackingData(previewTracking, { skipDownload: true, campaign: previewTrackingCampaign ?? undefined })}
                        disabled={submitBusy}
                        className="flex items-center gap-1.5 bg-primary hover:bg-primary/90 text-primary-foreground shadow-key-primary active:shadow-key-pressed px-4 py-2 rounded-lg font-bold text-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-primary"
                      >
                        {submitBusy ? (
                          <><RefreshCw className="w-4 h-4 animate-spin" />발송처리 중…</>
                        ) : (
                          <><span className="bg-card text-status-success text-[9px] px-1 rounded font-black leading-none py-0.5">N</span>발송처리</>
                        )}
                      </button>
                    );
                  })()}
                </div>
              )}
            </div>
            <div className="overflow-x-auto max-h-[400px]">
              {Object.keys(previewTracking).length > 0 ? (
                <table className="w-full text-[10px] text-left whitespace-nowrap">
                  <thead className="bg-muted border-b border-border sticky top-0 shadow-soft-sm z-10">
                    <tr>
                      <th className="px-3 py-2 font-bold text-slate-500 text-[10px] w-1/3">주문번호</th>
                      <th className="px-3 py-2 font-bold text-slate-500 text-[10px] w-1/3">택배사</th>
                      <th className="px-3 py-2 font-bold text-slate-500 text-[10px] w-1/3">송장번호</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 relative z-0">
                    {Object.keys(previewTracking).map((orderId) => {
                      const item = previewTracking[orderId];
                      return (
                        <tr key={orderId} className="hover:bg-slate-50">
                          <td className="px-3 py-1.5 text-slate-600 font-medium">{orderId}</td>
                          <td className="px-3 py-1.5 text-slate-500">{item.택배사}</td>
                          <td className="px-3 py-1.5 text-slate-500 font-mono">{item.송장번호}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <div className="p-8 text-center text-slate-500 text-sm">
                  {previewInvoiceBuffer
                    ? "회신 파일은 받았지만 송장번호를 찾지 못했습니다. 파일에 '송장번호/운송장번호' 컬럼이 없거나 값이 비어 있을 수 있어요. 위 '저장'으로 원본을 열어 확인하거나, 올바른 파일을 직접 업로드하세요."
                    : "확보된 송장 데이터가 없습니다. 송장회신 버튼으로 메일을 조회하거나 직접 파일을 업로드하세요."}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  ) : null;
  const runListAction = (camp: CampaignPayload, action: OrderListAction) => {
    if (action === 'confirm') void handleDownloadExcel(camp.id);
    else if (action === 'request-po') openEmailModal(camp.id);
    else void handleFetchInvoice(camp);
  };
  /** 목록 보기의 묶음 머리(묶음 첫 줄 앞에만)와 줄. 카드 보기에서는 빈 배열. */
  const listSlot = (camp: CampaignPayload, index: number): React.ReactElement[] => {
    if (!isListView) return [];
    const { group } = resolveOrderListStage(camp);
    const isCollapsed = isCollapsedCampaign(camp);
    const isFirst = index === 0 || resolveOrderListStage(orderedCampaigns[index - 1]).group !== group;
    return [
      ...(isFirst
        ? [<OrderListGroupHeader key={`group-${group}`} group={group} count={orderedCampaigns.filter(c => resolveOrderListStage(c).group === group).length} />]
        : []),
      <OrderListRow
        key={`row-${camp.id}`}
        camp={camp}
        isCollapsed={isCollapsed}
        isOpen={!isCollapsed && openListCampaignId === camp.id}
        isLoading={expandingSettledId === camp.id}
        isActionBusy={isActionBusy(`confirmOrder:${camp.id}`) || isActionBusy(`fetchInvoice:${camp.id}`)}
        progress={activeProgress?.campaignId === camp.id ? activeProgress : null}
        error={settledErrors[camp.id] ?? null}
        cautions={isCollapsed ? [] : rankCampaignCardCautions(camp)}
        onToggle={() => {
          setOpenListCampaignId(!isCollapsed && openListCampaignId === camp.id ? null : camp.id);
          if (isCollapsed) void expandSettledCampaign(camp.id);
        }}
        onAction={(action) => runListAction(camp, action)}
      />,
    ];
  };
  // 앵커 자리는 **한 곳이 소유한다.** 접힌 요약 줄과 펼친 카드 두 분기가 같은 조건을 각자
  // 적으면, 앵커 규칙이 바뀔 때 한쪽만 고쳐져 "접은 것만 안 따라온다"가 조용히 생긴다.
  const anchorSlot = (campaignId: string): React.ReactElement[] =>
    previewAnchorCampaignId === campaignId && dataPreviewPanel ? [dataPreviewPanel] : [];
  return (
    <CrmShell variant="focus">
      <section className="flex min-h-0 flex-1 flex-col px-5 pb-5 pt-5 md:px-8">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-panel-edge bg-card shadow-ambient">
          {/* 카드 도구줄 — 반품·교환 입구·동기화 안내·새로고침·캠페인 등록(리뉴얼 전 자리, 오른쪽 정렬).
              페이지 머리(제목·설명)는 두지 않는다(오너 방침 2026-10-21). */}
          <div className="flex flex-wrap items-center justify-end gap-2 border-b border-border px-5 py-2">
            <SegmentToggle options={ORDER_VIEW_OPTIONS} value={viewMode} onValueChange={setViewMode} ariaLabel="주문 관리 보기" className="mr-auto" slide />
            {/* 반품/교환 처리 큐 입구 — 별도 행이 아니라 툴바 동급 버튼(h-9 규약, 위험색만 유지) */}
            {inProgressClaimCount > 0 && (
              <button
                onClick={() => setClaimFilter({ kind: 'all-in-progress' })}
                className="flex h-9 items-center gap-1.5 rounded-lg border border-destructive/25 bg-card shadow-key active:shadow-key-pressed px-4 text-xs font-bold text-destructive transition-colors hover:bg-destructive/5 focus-visible:ring-2 focus-visible:ring-focus-ring focus:outline-none"
                title="진행 중인 반품·교환 전체 보기"
              >
                반품·교환 {inProgressClaimCount}
              </button>
            )}
            {/* 동기화 상태는 조작이 아니라 안내 글이다 — 테두리·바탕 없이 써서 버튼으로 보이지 않게 한다. */}
            <span className="flex h-9 items-center gap-1.5 px-1 text-[11px] font-medium text-muted-foreground">
              {syncMeta.lastSync ? (
                <>
                  마지막 동기화{' '}
                  {formatLastSyncLabel(syncMeta.lastSync)}
                </>
              ) : (
                '동기화대기'
              )}
              {syncMeta.syncing && <span className="text-primary">· 갱신 중</span>}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="rounded-lg h-9 gap-1.5 px-4 text-xs aria-disabled:opacity-60"
              // disabled 대신 aria-disabled — 포커스된 버튼이 disabled 가 되면 포커스가 body 로 튕긴다
              // (모바일 시트와 같은 처리). 진행 중 재입력은 핸들러가 막는다.
              aria-disabled={refreshing}
              aria-busy={refreshing}
              onClick={() => { if (!refreshing) void refreshNow(); }}
              title="네이버에서 바뀐 주문을 지금 가져옵니다"
            >
              {/* 아이콘만 있던 시절 오너가 버튼인 줄 몰라 휴대폰 동기화로 돌아갔다 — 글자를 붙여 둔다. */}
              <RefreshCw className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
              {refreshing ? '동기화 중' : '지금 동기화'}
            </Button>
            <Button
              variant="default"
              size="sm"
              className="rounded-lg bg-primary px-4 text-primary-foreground hover:bg-primary/95 h-9 text-xs"
              onClick={() => {
                setIsSidebarOpen(true);
                setIsCreating(false);
                if (naverProducts.length === 0) fetchNaverProducts();
              }}
            >
              <PlusIcon className="size-3.5 mr-1" />
              캠페인 등록
            </Button>
          </div>

          {/* scrollbar-gutter: 지금은 넘침을 셸 스크롤러가 받지만(실측), 내용·높이 조건이
              바뀌어 이 div 가 스크롤러가 되는 순간 스크롤바 등장으로 카드 폭이 흔들린다.
              P8 Layout Stability 관례대로 자리를 미리 예약해 그 경로를 원천 차단한다. */}
          <div className="min-h-0 flex-1 overflow-auto bg-background p-4 md:p-6 [scrollbar-gutter:stable]">
            <div className="space-y-6">

      <CampaignCreateModal
        selectedProduct={selectedProduct}
        onClose={() => {
          setIsCreating(false);
          setSelectedProduct(null);
        }}
        onReselectProduct={() => {
          setSelectedProduct(null);
          setIsCreating(false);
          setIsSidebarOpen(true);
        }}
        onSubmit={async (data) => {
          const res = await createCampaign(data);
          if (res.success) {
            setIsCreating(false);
            setSelectedProduct(null);
            addToast('캠페인이 성공적으로 등록되었습니다.', 'success');
          } else {
            addToast(res.error || '생성에 실패했습니다.', 'error');
          }
        }}
      />

      {/* Modal for Product Selection */}
      <ProductSelectModal
        isOpen={isSidebarOpen}
        naverProducts={naverProducts}
        isFetchingNaver={isFetchingNaver}
        onFetchProducts={fetchNaverProducts}
        onSelectProduct={(p) => {
          setSelectedProduct(p);
          setIsSidebarOpen(false);
          setIsCreating(true);
        }}
        onClose={() => setIsSidebarOpen(false)}
      />

      {/* B3: 반품/교환은 별도 화면이 아니라 우측 드로어(Sheet)로 그 자리에서 연다.
          요약 바 카운터·캠페인 카드 배지·하단 미매칭 세 진입점 모두 claimFilter를 세팅하며,
          페이지 상단으로 점프하는 대신 오버레이로 떠서 카드 목록 맥락(스크롤 위치)을 유지한다.
          claim-list.tsx의 ClaimList를 캠페인/미매칭/전체 필터로 좁혀 재사용한다(내부 title/onClose는
          Sheet가 헤더·닫기를 제공하므로 넘기지 않는다). */}
      <Sheet open={!!claimFilter} onOpenChange={(open) => { if (!open) setClaimFilter(null); }}>
        <SheetContent side="right" className="gap-0 p-0 sm:max-w-2xl">
          <SheetHeader className="border-b border-border">
            <SheetTitle className="text-sm font-bold text-slate-800">{claimFilterTitle ?? '반품·교환'}</SheetTitle>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto p-4 md:p-6">
            {displayedClaimFilter && (
              <ClaimList
                campaignNameFilter={displayedClaimFilter.kind === 'campaign' ? displayedClaimFilter.campaignName : undefined}
                orderIdsFilter={displayedClaimFilter.kind === 'campaign' ? displayedClaimFilter.orderIds ?? undefined : undefined}
                unmatchedOnly={displayedClaimFilter.kind === 'unmatched'}
              />
            )}
          </div>
        </SheetContent>
      </Sheet>

      {isLoading ? (
        <ListSkeleton label="캠페인 불러오는 중" rows={3} rowClassName="h-40 rounded-2xl" />
      ) : campaigns.length === 0 ? (
        <div className="bg-card p-10 text-center rounded-2xl shadow-soft-sm border border-border text-slate-500">
          등록된 캠페인이 없습니다. 우측 상단의 [캠페인 등록] 버튼을 눌러주세요.
        </div>
      ) : (
        <div className={isListView ? 'overflow-hidden rounded-2xl border border-border bg-card shadow-soft-sm' : 'grid gap-6'}>
          {isListView && <OrderListHeader />}
          {[...orderedCampaigns.flatMap((camp, index) => {
            // 정산까지 끝난 캠페인은 서버가 요약만 내려보낸다(초기 로딩에서 제외). 펼치기 전에는
            // 한 줄로 두고, 눌렀을 때 그 캠페인만 받아 아래 카드로 교체한다.
            const foldSlot = canFoldClosed && index === campaigns.length - closedCount
              ? [<ClosedCampaignsToggle key="closed-campaigns" count={closedCount} cautionCount={closedCautionCount} isOpen={isClosedOpen} onToggle={() => setIsClosedOpen(open => !open)} />]
              : [];
            // 접혀 있어도 방금 조회한 미리보기 표는 사라지지 않는다.
            if (canFoldClosed && isClosedCampaign(camp) && !isClosedOpen) return [...foldSlot, ...anchorSlot(camp.id)];
            if (isCollapsedCampaign(camp)) {
              return [
                ...foldSlot,
                ...(isListView ? listSlot(camp, index) : [<SettledCampaignRow
                  key={camp.id}
                  camp={camp}
                  isLoading={expandingSettledId === camp.id}
                  error={settledErrors[camp.id] ?? null}
                  onExpand={() => expandSettledCampaign(camp.id)}
                />,]),
                ...anchorSlot(camp.id),
              ];
            }
            // 목록 보기에서 펼치지 않은 캠페인은 줄만 그린다.
            if (isListView && openListCampaignId !== camp.id) {
              return [...listSlot(camp, index), ...anchorSlot(camp.id)];
            }
            return [
            ...foldSlot,
            ...listSlot(camp, index),
            <div key={camp.id} style={isListView ? { margin: 16 } : undefined} className={`bg-card rounded-2xl shadow-soft-sm border border-border relative transition-opacity ${camp.isActive === false ? 'opacity-60 hover:opacity-100' : ''}`}>
              {/* 카드 상단 (헤더) */}
              <div 
                className={`p-6 flex flex-col md:flex-row gap-6 items-start md:items-center cursor-pointer hover:bg-muted/60 transition-colors relative ${expandedCampaignId === camp.id ? 'rounded-t-2xl' : 'rounded-2xl'}`}
                onClick={() => setExpandedCampaignId(expandedCampaignId === camp.id ? null : camp.id)}
              >
                {/* 더보기(⋮) 메뉴 — ui/dropdown-menu(Radix). 종전 손으로 만든 div 메뉴는 키보드로 열리긴 해도
                    화살표 이동·Esc 닫기·포커스 복귀가 없었다(interfaces 점검 묶음 G1, 2026-09-24).
                    바깥 div 의 stopPropagation 은 그대로 — 메뉴(포털) 클릭이 React 트리로 올라와 카드
                    머리의 펼치기/접기를 부르지 않게 막는다. */}
                <div className="absolute top-4 right-4 z-20" onClick={(e) => e.stopPropagation()}>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="rounded-md p-1 text-slate-500 transition-colors hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <MoreVertical className="size-5" aria-hidden="true" />
                        <span className="sr-only">캠페인 메뉴</span>
                      </button>
                    </DropdownMenuTrigger>
                    {/* w-40: '발송지연 안내'(최장 라벨)가 줄바꿈 없이 들어가는 최소 폭 */}
                    <DropdownMenuContent align="end" className="w-40">
                      <DropdownMenuItem onSelect={() => setSalesReportCampaignId(camp.id)}>
                        <BarChart3 aria-hidden="true" />
                        매출보고
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setInsightsCampaignId(camp.id)}>
                        <PieChart aria-hidden="true" />
                        인사이트
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => openEditModal(camp)}>
                        <Settings aria-hidden="true" />
                        설정
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setDelayDispatchCampaignId(camp.id)}>
                        <Clock aria-hidden="true" />
                        발송지연 안내
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      {/* 판매 마감만 색(위험)을 받는다 — 마감 취소는 되돌리기라 무채색(P8 색 원칙 §1·§2). */}
                      {camp.isActive !== false ? (
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={async () => { const res = await toggleCampaignStatus(camp.id, true); if (res?.success) forgetSettledDetail(camp.id); }}
                        >
                          <Lock aria-hidden="true" />
                          판매마감
                        </DropdownMenuItem>
                      ) : (
                        <DropdownMenuItem
                          onSelect={async () => { const res = await toggleCampaignStatus(camp.id, false); if (res?.success) forgetSettledDetail(camp.id); }}
                        >
                          <LockOpen aria-hidden="true" />
                          마감 취소
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                {/* 썸네일 */}
                <div className="w-24 h-24 bg-muted rounded-xl overflow-hidden flex-shrink-0 border border-border shadow-soft-sm flex items-center justify-center">
                  {camp.thumbnailUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={camp.thumbnailUrl} alt={camp.name} className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-xs text-slate-600 font-bold">No Img</span>
                  )}
                </div>

                <div className="flex-1 pr-8 space-y-3">
                  {/* 1행: 상품 요약 — 배지 대신 평문 메타(카테고리 · 상태 · 기간). 마감은 카드 흐림+평문 "마감" 단일 신호 */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {/* 카드 머리 클릭은 포인터 편의이고, 키보드 도달·aria-expanded 계약은 제목의 실제
                        button 이 진다(interfaces 점검 묶음 G2, 선례 inflow-report-client 날짜 셀).
                        stopPropagation — 머리 div 의 onClick 과 겹치면 토글이 두 번 돌아 원위치된다. */}
                    <h3 className={`font-bold text-base line-clamp-1 ${camp.isActive === false ? "text-slate-500" : "text-slate-800"}`}>
                      <button
                        type="button"
                        aria-expanded={expandedCampaignId === camp.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedCampaignId(expandedCampaignId === camp.id ? null : camp.id);
                        }}
                        className="rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        {camp.name}
                      </button>
                    </h3>
                    <span className="text-xs text-slate-500 font-medium">
                      카테고리: {camp.category || "미지정"} · {camp.isActive === false ? "마감" : getProductStatusLabel(camp.productStatus)} · {shortPeriod(camp.periodLabel || camp.salePeriod || "기간 정보 없음", { withYear: camp.isActive === false })}
                    </span>
                    {/* 주의 배지는 소수일 때만 눈에 띈다 — 한 줄에 셋이 겹치면 전부 같은 무게로 읽혀 급한 것을
                        지나친다(T-175). 급한 순(`rankCampaignCardCautions`)으로 맨 앞 1개만 펼치고 나머지는
                        「+N」 칩 뒤로 접는다. 칩은 평문 메타 톤이다 — 주의색을 한 줄에 하나만 남기는 것이 요점. */}
                    {(() => {
                      const cautions = rankCampaignCardCautions({
                        isActive: camp.isActive,
                        storePeriodDrift: camp.storePeriodDrift,
                        postPeriodOrderCount: (camp as any).postPeriodOrderCount,
                        periodFrozenDrift: camp.periodFrozenDrift,
                        periodMismatch: camp.periodMismatch,
                      });
                      if (cautions.length === 0) return null;
                      const labelFor = (kind: CampaignCardCaution) => cautionLabel(kind, camp);
                      const renderCaution = (kind: CampaignCardCaution) => {
                        switch (kind) {
                          case 'store-drift': return (
                          /* 스토어에서 판매기간이 바뀌었는데 화면·집계 기간(=판매관리 일정)이 그대로인 상태.
                            정본은 판매관리라 자동 반영하지 않고(‘마감 뒤 임시 오픈’이 회차 창으로 흘러든다),
                            차이를 드러낸 뒤 오너가 한 번 눌러 맞춘다(오너 결정 2026-09-17). */
                          <Popover
                            key="store-drift"
                            modal
                            open={storePeriodDriftCampaignId === camp.id}
                            onOpenChange={(open) => {
                              if (open) { setPendingListCampaignId(null); setShippingListCampaignId(null); setConfirmListCampaignId(null); setPostPeriodListCampaignId(null); }
                              setStorePeriodDriftCampaignId(open ? camp.id : null);
                            }}
                          >
                            <span className="inline-flex items-center gap-1.5">
                              {/* 낱말(점+낱말)과 조작 버튼을 나눈다 — 풀이는 버튼이 여는 팝오버가 두 기간을 나란히
                                  보여주므로 낱말에 설명창을 따로 달지 않는다(ss-ux 검토 2026-10-08). 기간 문자열을
                                  낱말에 넣지 않는 것도 같은 이유 — 같은 줄의 신호들이 다른 무게로 읽힌다. */}
                              <StatusDot tone="caution" label={labelFor('store-drift')} />
                              <PopoverTrigger asChild>
                                <button
                                  type="button"
                                  onClick={(e) => e.stopPropagation()}
                                  className={CAUTION_TRIGGER_CLASS}
                                  aria-label={`${camp.name} 스토어 기간 맞추기`}
                                  title={camp.storePeriodDrift!.scope === 'end-only'
                                    ? '네이버 스토어의 판매 종료일이 화면 기간과 다릅니다: 눌러 맞추기'
                                    : '네이버 스토어의 판매기간이 화면 기간과 다릅니다: 눌러 맞추기'}
                                >
                                  맞추기
                                  <svg className={`w-2.5 h-2.5 transition-transform ${storePeriodDriftCampaignId === camp.id ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
                                </button>
                              </PopoverTrigger>
                              <StorePeriodDriftPopover
                                campName={camp.name}
                                currentLabel={camp.storePeriodDrift!.windowLabel}
                                drift={camp.storePeriodDrift!}
                                isSyncing={syncingStorePeriodCampaignId === camp.id}
                                onSync={() => { void syncStorePeriodToSalesCampaigns(camp.id, camp.storePeriodDrift!); }}
                                onClose={() => setStorePeriodDriftCampaignId(null)}
                              />
                            </span>
                          </Popover>
                          );
                          case 'post-period': return (
                          /* 판매기간 종료 후 들어온 발주 대상 주문 — 발주서엔 실리나 주문확인 집계엔 미포함(기간 스테일 신호).
                            클릭 시 어떤 주문인지 목록 팝오버. */
                          // modal: 구 백드롭과 동일하게 바깥 클릭을 삼켜 카드 아코디언 토글로 번지지 않게 한다.
                          // aria-haspopup/expanded는 Radix Trigger가 자동 부여, 토글도 Radix가 수행.
                          <Popover
                            key="post-period"
                            modal
                            open={postPeriodListCampaignId === camp.id}
                            onOpenChange={(open) => {
                              if (open) { setPendingListCampaignId(null); setShippingListCampaignId(null); setConfirmListCampaignId(null); }
                              setPostPeriodListCampaignId(open ? camp.id : null);
                            }}
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <StatusDot tone="caution" label={labelFor('post-period')} />
                              <PopoverTrigger asChild>
                                <button
                                  type="button"
                                  onClick={(e) => e.stopPropagation()}
                                  className={CAUTION_TRIGGER_CLASS}
                                  aria-label={`${camp.name} 종료 후 주문 내역`}
                                  title="판매기간 종료 후 들어온 발주 대상 주문: 눌러 내역 보기"
                                >
                                  내역
                                  <svg className={`w-2.5 h-2.5 transition-transform ${postPeriodListCampaignId === camp.id ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
                                </button>
                              </PopoverTrigger>
                              <PostPeriodOrdersPopover
                                campName={camp.name}
                                salePeriod={camp.periodLabel || camp.salePeriod || ''}
                                totalCount={(camp as any).postPeriodOrderCount ?? 0}
                                orders={((camp as any).postPeriodOrders ?? []) as PostPeriodOrderLine[]}
                                onClose={() => setPostPeriodListCampaignId(null)}
                              />
                            </span>
                          </Popover>
                          );
                          case 'frozen-drift': return (
                          /* 정산 확정으로 창이 얼었는데 판매관리 일정이 달라진 상태 — 판매관리에서 기간을 고쳐도
                            반영되지 않는다. 조용히 무시하면 운영자가 원인을 알 수 없어 반드시 드러낸다. */
                          // 설명창 트리거(버튼)의 클릭이 카드 머리 div 로 번지면 아코디언이 함께 토글된다 — 감싼 span 에서 끊는다.
                          <span key="frozen-drift" className="inline-flex" onClick={(e) => e.stopPropagation()}>
                            <StatusDot
                              tone="caution"
                              label={labelFor('frozen-drift')}
                              hint="정산이 확정돼 판매 기간 변경을 반영하지 않았습니다. 판매관리에서 기간을 바꿔도 매출 집계에는 반영되지 않습니다(정산 내역과 어긋나지 않게 하기 위함). 기간을 반드시 바꿔야 한다면 정산 상태를 먼저 확인하세요."
                            />
                          </span>
                          );
                          case 'period-mismatch': return (
                          /* 연결된 판매캠페인들의 기간이 서로 달라 min~max 합성 창을 쓰는 중 — 그 창은 짧게 운영한
                            딜에는 정확하지 않다. 오너 결정(2026-07-15)은 "합성하되 어긋나면 경고". */
                          <span key="period-mismatch" className="inline-flex" onClick={(e) => e.stopPropagation()}>
                            <StatusDot
                              tone="caution"
                              label={labelFor('period-mismatch')}
                              hint="연결된 판매캠페인들의 기간이 서로 다릅니다. 표시된 기간은 가장 이른 시작 ~ 가장 늦은 종료를 합성한 값이라, 짧게 운영한 판매 조건에는 정확하지 않습니다. 판매관리에서 회차 기간을 확인하세요."
                            />
                          </span>
                          );
                        }
                      };
                      const expanded = expandedCautionCampaignId === camp.id;
                      const hidden = cautions.slice(1);
                      return (
                        <>
                          {(expanded ? cautions : cautions.slice(0, 1)).map(renderCaution)}
                          {hidden.length > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                // 접으면 숨는 배지의 팝오버가 열린 채로 남지 않게 함께 닫는다 — 안 그러면 다시 펼칠 때
                                // 누르지도 않은 팝오버가 열린 채 나타난다. 1순위(항상 보이는 배지)의 상태는 건드리지 않는다.
                                if (expanded && hidden.includes('post-period') && postPeriodListCampaignId === camp.id) setPostPeriodListCampaignId(null);
                                setExpandedCautionCampaignId(expanded ? null : camp.id);
                              }}
                              aria-expanded={expanded}
                              title={expanded ? '주의 표시 접기' : `다른 주의 표시: ${hidden.map(labelFor).join(' · ')}`}
                              className={`rounded-full border border-key-edge bg-card shadow-key active:shadow-key-pressed px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-focus-ring focus:outline-none cursor-pointer whitespace-nowrap ${CAUTION_HIT_AREA}`}
                            >
                              {expanded ? '접기' : `+${hidden.length}`}
                            </button>
                          )}
                        </>
                      );
                    })()}
                    {/* 마감취소됐지만 라이브 집계가 비어(조회창 만료) 마감 시점 스냅샷으로 표시 중 — 활성 카드지만
                        수치가 라이브가 아님을 알리는 평문 신호(카드 흐림 없이 메타 톤 유지). */}
                    {camp.isFrozenFallback && (
                      <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 rounded-full px-2 py-0.5 whitespace-nowrap">
                        마감 시점 스냅샷
                      </span>
                    )}
                  </div>

                  {/* 2행: 핵심 성과 + 배송 진행 파이프라인 */}
                  {(() => {
                    const isClosed = camp.isActive === false;
                    const revenue = camp.totalRevenue ?? 0;
                    const orderCnt = (camp as any).distinctOrderCount ?? camp.totalOrders ?? 0;
                    const lineCnt = camp.totalOrders ?? 0;
                    const qty = (camp as any).totalQuantity ?? 0;
                    const nBefore = (camp as any).newOrderBeforeCount ?? 0;
                    const nConfirm = nBefore + ((camp as any).newOrderAfterCount ?? 0);
                    const nPending = camp.pendingCount ?? 0;
                    const nShipping = camp.shippingCount ?? 0;
                    const nCompleted = camp.completedCount ?? 0;
                    const pipeTotal = nConfirm + nPending + nShipping + nCompleted;
                    // 취소·반품 누적 — 서버가 매출·주문과 동일 귀속 기준으로 계산한 productOrderId 목록(교환 제외)을 신뢰한다.
                    // 마감(비활성) 캠페인은 서버가 실시간 귀속을 돌리지 않아 null → claim-derive 경량 매칭으로 폴백.
                    const cancelReturnIds: string[] | null = (camp as any).cancelReturnOrderIds ?? null;
                    // 카드 표시는 취소·반품 "수량"(부분취소 정확 반영·미결제취소 제외). 활성 캠페인은 서버 집계값,
                    // 미백필 과거 마감은 라인수→claim-derive 카운트로 폴백. 드릴다운(orderIds)은 라인 단위 그대로.
                    const cancelReturnQty: number | null = (camp as any).cancelReturnQuantity ?? null;
                    const cancelReturn = cancelReturnQty !== null
                      ? cancelReturnQty
                      : (cancelReturnIds !== null ? cancelReturnIds.length : (cancelReturnCountByCampaign[camp.name] ?? 0));

                    // 지연 상세(서버 집계 일수별 버킷 pendingDelayDays/shippingDelayDays) → 툴팁 문구 + 최장 일수
                    const fmtBuckets = (b: Record<string, number> | undefined) => {
                      const entries = Object.entries(b || {})
                        .map(([d, c]) => [Number(d), c] as [number, number])
                        .sort((a, z) => a[0] - z[0]);
                      const total = entries.reduce((s, [, c]) => s + c, 0);
                      const maxDays = entries.length ? entries[entries.length - 1][0] : 0;
                      return { text: entries.map(([d, c]) => `${d}일 지연 ${c}건`).join(' · '), total, maxDays };
                    };
                    const pendInfo = fmtBuckets((camp as any).pendingDelayDays);
                    const shipInfo = fmtBuckets((camp as any).shippingDelayDays);
                    const confInfo = fmtBuckets((camp as any).confirmDelayDays);

                    // 마지막 주문 상대시간 — "지금도 팔리고 있나" 유입 신호 (하이드레이션 안전: isMounted 후 계산)
                    const lastOrderAt = (camp as any).lastOrderAt as number | null | undefined;
                    let lastOrderRel = '';
                    let lastOrderAbs = '';
                    if (isMounted && lastOrderAt) {
                      const diffMin = Math.floor((Date.now() - lastOrderAt) / 60000);
                      lastOrderRel = diffMin < 60 ? `${Math.max(diffMin, 1)}분 전` : diffMin < 1440 ? `${Math.floor(diffMin / 60)}시간 전` : `${Math.floor(diffMin / 1440)}일 전`;
                      const d = new Date(lastOrderAt);
                      lastOrderAbs = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
                    }

                    // 색 계획(기획 확정): primary 불투명도 램프 = 개입 필요도(진할수록 내 일), 완료는 무채색 이탈.
                    // 지연이어도 세그먼트 색은 불변(카드 간 바 문법 고정) — 지연은 라벨 행 빨간 텍스트 채널로만.
                    const segs = [
                      { key: 'confirm', label: '주문확인', val: nConfirm, tone: 'bg-[var(--pipeline-confirm)]', warn: confInfo.total > 0, info: confInfo as null | ReturnType<typeof fmtBuckets>, title: `주문확인 ${nConfirm}건 = 미확인 ${nBefore} + 발주완료 ${nConfirm - nBefore}${confInfo.total > 0 ? `: 발주 지연 ${confInfo.text}` : ''}` },
                      { key: 'pending', label: '배송대기', val: nPending, tone: 'bg-[var(--pipeline-pending)]', warn: pendInfo.total > 0, info: pendInfo, title: `배송대기 ${nPending}건${pendInfo.total > 0 ? `: ${pendInfo.text}` : ''}` },
                      { key: 'shipping', label: '배송중', val: nShipping, tone: 'bg-[var(--pipeline-shipping)]', warn: shipInfo.total > 0, info: shipInfo, title: `배송중 ${nShipping}건${shipInfo.total > 0 ? `: ${shipInfo.text}` : ''}` },
                      { key: 'completed', label: '배송완료', val: nCompleted, tone: 'bg-[var(--pipeline-completed)]', warn: false, info: null, title: `배송완료 ${nCompleted}건` },
                    ];

                    // 바 전용: 주문확인 단계를 미확인(회색=발주확인 대기 큐)·발주완료(네이비)로 시각 분할.
                    // 범례는 segs(4단계 라벨) 유지 — 미확인은 confirm 라벨 앞 caution 텍스트로 별도 노출.
                    const barSegs = [
                      ...(nBefore > 0 ? [{ key: 'unconfirmed', tone: 'bg-[var(--pipeline-unconfirmed)]', val: nBefore, title: `미확인 ${nBefore}건: 주문확인 버튼으로 처리 대기` }] : []),
                      { key: 'confirm', tone: 'bg-[var(--pipeline-confirm)]', val: nConfirm - nBefore, title: `발주완료 ${nConfirm - nBefore}건` },
                      ...segs.slice(1).map((s) => ({ key: s.key, tone: s.tone, val: s.val, title: s.title })),
                    ];

                    // 마감 카드 결산(네이버 정산) — 정산 파이프라인(Track B)이 채우는 필드. 없으면 미표시.
                    const settle = (camp as any).naverSettlement as { settledAmount: number; feeAmount: number; feeBreakdown?: { pay: number; interlock: number; freeInstallment: number } | null; unsettledAmount: number; settledCount: number } | undefined;
                    // 수수료 구성요소 항상 표시(호버 제거) — 결제·매출연동(·무이자할부 있을 때만)
                    const feeParts = settle?.feeBreakdown
                      ? [
                          `결제 ${settle.feeBreakdown.pay.toLocaleString()}`,
                          `매출연동 ${settle.feeBreakdown.interlock.toLocaleString()}`,
                          ...(settle.feeBreakdown.freeInstallment ? [`무이자할부 ${settle.feeBreakdown.freeInstallment.toLocaleString()}`] : []),
                        ].join(' · ')
                      : '';
                    // 수수료율 = 수수료 ÷ 총매출(GMV) — 실입금률보다 직관적
                    const feeRate = settle && revenue > 0 ? (Math.abs(settle.feeAmount) / revenue) * 100 : null;

                    return (
                      <div className="w-full bg-muted/60 p-3 rounded-xl border border-border flex flex-wrap items-end gap-x-7 gap-y-3">
                        {/* 좌: 매출 + 아이콘 규모 줄 (필드명 라벨 없이 아이콘+숫자, 의미는 툴팁) */}
                        <div className="flex flex-col w-[200px] shrink-0">
                          <span className="text-[15px] font-bold text-slate-900 tabular-nums leading-none">₩{revenue.toLocaleString()}</span>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-[12px] text-slate-700">
                            <span className="inline-flex items-center gap-1" title="주문: 주문번호 기준(한 결제 = 1건)">
                              <svg className="w-3.5 h-3.5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" /></svg>
                              <span className="font-semibold tabular-nums">{orderCnt.toLocaleString()}</span>
                            </span>
                            <span className="inline-flex items-center gap-1" title="상품: 상품주문번호 기준(옵션·사은품 포함, 발주서 행 수)">
                              <svg className="w-3.5 h-3.5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                              <span className="font-semibold tabular-nums">{lineCnt.toLocaleString()}</span>
                            </span>
                            <span className="inline-flex items-center gap-1" title="수량: 하위옵션 포함 판매 개수">
                              <svg className="w-3.5 h-3.5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>
                              <span className="font-semibold tabular-nums">{qty.toLocaleString()}</span>
                            </span>
                            {cancelReturn > 0 && (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setClaimFilter({ kind: 'campaign', campaignName: camp.name, orderIds: cancelReturnIds }); }}
                                className="inline-flex items-center gap-1 text-slate-500 underline decoration-slate-300 underline-offset-2 hover:text-slate-700 rounded focus-visible:ring-2 focus-visible:ring-focus-ring focus:outline-none"
                                title={cancelReturnQty !== null ? "취소·반품 수량: 클릭 시 상세(미결제취소 제외)" : "취소·반품 건수: 클릭 시 상세(수량 백필 전 구버전 집계)"}
                              >
                                <svg className="w-3.5 h-3.5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" /></svg>
                                <span className="font-semibold tabular-nums">{cancelReturn.toLocaleString()}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* 우(판매중): 분포 바 + 구간 라벨 + 마지막 주문 */}
                        {!isClosed && (
                          <div className="flex-1 min-w-[300px] flex flex-col gap-1.5" role="group" aria-label="배송 진행 분포">
                            {pipeTotal > 0 ? (
                              <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100 divide-x divide-white" aria-hidden="true">
                                {barSegs.filter((s) => s.val > 0).map((s) => (
                                  <div key={s.key} title={s.title} style={{ width: `${(s.val / pipeTotal) * 100}%` }} className={`h-full ${s.tone}`} />
                                ))}
                              </div>
                            ) : (
                              <div className="h-2.5 w-full rounded-full bg-slate-100" aria-hidden="true" />
                            )}
                            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-0.5 text-[12px]">
                              {segs.map((s) => {
                                // 배송대기·배송중은 클릭 시 팝오버로 "파악이 필요한 경고 건만" 펼친다(모든 건 아님) —
                                // 배송대기=발주요청 후 2일↑ 송장 미회신(송장 독촉 대상),
                                // 배송중=배송 경과 5일↑(택배사/고객 확인 대상). 둘 다 지연 경고가 있을 때만 클릭 가능.
                                // 나머지 버킷(주문확인·배송완료)은 확장하지 않는다.
                                const isPendingTrigger = s.key === 'pending' && s.warn;
                                const isShippingTrigger = s.key === 'shipping' && s.warn;
                                const isConfirmTrigger = s.key === 'confirm' && s.warn;
                                const isTrigger = isPendingTrigger || isShippingTrigger || isConfirmTrigger;
                                const isOpen = (isPendingTrigger && pendingListCampaignId === camp.id)
                                  || (isShippingTrigger && shippingListCampaignId === camp.id)
                                  || (isConfirmTrigger && confirmListCampaignId === camp.id);
                                // 팝오버는 한 번에 하나만 — 여는 버킷 외 다른 버킷 팝오버는 닫는다.
                                // Radix 제어형 open이라 토글 대신 목표 상태(open)를 받는다.
                                const setOpenState = (open: boolean) => {
                                  if (s.key === 'pending') {
                                    setShippingListCampaignId(null); setConfirmListCampaignId(null);
                                    setPendingListCampaignId(open ? camp.id : null);
                                  } else if (s.key === 'shipping') {
                                    setPendingListCampaignId(null); setConfirmListCampaignId(null);
                                    setShippingListCampaignId(open ? camp.id : null);
                                  } else {
                                    setPendingListCampaignId(null); setShippingListCampaignId(null);
                                    setConfirmListCampaignId(open ? camp.id : null);
                                  }
                                };
                                const triggerTitle = s.key === 'shipping' ? '배송 지연 목록: 클릭하면 택배사/고객 확인 대상'
                                  : s.key === 'confirm' ? '발주 지연 목록: 주문확인 후 발주요청/송장 미등록 대상'
                                  : '송장 지연 목록: 클릭하면 송장 독촉 대상';
                                const count = s.warn && s.info ? (
                                  <span className={`tabular-nums font-bold text-destructive border-b border-dotted border-destructive ${isTrigger ? '' : 'cursor-help'}`} title={s.info.text}>{s.val.toLocaleString()}</span>
                                ) : (
                                  <span className={`tabular-nums font-bold ${s.val === 0 ? 'text-slate-500' : 'text-slate-700'}`}>{s.val.toLocaleString()}</span>
                                );
                                return (
                                <span key={s.key} className="inline-flex items-center gap-1">
                                  <span className={`w-2 h-2 rounded-full shrink-0 ${s.tone}`} aria-hidden="true" />
                                  {s.key === 'confirm' && nBefore > 0 && (
                                    <>
                                      <span className="font-semibold text-[var(--status-caution-text)]" title={`아직 ${PURCHASE_ORDER_COPY.needsConfirm} 전: ${PURCHASE_ORDER_COPY.needsConfirm} 버튼으로 처리`}>미확인 {nBefore.toLocaleString()}</span>
                                      <span className="text-slate-300" aria-hidden="true">·</span>
                                    </>
                                  )}
                                  {isTrigger ? (
                                    // modal: 구 백드롭과 동일하게 바깥 클릭을 삼켜 카드 아코디언 토글로 번지지 않게 한다.
                                    // aria-haspopup/expanded·토글은 Radix Trigger가 수행.
                                    <Popover modal open={isOpen} onOpenChange={setOpenState}>
                                      <PopoverTrigger asChild>
                                        <button
                                          type="button"
                                          onClick={(e) => e.stopPropagation()}
                                          className={`inline-flex items-center gap-1 -mx-0.5 px-0.5 rounded hover:bg-slate-100/80 focus-visible:ring-2 focus-visible:ring-focus-ring focus:outline-none cursor-pointer`}
                                          title={triggerTitle}
                                        >
                                          <span className="font-medium text-slate-500">{s.label}</span>
                                          {count}
                                          <svg className={`w-2.5 h-2.5 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
                                        </button>
                                      </PopoverTrigger>
                                      {/* 지연 강조는 숫자 채널(빨간색+점선 밑줄)로 일원화 — 최장일수 등 상세는
                                          숫자 호버 툴팁(일자별 분포)과 클릭 팝오버(오래된 순)에 온디맨드로 있어,
                                          라벨 행에 '· 최장 N일 지연' 텍스트를 중복 노출하지 않는다(밀집 카드 절제). */}
                                      {s.key === 'pending' && (
                                        <PendingOrdersPopover
                                          campName={camp.name}
                                          orders={((camp as any).pendingOrders ?? []) as PendingOrderLine[]}
                                          onClose={() => setPendingListCampaignId(null)}
                                        />
                                      )}
                                      {s.key === 'shipping' && (
                                        <DelayOrdersPopover
                                          campName={camp.name}
                                          orders={((camp as any).shippingOrders ?? []) as ShippingOrderLine[]}
                                          onClose={() => setShippingListCampaignId(null)}
                                        />
                                      )}
                                      {s.key === 'confirm' && (
                                        <DelayOrdersPopover
                                          campName={camp.name}
                                          orders={((camp as any).confirmOrders ?? []) as ShippingOrderLine[]}
                                          heading="발주 지연"
                                          hint="2일↑ 주문확인 · 발주요청/송장 등록 · 오래된 순"
                                          elapsedLabel="결제경과"
                                          warnDays={2}
                                          onClose={() => setConfirmListCampaignId(null)}
                                        />
                                      )}
                                    </Popover>
                                  ) : (
                                    <>
                                      <span className="font-medium text-slate-500">{s.label}</span>
                                      {count}
                                    </>
                                  )}
                                </span>
                                );
                              })}
                              {lastOrderRel && (
                                <span className="ml-auto font-medium text-slate-500 tabular-nums whitespace-nowrap" title={`마지막 주문 ${lastOrderAbs}`}>마지막 주문 {lastOrderRel}</span>
                              )}
                            </div>
                          </div>
                        )}

                        {/* 우(마감): 네이버 정산 결산 — 좌측 규모줄과 대칭(실입금 아래 가로 보조줄), 데이터 있을 때만 */}
                        {isClosed && settle && (
                          <div className="flex-1 min-w-[300px] flex flex-col">
                            <div className="flex items-baseline gap-2">
                              <span className="text-[15px] font-bold text-slate-900 tabular-nums">₩{settle.settledAmount.toLocaleString()}</span>
                              <span className="text-[11px] text-slate-500">실입금{settle.settledCount > 0 ? ` · 정산완료 ${settle.settledCount.toLocaleString()}건` : ''}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-2 text-[12px] leading-none">
                              <span className="text-slate-700">수수료 <span className="font-semibold tabular-nums">−₩{Math.abs(settle.feeAmount).toLocaleString()}</span></span>
                              {feeParts && <><span className="text-slate-300">·</span><span className="text-slate-500 tabular-nums">{feeParts}</span></>}
                              {feeRate != null && <><span className="text-slate-300">·</span><span className="text-slate-700">수수료율 <span className="font-semibold tabular-nums">{feeRate.toFixed(1)}%</span></span></>}
                              <span className="text-slate-300">·</span>
                              <span className="text-slate-500 tabular-nums">정산예정 ₩{settle.unsettledAmount.toLocaleString()}</span>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* 크론이 감지한 미처리 송장 회신 — 버튼 줄 **위**에 자기 줄로 둔다(버튼 줄 안에 두면 바로 옆
                      「송장등록」의 상태로 읽힌다 — ss-ux 지적 2026-10-06). 값이 없으면 아무것도 안 그린다. */}
                  {/* 발주서 준비본(발주 자동화 2단계) — 송장 회신 줄 **위**. 같은 자리 규약(자기 줄, 버튼 줄 밖). */}
                  <PoReadyLine
                    preparedPo={(camp as CampaignPayload).preparedPo}
                    pendingCount={((camp as any).newOrderBeforeCount ?? 0) + ((camp as any).newOrderAfterCount ?? 0)}
                  />
                  <InvoiceReplyLine reply={(camp as CampaignPayload).invoiceReply} />

                  {/* 3행: 실행 조작 버튼 (Action Buttons) */}
                  <div className="flex flex-wrap gap-2 items-center w-full" onClick={(e) => e.stopPropagation()}>
                    <button onClick={() => handleDownloadExcel(camp.id)} disabled={isActionBusy(`confirmOrder:${camp.id}`)} className="flex items-center gap-1.5 text-xs text-slate-700 hover:bg-slate-50 font-bold py-1.5 px-3 rounded-lg transition-colors border border-key-edge bg-card shadow-key active:shadow-key-pressed relative overflow-hidden group disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-card">
                      <div className="absolute inset-0 bg-slate-50 translate-y-full group-hover:translate-y-0 transition-transform"></div>
                      <span className="bg-status-success text-white text-[9px] px-1 rounded font-black leading-none py-0.5 relative z-10">N</span>
                      <span className="relative z-10">주문확인</span>
                    </button>
                    <button onClick={() => openEmailModal(camp.id)} className="flex items-center gap-1.5 text-xs text-slate-700 hover:bg-slate-50 font-bold py-1.5 px-3 rounded-lg transition-colors border border-key-edge bg-card shadow-key active:shadow-key-pressed">
                      <svg className="w-3.5 h-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                      발주요청
                    </button>
                    <button
                      onClick={() => handleFetchInvoice(camp)}
                      disabled={isActionBusy(`fetchInvoice:${camp.id}`)}
                      className="flex items-center gap-1.5 text-xs text-slate-700 hover:bg-slate-50 font-bold py-1.5 px-3 rounded-lg transition-colors border border-key-edge bg-card shadow-key active:shadow-key-pressed disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-card"
                    >
                      {isActionBusy(`fetchInvoice:${camp.id}`) ? (
                        <><RefreshCw className="w-3.5 h-3.5 text-slate-500 animate-spin" />조회 중…</>
                      ) : (
                        <><svg className="w-3.5 h-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M8 4H6a2 2 0 00-2 2v12a2 2 0 002 2h12a2 2 0 002-2V6a2 2 0 00-2-2h-2m-4-1v8m0 0l3-3m-3 3L9 8m-5 5h2.586a1 1 0 01.707.293l2.414 2.414a1 1 0 00.707.293h3.172a1 1 0 00.707-.293l2.414-2.414a1 1 0 01.707-.293H20" /></svg>송장회신</>
                      )}
                    </button>
                    {(() => {
                      // 라벨은 disabled 속성이 없으므로 업로드/발송처리 진행 중엔 pointer-events로 잠그고
                      // 내부 input도 disabled 처리한다(업로드 파싱~발송처리 전 구간 커버).
                      const uploadBusy = isActionBusy(`uploadInvoice:${camp.id}`) || isActionBusy(`submitTracking:${camp.id}`);
                      return (
                        <label
                          aria-disabled={uploadBusy}
                          className={`flex items-center gap-1.5 text-xs bg-card text-slate-700 font-bold py-1.5 px-3 rounded-lg transition-colors border border-key-edge shadow-key active:shadow-key-pressed mb-0 relative overflow-hidden group focus-within:ring-2 focus-within:ring-focus-ring ${uploadBusy ? 'opacity-50 cursor-not-allowed pointer-events-none' : 'hover:bg-slate-50 cursor-pointer'}`}
                        >
                          {!uploadBusy && <div className="absolute inset-0 bg-slate-50 translate-y-full group-hover:translate-y-0 transition-transform"></div>}
                          {uploadBusy ? (
                            <><RefreshCw className="w-3.5 h-3.5 text-slate-500 animate-spin relative z-10" /><span className="relative z-10">등록 중…</span></>
                          ) : (
                            <><span className="bg-status-success text-white text-[9px] px-1 rounded font-black leading-none py-0.5 relative z-10">N</span><span className="relative z-10">송장등록</span></>
                          )}
                          {/* sr-only(≠ hidden): display:none 이면 탭 순서에서 빠져 키보드로 송장을 못 올린다.
                              눈에는 안 보이되 포커스는 받고, 라벨의 focus-within 링이 그 위치를 보여 준다
                              (interfaces 점검 묶음 G2). 접근 이름은 감싼 라벨 문구(「송장등록」)다. */}
                          <input type="file" accept=".xlsx, .xls" className="sr-only" disabled={uploadBusy} onChange={(e) => handleInvoiceUpload(e, camp)} />
                        </label>
                      );
                    })()}
                  </div>
                  
                  {/* 진행률 오버레이 UI */}
                  {activeProgress && activeProgress.campaignId === camp.id && (
                    <div className="absolute inset-0 bg-card rounded-xl flex flex-col items-center justify-center p-4 z-10 border border-border">
                      <div className="w-full max-w-sm">
                        <div className="flex justify-between items-center mb-2">
                          <span className="text-xs font-bold text-slate-700">{activeProgress.message}</span>
                          <span className="text-xs font-bold text-slate-900 tabular-nums">{activeProgress.progress}%</span>
                        </div>
                        <div className="w-full bg-slate-300 h-2 rounded-full overflow-hidden">
                          <div 
                            className="bg-primary h-full rounded-full transition-[width] duration-300"
                            style={{ width: `${activeProgress.progress}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>


              </div>

              {/* 아코디언 상세 뷰 (일자별 통합 타임라인) */}
              {expandedCampaignId === camp.id && (
                <div className="border-t border-border bg-muted/40 p-6 rounded-b-2xl animate-in slide-in-from-top-2">
                  {/* 작업 기록(감사 추적) — 실패가 가장 먼저 보이도록 상세 최상단에 배치 */}
                  <CampaignActionLog campaignId={camp.id} refreshKey={actionLogRefresh} />
                  <DailyStatusAccordion camp={camp} />
                </div>
              )}
            </div>,
            ...anchorSlot(camp.id),
            ];
          }),
          // 귀속 캠페인이 목록에 아예 없을 때만 끝에 둔다 — 같은 배열이라 이동이다.
          // ⛔ "다시 접혔을 때"를 여기 되돌리지 말 것: 접힌 줄도 앵커 대상이다(위 isPreviewAnchored).
          ...(!isPreviewAnchored && dataPreviewPanel ? [dataPreviewPanel] : [])]}
          {isListView && <OrderListLegend />}
        </div>
      )}

      {/* B3: 캠페인에 매칭되지 않은 진행중 클레임(경량 이름 매칭 실패 건)을 놓치지 않도록
          하단에 별도로 노출한다. 필터 문법은 캠페인 배지/요약 카운터와 동일. */}
      {unmatchedInProgressCount > 0 && (
        <button
          onClick={() => setClaimFilter({ kind: 'unmatched' })}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-border bg-muted/60 py-3 text-xs font-bold text-slate-500 transition-colors hover:bg-muted hover:text-slate-700"
        >
          미매칭 {unmatchedInProgressCount}건
        </button>
      )}

{/* Edit Modal */}
      {editingCampaign && (
        <CampaignEditModal
          campaign={editingCampaign}
          onClose={() => setEditingCampaign(null)}
          onSubmit={async (id, data) => {
            const res = await updateCampaign(id, data);
            if (res.success) {
              // 펼쳐 둔 상세 사본은 저장 전 값이다 — 버리지 않으면 갱신된 목록을 덮어써
              // 화면이 저장 전으로 보이고, 다시 저장하면 그 값이 되돌아간다.
              forgetSettledDetail(id);
              setEditingCampaign(null);
              addToast('성공적으로 수정되었습니다.', 'success');
            } else {
              addToast(res.error || '수정에 실패했습니다.', 'error');
            }
          }}
          onDelete={isOperator ? undefined : async (id) => {
            const res = await deleteCampaign(id);
            if (res.success) {
              forgetSettledDetail(id); // 사라진 캠페인의 상세 사본을 들고 있을 이유가 없다.
              setEditingCampaign(null);
              addToast('캠페인이 삭제되었습니다.', 'success');
            } else {
              addToast(res.error || '삭제에 실패했습니다.', 'error');
            }
          }}
        />
      )}

      {/* Email Sending Modal */}
      {emailModalCampaignId && (() => {
        const camp = campaigns.find(c => c.id === emailModalCampaignId);
        // 발주서 파일명 기본값을 서버 provider 기준으로 미리 조합(서버 execute 라우트와 동일 포맷).
        // 발송 팝업에서 미리 보이고 사용자가 편집 가능. 날짜는 KST yyMMdd.
        const provider = (camp as any)?.orderProvider || (camp as any)?.template || '기본';
        // (구) eslint-disable react-hooks/purity — 이 컴포넌트에 코드가 늘며 규칙의 분석 범위가
        // 바뀌어 지시자가 미사용이 됐다(「미사용 지시자」 경고). React Compiler 가 next.config 에서
        // 비활성이라 purity 위반이 실버그로 이어질 경로가 없어(eslint.config.mjs 주석이 정본)
        // 지시자를 걷어낸다 — 규칙이 다시 걸리면 error 가 아니라 warn 으로 표면화된다.
        const dKst = new Date(Date.now() + 9 * 60 * 60 * 1000);
        const today = `${String(dKst.getUTCFullYear()).slice(2)}${String(dKst.getUTCMonth() + 1).padStart(2, '0')}${String(dKst.getUTCDate()).padStart(2, '0')}`;
        const defaultFileName = `발주서_${provider}_와이그라운드_${camp?.sellerName ?? ''}_${today}.xlsx`;
        return (
        <EmailSendModal
          campaignId={emailModalCampaignId}
          defaultTo={emailDefaultTo}
          defaultCc={emailDefaultCc}
          defaultSubject={emailDefaultSubject}
          defaultMessage={emailDefaultMessage}
          defaultFileName={defaultFileName}
          onClose={() => setEmailModalCampaignId(null)}
          addToast={addToast}
          onResult={(ok, errorMessage, fileName, orderCount) => {
            logOrderAction(buildRequestPoLog({
              campaign: { id: emailModalCampaignId ?? undefined, name: camp?.name ?? emailModalCampaignId ?? '(미상 캠페인)' },
              ok, errorMessage, fileName, orderCount, toEmail: camp?.toEmail,
            }));
          }}
          onSuccess={() => {
            setPreviewTab('orders');
            fetchCampaigns(true);
            setEmailModalCampaignId(null);
          }}
        />
        );
      })()}

      {/* 택배사 선택 창 — key 로 물음마다 새로 띄워, 앞선 물음에서 고른 값이 다음 물음에 남지 않게 한다. */}
      {courierPrompt && (
        <CourierChoiceDialog
          key={courierPrompt.id}
          groups={courierPrompt.groups}
          onCancel={() => settleCourierPrompt(null)}
          onConfirm={(choices) => settleCourierPrompt(choices)}
        />
      )}

      {repeatedOrderQueue.length > 0 && (
        <RepeatedOrderDialog
          campaignName={repeatedOrderQueue[0].campaignName}
          orders={repeatedOrderQueue[0].orders}
          onClose={() => setRepeatedOrderQueue((prev) => prev.slice(1))}
        />
      )}

      {/* 발송지연 안내 모달 — 2단계 확인 후 네이버 /delay 호출(고객 알림 즉시 발송, 취소 불가) */}
      {delayDispatchCampaignId && (() => {
        const camp = campaigns.find(c => c.id === delayDispatchCampaignId);
        if (!camp) return null;
        const busyKey = `delayDispatch:${camp.id}`;
        return (
          <DelayDispatchModal
            campaign={{ id: camp.id, name: camp.name }}
            onClose={() => setDelayDispatchCampaignId(null)}
            addToast={addToast}
            onLog={logOrderAction}
            refreshNow={refreshNow}
            isBusy={isActionBusy(busyKey)}
            setBusy={(busy) => setActionBusy(busyKey, busy)}
          />
        );
      })()}

      {/* Sales Report Modal */}
      {salesReportCampaignId && (
        <SalesReportModal
          campaign={campaigns.find(c => c.id === salesReportCampaignId) || null}
          onClose={() => setSalesReportCampaignId(null)}
          onToast={addToast}
        />
      )}

      {/* Campaign Insights Modal (내부 운영용 비식별 집계) */}
      {insightsCampaignId && (
        <CampaignInsightsModal
          campaign={campaigns.find(c => c.id === insightsCampaignId) || null}
          onClose={() => setInsightsCampaignId(null)}
        />
      )}

      {/* Data Preview Section — 캠페인 목록 자체가 없을 때의 자리(목록이 있으면 위 그리드 안에 산다) */}
      {(isLoading || campaigns.length === 0) && dataPreviewPanel && (
        <div className="mt-8">{dataPreviewPanel}</div>
      )}

            </div>
          </div>
        </div>
      </section>
    </CrmShell>
  );
}
