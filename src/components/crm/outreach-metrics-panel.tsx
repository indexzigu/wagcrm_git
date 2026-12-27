"use client";

// 영업 관리 지표 패널 — 「오늘 할 일」 줄의 「지표 보기」로 펼친다(오너 승인 2026-12-28, 시안 2번).
// 종전 카드 6장은 칸반보다 먼저 화면을 차지해 오늘 할 일을 아래로 밀었다. 이제 기본은 접힘이다.
//
// 색: 전체/최근 30일, 전환율 높음/낮음 모두 hue 를 받지 않는다 — 창은 범주이고(P8 §4), 높고 낮음은
// 목록의 순서와 숫자가 이미 말한다. 「낮은 쪽」 빨강은 오너가 유지로 확인한 색이었지만(2026-10-21), 그 색이
// 붙던 「낮은」 목록 자체가 위 승인으로 하나의 목록에 합쳐지며 함께 없어졌다.

import { useCallback, useId, useMemo, useSyncExternalStore } from "react";
import {
  computeOutreachMetrics,
  MIN_FINISHED_FOR_RANKING,
  splitRanking,
  type ConversionCount,
  type OutreachMetricsTask,
  type RankedConversion,
} from "@/lib/outreach-metrics";

const OPEN_STORAGE_KEY = "crm_outreach_metrics_open";
const OPEN_CHANGE_EVENT = "crm_outreach_metrics_open_change";

function subscribeOpen(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(OPEN_CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(OPEN_CHANGE_EVENT, callback);
  };
}

/** 펼침 상태(브라우저에 기억). 서버와 첫 화면은 항상 접힘이라 하이드레이션이 어긋나지 않는다. */
export function useOutreachMetricsOpen(): { open: boolean; toggle: () => void } {
  const open = useSyncExternalStore(
    subscribeOpen,
    () => window.localStorage.getItem(OPEN_STORAGE_KEY) === "true",
    () => false,
  );
  const toggle = useCallback(() => {
    window.localStorage.setItem(OPEN_STORAGE_KEY, String(!open));
    window.dispatchEvent(new Event(OPEN_CHANGE_EVENT));
  }, [open]);
  return { open, toggle };
}

const NOT_ENOUGH = "자료 부족";

function rateText({ converted, finished }: ConversionCount): string {
  if (finished === 0) return NOT_ENOUGH;
  return `${((converted / finished) * 100).toFixed(0)}% (${finished}건 중 ${converted}건)`;
}

function daysText(days: number | null): string {
  return days === null ? NOT_ENOUGH : `평균 ${days.toFixed(0)}일`;
}

function WindowCell({ title, overall, recent }: { title: string; overall: string; recent: string }) {
  return (
    <div className="min-w-0 bg-card px-4 py-3">
      <h2 className="mb-2 font-semibold text-foreground">{title}</h2>
      <dl className="space-y-1.5">
        {[
          { label: "전체", value: overall },
          { label: "최근 30일", value: recent },
        ].map(({ label, value }) => (
          <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-3 whitespace-nowrap">
            <dt className="text-slate-600">{label}</dt>
            <dd
              className={
                value === NOT_ENOUGH ? "text-muted-foreground" : "font-semibold tabular-nums text-foreground"
              }
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function RankingCell({ title, ranked }: { title: string; ranked: RankedConversion[] }) {
  const titleId = useId();
  const { head, omitted, tail } = splitRanking(ranked);
  const row = (item: RankedConversion) => (
    <li key={item.key} className="flex items-baseline justify-between gap-3">
      <span className="min-w-0 truncate text-slate-600" title={item.name}>
        {item.name}
      </span>
      <span className="shrink-0 font-semibold tabular-nums text-foreground">{rateText(item)}</span>
    </li>
  );
  return (
    <div className="min-w-0 bg-card px-4 py-3">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
        <h2 id={titleId} className="font-semibold text-foreground">
          {title}
        </h2>
        <span className="text-muted-foreground">끝난 건 {MIN_FINISHED_FOR_RANKING}건 이상</span>
      </div>
      {ranked.length === 0 ? (
        <p className="text-muted-foreground">아직 비교할 만큼 끝난 건이 없습니다</p>
      ) : (
        <ul aria-labelledby={titleId} className="space-y-1.5">
          {head.map(row)}
          {omitted > 0 ? <li className="text-muted-foreground">가운데 {omitted}개 생략</li> : null}
          {tail.map(row)}
        </ul>
      )}
    </div>
  );
}

export function OutreachMetricsPanel({ tasks, nowMs }: { tasks: readonly OutreachMetricsTask[]; nowMs: number }) {
  const metrics = useMemo(() => computeOutreachMetrics(tasks, new Date(nowMs)), [tasks, nowMs]);
  return (
    // 칸 사이 선은 테두리 카드를 겹치지 않고 1px 틈으로 낸다.
    <div
      role="group"
      aria-label="영업 지표"
      className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-border bg-border text-xs shadow-soft-sm sm:grid-cols-2 xl:grid-cols-[2fr_2fr_3fr_3fr]"
    >
      <WindowCell title="전환율" overall={rateText(metrics.overall)} recent={rateText(metrics.recent)} />
      <WindowCell
        title="제안에서 전환까지"
        overall={daysText(metrics.overallDays)}
        recent={daysText(metrics.recentDays)}
      />
      <RankingCell title="판매 조건별 전환율" ranked={metrics.deals} />
      <RankingCell title="셀러별 전환율" ranked={metrics.sellers} />
    </div>
  );
}
