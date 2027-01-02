import { cn } from "@/lib/utils";

const short = (ymd: string) => `${Number(ymd.slice(5, 7))}.${Number(ymd.slice(8, 10))}`;
const dayNumber = (ymd: string) => Date.parse(`${ymd.slice(0, 10)}T00:00:00Z`) / 86_400_000;

/** 판매 기간 중 그 날까지 지난 비율(0~1). 첫날도 하루로 센다. */
export function periodProgress(startDate: string, endDate: string, onYmd: string): number {
  const start = dayNumber(startDate);
  const days = Math.max(1, dayNumber(endDate) - start + 1);
  return Math.min(1, Math.max(0, (dayNumber(onYmd) - start + 1) / days));
}

/** 기간 막대(오너가 고른 모양). 양 끝이 시작일과 마감일이고, 채워진 만큼 지났다. */
export function MobilePeriodBar({ startDate, endDate, onYmd, className }: { startDate: string; endDate: string; onYmd: string; className?: string }) {
  const progress = periodProgress(startDate, endDate, onYmd);
  return (
    <span className={cn("block", className)}>
      <span aria-hidden className="block h-1 overflow-hidden rounded-full bg-slate-200">
        <span className="block h-full rounded-full bg-foreground" style={{ width: `${progress * 100}%` }} />
      </span>
      <span className="mt-0.5 flex justify-between text-xs leading-4 tabular-nums text-slate-600">
        <span>{short(startDate)}</span>
        <span className="sr-only">부터</span>
        <span>{short(endDate)}</span>
      </span>
    </span>
  );
}
