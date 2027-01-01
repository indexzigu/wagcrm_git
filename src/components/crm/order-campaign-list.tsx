'use client';

import type { ReactNode } from 'react';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Campaign } from '@/types/campaign';
import type { CampaignCardCaution } from '@/lib/order-converter/campaign-card-cautions';
import {
  ORDER_LIST_GROUP_LABELS,
  resolveOrderListStage,
  type OrderListAction,
  type OrderListGroup,
} from '@/lib/order-converter/order-list-stage';
import { shortPeriod } from '@/lib/order-converter/short-period';
import { StatusDot } from './status-dot';

/**
 * 주문 관리 「목록」 보기의 줄·묶음 머리(데스크톱 전용).
 *
 * 줄에는 지금 누를 버튼 하나만 둔다. 나머지 버튼·메뉴·주의 표시 조작·지연 목록은 줄을 펼치면 나오는
 * **기존 캠페인 카드**가 그대로 맡는다 — 같은 조작을 두 벌 만들지 않는다.
 */
const GRID = 'grid grid-cols-[minmax(0,1fr)_136px_minmax(150px,240px)_124px_84px_28px] items-center gap-x-4 px-5';

const ACTION_LABELS: Record<OrderListAction, string> = {
  confirm: '주문확인',
  'request-po': '발주요청',
  'fetch-invoice': '송장회신',
};

const SEGMENTS = [
  { key: 'newOrderBeforeCount', label: '미확인', tone: 'bg-[var(--pipeline-unconfirmed)]' },
  { key: 'newOrderAfterCount', label: '발주대기', tone: 'bg-[var(--pipeline-confirm)]' },
  { key: 'pendingCount', label: '배송대기', tone: 'bg-[var(--pipeline-pending)]' },
  { key: 'shippingCount', label: '배송중', tone: 'bg-[var(--pipeline-shipping)]' },
  { key: 'completedCount', label: '배송완료', tone: 'bg-[var(--pipeline-completed)]' },
] as const;

export function cautionLabel(kind: CampaignCardCaution, camp: Campaign): string {
  switch (kind) {
    // 상태 낱말은 붙여 쓴 한 낱말(상태 낱말 기준 ①, 오너 확정 2026-10-08) — 풀이는 팝오버·설명창이 진다.
    case 'store-drift': return camp.storePeriodDrift?.scope === 'end-only' ? '스토어종료차이' : '스토어기간차이';
    case 'post-period': return `종료후주문 ${(camp as { postPeriodOrderCount?: number }).postPeriodOrderCount}건`;
    case 'frozen-drift': return '기간미반영';
    case 'period-mismatch': return '기간불일치';
  }
}

export function OrderListHeader() {
  return (
    <div className={cn(GRID, 'h-9 border-b border-border text-[11px] font-medium text-slate-500')} aria-hidden="true">
      <span>캠페인</span>
      <span>기간</span>
      <span>진행</span>
      <span>지금</span>
    </div>
  );
}

export function OrderListGroupHeader({ group, count }: { group: OrderListGroup; count: number }) {
  return (
    <h2 className="flex h-9 items-center gap-2 border-b border-border bg-muted/60 px-5 text-xs font-semibold text-slate-800">
      {ORDER_LIST_GROUP_LABELS[group]}
      <span className="font-medium tabular-nums text-slate-500">{count}</span>
    </h2>
  );
}

export function OrderListLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5 text-[11px] text-slate-500">
      {SEGMENTS.map((s) => (
        <span key={s.key} className="inline-flex items-center gap-1.5">
          <span className={cn('size-2 rounded-full', s.tone)} aria-hidden="true" />
          {s.label}
        </span>
      ))}
    </div>
  );
}

type DelayBuckets = Record<string, number> | undefined;
const sumDelays = (buckets: DelayBuckets) => Object.values(buckets ?? {}).reduce((sum, n) => sum + n, 0);

