"use client";

import { useId } from "react";

import { FOCUS_RING, TOP_AREA_HEIGHT, dayLabel, shortDay, weekday, won } from "./cash-flow-parts";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { addDays, daysBetween, type CashFlowPlan } from "@/lib/cash-flow-plan";
import { cn } from "@/lib/utils";

const HEIGHT = 146;
const PAD_TOP = 26;
const PAD_BOTTOM = 32;

/** 점을 부드럽게 잇되 실제 값보다 튀어 오르거나 꺼지지 않게 한다(단조 3차 곡선). */
export function smoothLine(points: [number, number][]): string {
  const slopes = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
  const tangents = points.map((_, i) => {
    const [a, b] = [slopes[i - 1], slopes[i]];
    return a == null || b == null || a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return points
    .map(([x, y], i) => {
      if (i === 0) return `M${x} ${y}`;
      const [px, py] = points[i - 1];
      const third = (x - px) / 3;
      return `C${px + third} ${py + tangents[i - 1] * third} ${x - third} ${y - tangents[i] * third} ${x} ${y}`;
    })
    .join(" ");
}

function manwon(value: number): string {
  return `${value < 0 ? "−" : ""}${Math.round(Math.abs(value) / 10_000).toLocaleString("ko-KR")}만`;
}

/** 그 날 오간 돈. 도구설명에 쓴다. 통장에 이미 찍힌 대금은 통장 거래 쪽이 센다(잔액 선과 같다). */
function movesOf(plan: CashFlowPlan, day: string): string {
  const rows = plan.rows.filter((row) => row.placed === day && row.seenInBank == null);
  const total = (direction: "in" | "out") =>
    rows.reduce((sum, row) => (row.direction === direction ? sum + (row.amount ?? 0) : sum), 0);
  const [deposit, payout] = [total("in"), total("out")];
  const unknown = rows.filter((row) => row.amount == null).length;
  const others = plan.others.reduce((sum, move) => (move.date === day ? sum + move.amount : sum), 0);
  return [
    deposit && `입금 ${won(deposit)}`,
    payout && `지급 ${won(payout)}`,
    unknown && `금액 미정 ${unknown}`,
    others && `캠페인 외 ${won(others)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** 날짜별 하루 끝 잔액. 지난 날은 회색, 앞날은 주색, 0 아래는 경고색이다. */
export function CashFlowGraph({
  plan,
  today,
  selected,
  onSelect,
}: {
  plan: CashFlowPlan;
  today: string;
  selected: string | null;
  onSelect: (day: string | null) => void;
}) {
  const id = useId();
  const { from, to } = plan.range;
  const days = Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i));
  const values = days.map((day) => plan.balances[day] ?? 0);
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const yOf = (value: number) => PAD_TOP + ((max - value) / (max - min)) * (HEIGHT - PAD_TOP - PAD_BOTTOM);
  const xOf = (index: number) => ((index + 0.5) / days.length) * 1000;
  const points = values.map((value, i): [number, number] => [xOf(i), yOf(value)]);
  const zero = yOf(0);
  const todayAt = days.indexOf(today);
  const todayX = xOf(todayAt);
  const lowestAt = plan.lowest ? days.indexOf(plan.lowest.date) : -1;
  const line = smoothLine(points);
  const area = `${line} L${points.at(-1)![0]} ${zero} L${points[0][0]} ${zero} Z`;
  const layers = [
    { key: "past", x: 0, width: todayX, y: 0, height: zero, tone: "text-slate-400" },
    { key: "future", x: todayX, width: 1000 - todayX, y: 0, height: zero, tone: "text-primary" },
    { key: "below", x: 0, width: 1000, y: zero, height: HEIGHT - zero, tone: "text-status-urgent" },
  ];
  const dot = (index: number, tone: string) => (
    <span
      aria-hidden
      className={cn("pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-card", tone)}
      style={{ left: `${points[index][0] / 10}%`, top: points[index][1] }}
    />
  );

  return (
    <div role="group" aria-label="날짜별 잔액" className={cn(TOP_AREA_HEIGHT, "relative")}>
      <svg aria-hidden viewBox={`0 0 1000 ${HEIGHT}`} preserveAspectRatio="none" className="block h-[146px] w-full">
        {layers.map(({ key, x, width, y, height, tone }) => (
          <g key={key} className={tone}>
            <clipPath id={`${id}-${key}`}>
              <rect x={x} width={width} y={y} height={height} />
            </clipPath>
            <linearGradient id={`${id}-${key}-fill`} x1="0" y1={key === "below" ? 1 : 0} x2="0" y2={key === "below" ? 0 : 1}>
              <stop offset="0" stopColor="currentColor" stopOpacity={0.16} />
              <stop offset="1" stopColor="currentColor" stopOpacity={key === "below" ? 0.16 : 0.02} />
            </linearGradient>
            <g clipPath={`url(#${id}-${key})`}>
              <path d={area} fill={`url(#${id}-${key}-fill)`} />
              <path d={line} fill="none" stroke="currentColor" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            </g>
          </g>
        ))}
        <line x1={0} x2={1000} y1={zero} y2={zero} className="stroke-slate-300" vectorEffect="non-scaling-stroke" />
      </svg>
      {todayAt >= 0 && dot(todayAt, values[todayAt] < 0 ? "border-status-urgent" : "border-primary")}
      {lowestAt >= 0 && lowestAt !== todayAt && dot(lowestAt, values[lowestAt] < 0 ? "border-status-urgent" : "border-primary")}
      {lowestAt >= 0 && (
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute -translate-x-1/2 text-xs font-bold tabular-nums",
            values[lowestAt] < 0 ? "text-status-urgent-text" : "text-foreground",
          )}
          style={{ left: `${points[lowestAt][0] / 10}%`, top: points[lowestAt][1] + 7 }}
        >
          {manwon(values[lowestAt])}
        </span>
      )}
      {days.map((day, i) => {
        const moves = movesOf(plan, day);
        const isToday = day === today;
        const tick = isToday ? "오늘" : weekday(day) === "월" && Math.abs(daysBetween(today, day)) > 2 ? shortDay(day) : "";
        return (
          <Tooltip key={day}>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-pressed={selected === day}
                aria-label={`${dayLabel(day)} 잔액 ${won(values[i])}원${moves && `, ${moves}`}`}
                onClick={() => onSelect(selected === day ? null : day)}
                className={cn("group absolute inset-y-0 rounded", FOCUS_RING, selected === day && "bg-primary/10")}
                style={{ left: `${(i / days.length) * 100}%`, width: `${100 / days.length}%` }}
              >
                <span
                  aria-hidden
                  className="absolute bottom-[22px] left-1/2 top-3.5 w-px bg-primary opacity-0 group-hover:opacity-45 group-focus-visible:opacity-45"
                />
                {tick && (
                  <span
                    aria-hidden
                    className={cn(
                      "absolute bottom-0 left-1/2 -translate-x-1/2 whitespace-nowrap text-xs tabular-nums",
                      isToday ? "font-bold text-primary" : "text-muted-foreground",
                    )}
                  >
                    {tick}
                  </span>
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent className="flex-col items-start gap-0.5 tabular-nums">
              <span>{dayLabel(day)}</span>
              <strong className="text-sm">{won(values[i])}원</strong>
              {moves && <span>{moves}</span>}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
