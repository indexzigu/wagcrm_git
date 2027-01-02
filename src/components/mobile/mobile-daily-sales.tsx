"use client";

import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { CARD_LIST, CampaignCard, CampaignPhoto, CampaignTags, Manwon, manwonText, sellerWithRound } from "./mobile-campaign-parts";
import { PHONE_FOCUS, PhoneEmpty } from "./mobile-cash-flow-parts";
import { HERO_LABEL, HERO_NUMBER } from "./mobile-top-bar";
import type { MobilePipelineEntity } from "./mobile-pipeline-view";
import type { CampaignRow } from "@/lib/crm-types";
import type { PulseDaily } from "@/lib/mobile-pulse-data";
import { cn } from "@/lib/utils";

/** 막대 수 상한. 더 많으면 손가락으로 하루를 고르기 어렵다. 그 앞 날짜의 매출도 누적에는 들어간다. */
const MAX_BARS = 21;
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

function addDays(ymd: string, amount: number): string {
  const date = new Date(`${ymd}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

const shortDate = (ymd: string) => `${Number(ymd.slice(5, 7))}.${Number(ymd.slice(8, 10))}`;
const longDate = (ymd: string) => `${shortDate(ymd)} ${WEEKDAYS[new Date(`${ymd}T00:00:00Z`).getUTCDay()]}`;

export type DailySalesRow = {
  entity: MobilePipelineEntity;
  /** 날짜별 매출. null = 주문이 연결되지 않아 알 수 없다(0원이 아니다). */
  byDate: Map<string, number> | null;
  /** 조합 멤버 중 일부의 매출을 모른다. 누적이 조합 전체가 아니다. */
  partial: boolean;
};

/** 화면 한 줄(캠페인 또는 조합)마다 멤버의 일별 매출을 더한다. */
export function buildDailySales(entities: MobilePipelineEntity[], daily: PulseDaily): DailySalesRow[] {
  const byCampaign = new Map(daily.campaigns.map((entry) => [entry.campaignId, entry.days]));
  return entities.map((entity) => {
    if (!entity.memberIds.some((id) => byCampaign.has(id))) return { entity, byDate: null, partial: false };
    const byDate = new Map<string, number>();
    for (const [date, revenue] of entity.memberIds.flatMap((id) => byCampaign.get(id) ?? [])) {
      byDate.set(date, (byDate.get(date) ?? 0) + revenue);
    }
    return { entity, byDate, partial: entity.memberIds.some((id) => !byCampaign.has(id)) };
  });
}

/** 막대로 그릴 날짜. 가장 이른 판매 시작일(또는 최근 21일)부터 오늘까지. */
export function dailyBars(rows: DailySalesRow[], today: string): { date: string; total: number }[] {
  const starts = rows
    .filter((row) => row.byDate)
    .flatMap((row) => [row.entity.displayRow.startDate.slice(0, 10), ...row.byDate!.keys()]);
  const floor = addDays(today, 1 - MAX_BARS);
  const earliest = starts.reduce((min, date) => (date < min ? date : min), today);
  const bars: { date: string; total: number }[] = [];
  for (let date = earliest < floor ? floor : earliest; date <= today; date = addDays(date, 1)) {
    bars.push({ date, total: rows.reduce((sum, row) => sum + (row.byDate?.get(date) ?? 0), 0) });
  }
  return bars;
}

const cumulativeTo = (row: DailySalesRow, date: string) =>
  [...(row.byDate ?? [])].reduce((sum, [day, revenue]) => (day <= date ? sum + revenue : sum), 0);

/** 고른 날의 상태. 머리(금액)와 목록과 날짜 막대가 함께 쓴다. */
export function useDailySales(entities: MobilePipelineEntity[], daily: PulseDaily | undefined) {
  const [picked, setPicked] = useState<string | null>(null);
  return useMemo(() => {
    if (!daily) return null;
    const rows = buildDailySales(entities, daily);
    const bars = dailyBars(rows, daily.today);
    // 자정이 지나 고른 날이 범위를 벗어나면 오늘로 돌아간다.
    const date = bars.some((bar) => bar.date === picked) ? picked! : daily.today;
    return {
      rows,
      bars,
      date,
      isToday: date === daily.today,
      truncated: daily.truncated,
      total: bars.find((bar) => bar.date === date)?.total ?? 0,
      cumulative: rows.reduce((sum, row) => sum + cumulativeTo(row, date), 0),
      hasSales: rows.some((row) => row.byDate),
      pick: setPicked,
    };
  }, [daily, entities, picked]);
}

export type DailySales = NonNullable<ReturnType<typeof useDailySales>>;

export function DailySalesSummary({ sales, searching }: { sales: DailySales; searching: boolean }) {
  return (
    <div className="phone-card px-5 py-3.5">
      <span className={HERO_LABEL}>{searching && "찾은 캠페인 · "}{sales.isToday ? "오늘 판매" : `${longDate(sales.date)} 판매`}</span>
      <span className="flex items-end justify-between gap-3">
        <Manwon amount={sales.total} className={HERO_NUMBER} />
        <span className="pb-1 text-[13px] tabular-nums text-slate-600">
          {sales.truncated ? "최근 90일 누적 " : "누적 "}
          <b className="font-semibold text-foreground">{manwonText(sales.cumulative)}</b>
        </span>
      </span>
    </div>
  );
}

/** 고른 날에 많이 판 순서. 막대 길이는 1위 대비다. */
export function DailySalesRanking({ sales, searching, onOpen }: { sales: DailySales; searching: boolean; onOpen: (campaign: CampaignRow) => void }) {
  const ranked = sales.rows
    .filter((row) => row.byDate)
    .map((row) => ({ row, amount: row.byDate!.get(sales.date) ?? 0, total: cumulativeTo(row, sales.date) }))
    // 아직 시작하지 않은 날에는 그 캠페인이 없다. 판매 중인데 0원인 날은 남긴다.
    .filter(({ row, total }) => sales.isToday || total > 0 || row.entity.displayRow.startDate.slice(0, 10) <= sales.date)
    .sort((a, b) => b.amount - a.amount || b.total - a.total);
  const unlinked = sales.rows.filter((row) => !row.byDate);
  const top = ranked[0]?.amount ?? 0;
  if (ranked.length + unlinked.length === 0) return <PhoneEmpty>{searching ? "찾는 캠페인이 없습니다." : "판매중인 캠페인이 없습니다."}</PhoneEmpty>;
  return (
    <ul className={CARD_LIST}>
      {ranked.map(({ row: { entity, partial }, amount, total }) => (
        <CampaignCard
          key={entity.key}
          photo={<CampaignPhoto row={entity.representative} />}
          value={<Manwon amount={amount} />}
          name={entity.representative.dealName}
          extra={entity.memberCount - 1}
          seller={sellerWithRound(entity.representative)}
          tags={<CampaignTags campaign={entity.displayRow} isGroup={entity.kind === "group"} />}
          right={
            <>
              <Manwon amount={total} className="block text-sm leading-5 text-slate-700" />
              <span className="block text-xs text-slate-600">
                {sales.truncated ? "90일 누적" : "누적"}
                {partial && " (일부)"}
              </span>
            </>
          }
          below={
            <span aria-hidden className="ml-[70px] mt-2 block h-1 overflow-hidden rounded-full bg-slate-100">
              <span
                className="block h-full rounded-full bg-foreground transition-[width] duration-200 motion-reduce:transition-none"
                style={{ width: top > 0 ? `${(amount / top) * 100}%` : 0 }}
              />
            </span>
          }
          onOpen={() => onOpen(entity.representative)}
        />
      ))}
      {unlinked.map(({ entity }) => (
        <CampaignCard
          key={entity.key}
          photo={<CampaignPhoto row={entity.representative} />}
          name={entity.representative.dealName}
          extra={entity.memberCount - 1}
          seller={sellerWithRound(entity.representative)}
          tags={<CampaignTags campaign={entity.displayRow} isGroup={entity.kind === "group"} />}
          right={<span className="text-[13px] text-slate-600">하루 매출 모름</span>}
          onOpen={() => onOpen(entity.representative)}
        />
      ))}
    </ul>
  );
}

/**
 * 화면 아래 날짜 막대. 누르거나 옆으로 밀어 날짜를 고른다.
 * 막대 하나는 손가락보다 좁아서 막대마다 버튼을 두지 않고 띠 전체가 하나의 슬라이더다.
 * 탭 바 위에 떠 있다가, 탭 바가 스크롤로 숨으면 그 자리로 내려온다(`data-phone-nav-hidden` 은 탭 바가 켠다).
 */
export function DailySalesStrip({ sales }: { sales: DailySales }) {
  const track = useRef<HTMLDivElement>(null);
  const { bars, date, pick } = sales;
  const index = bars.findIndex((bar) => bar.date === date);
  const max = Math.max(...bars.map((bar) => bar.total), 1);
  const choose = (next: number) => pick(bars[Math.min(bars.length - 1, Math.max(0, next))].date);
  const chooseAt = (event: PointerEvent) => {
    const box = track.current!.getBoundingClientRect();
    if (box.width > 0) choose(Math.floor(((event.clientX - box.left) / box.width) * bars.length));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const next = { ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1, Home: 0, End: bars.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    choose(next);
  };
  return (
    <div className="phone-card fixed inset-x-5 bottom-[calc(env(safe-area-inset-bottom,0px)+5.25rem)] z-30 px-4 pb-1 pt-2.5 shadow-phone-float transition-[translate] duration-[320ms] ease-[cubic-bezier(0.32,0.72,0,1)] in-data-phone-nav-hidden:translate-y-[4.5rem] motion-reduce:transition-none">
      <div
        ref={track}
        role="slider"
        tabIndex={0}
        aria-label="날짜"
        aria-valuemin={0}
        aria-valuemax={bars.length - 1}
        aria-valuenow={index}
        aria-valuetext={`${sales.isToday ? "오늘" : longDate(date)} ${manwonText(sales.total)}`}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture?.(event.pointerId);
          chooseAt(event);
        }}
        onPointerMove={(event) => event.buttons > 0 && chooseAt(event)}
        className={cn("flex h-[68px] touch-pan-y select-none", PHONE_FOCUS)}
      >
        {bars.map((bar, i) => {
          const selected = i === index;
          const labelled = selected || (i % 7 === 0 && Math.abs(i - index) > 2);
          return (
            <span key={bar.date} className="flex min-w-0 flex-1 flex-col justify-end px-px">
              <span
                className={cn("mx-auto block w-full max-w-8 rounded-t-md", selected ? "bg-foreground" : "bg-slate-400")}
                style={{ height: Math.max(2, (bar.total / max) * 46) }}
              />
              <span className={cn("h-5 text-center text-[11px] leading-5 tabular-nums", selected ? "font-bold text-foreground" : "text-slate-600")}>
                <span className="relative left-1/2 inline-block -translate-x-1/2 whitespace-nowrap">
                  {labelled ? (i === bars.length - 1 ? "오늘" : shortDate(bar.date)) : ""}
                </span>
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