export function OrderListRow({ camp, isCollapsed, isOpen, isLoading, isActionBusy, progress, error, cautions, onToggle, onAction }: {
  camp: Campaign;
  /** 서버가 요약만 보낸 정산 끝난 캠페인 — 단계별 건수가 없으므로 0 으로 그리지 않는다. */
  isCollapsed: boolean;
  isOpen: boolean;
  isLoading: boolean;
  isActionBusy: boolean;
  progress: { progress: number; message: string } | null;
  error: string | null;
  cautions: CampaignCardCaution[];
  onToggle: () => void;
  onAction: (action: OrderListAction) => void;
}) {
  const stage = resolveOrderListStage(camp);
  const period = camp.periodLabel || camp.salePeriod || '—';
  const segments = SEGMENTS.map((s) => ({ ...s, value: camp[s.key] ?? 0 }));
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  const summary = segments.map((s) => `${s.label} ${s.value.toLocaleString()}건`).join(' · ');
  const delays = [
    { label: '발주', count: sumDelays((camp as { confirmDelayDays?: DelayBuckets }).confirmDelayDays) },
    { label: '송장', count: sumDelays(camp.pendingDelayDays) },
    { label: '배송', count: sumDelays(camp.shippingDelayDays) },
  ].filter((d) => d.count > 0);
  const delayTotal = delays.reduce((sum, d) => sum + d.count, 0);

  let bar: ReactNode = <span className="text-slate-500">—</span>;
  if (progress) {
    bar = <Bar label={`${progress.message} ${progress.progress}%`} text={`${progress.progress}%`}>
      <span className="h-full bg-primary transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${progress.progress}%` }} />
    </Bar>;
  } else if (!isCollapsed && total > 0) {
    bar = <Bar label={summary} text={`${total.toLocaleString()}건`}>
      {segments.filter((s) => s.value > 0).map((s) => (
        <span key={s.key} className={cn('h-full', s.tone)} style={{ width: `${(s.value / total) * 100}%` }} />
      ))}
    </Bar>;
  }

  return (
    <div className={cn('border-b border-border', isOpen && 'bg-muted/40')} data-testid="order-list-row">
      <div className={cn(GRID, 'h-12 cursor-pointer text-xs text-slate-700 transition-colors hover:bg-muted/60')} onClick={onToggle}>
        <div className="flex min-w-0 items-center gap-2">
          <h3 className={cn('min-w-0 text-[13px] font-semibold', camp.isActive === false ? 'text-slate-500' : 'text-slate-800')}>
            <button
              type="button"
              aria-expanded={isOpen}
              disabled={isLoading}
              title={camp.name}
              onClick={(e) => { e.stopPropagation(); onToggle(); }}
              className="block max-w-full truncate rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {camp.name}
            </button>
          </h3>
          {cautions.length > 0 && (
            <span className="shrink-0" onClick={(e) => e.stopPropagation()}>
              <StatusDot
                tone="caution"
                label={cautionLabel(cautions[0], camp)}
                hint={cautions.length > 1 ? cautions.map((kind) => cautionLabel(kind, camp)).join(' · ') : undefined}
              />
            </span>
          )}
        </div>
        <span className="truncate tabular-nums text-slate-500" title={period}>{shortPeriod(period, { withYear: camp.isActive === false })}</span>
        {bar}
        <span className="truncate whitespace-nowrap tabular-nums" title={progress?.message}>
          {progress ? progress.message : isCollapsed ? '정산완료' : stage.status ? (
            <>
              <span className={stage.action === 'confirm' || camp.invoiceReply ? 'font-semibold text-status-caution-text' : undefined}>
                {stage.status.label} {stage.status.count.toLocaleString()}
              </span>
              {delayTotal > 0 && (
                <span className="ml-1.5 font-semibold text-destructive" title={delays.map((d) => `${d.label} 지연 ${d.count}건`).join(' · ')}>
                  지연 {delayTotal.toLocaleString()}
                </span>
              )}
            </>
          ) : '—'}
        </span>
        <span>
          {stage.action && (
            <button
              type="button"
              // disabled 대신 aria-disabled — 누른 버튼이 disabled 가 되면 포커스가 body 로 튕긴다.
              aria-disabled={isActionBusy}
              aria-label={`${camp.name} ${ACTION_LABELS[stage.action]}`}
              onClick={(e) => { e.stopPropagation(); if (!isActionBusy && stage.action) onAction(stage.action); }}
              className="flex h-8 w-full items-center justify-center rounded-lg border border-primary/30 bg-card shadow-key active:shadow-key-pressed text-xs font-semibold text-primary transition-colors hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            >
              {isActionBusy ? <RefreshCw className="size-3.5 animate-spin" aria-hidden="true" /> : ACTION_LABELS[stage.action]}
            </button>
          )}
        </span>
        {isLoading
          ? <RefreshCw className="size-4 animate-spin text-slate-500" aria-hidden="true" />
          : <ChevronDown className={cn('size-4 text-slate-500 transition-transform', isOpen && 'rotate-180')} aria-hidden="true" />}
      </div>
      {error && <p className="px-5 pb-3 text-xs text-destructive">{error} 다시 누르면 재시도합니다.</p>}
    </div>
  );
}

function Bar({ label, text, children }: { label: string; text: string; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2.5" title={label}>
      <span role="img" aria-label={label} className="flex h-2.5 min-w-0 flex-1 divide-x divide-white overflow-hidden rounded-full bg-slate-100">
        {children}
      </span>
      <span className="w-12 shrink-0 text-right tabular-nums text-slate-500" aria-hidden="true">{text}</span>
    </span>
  );
}
