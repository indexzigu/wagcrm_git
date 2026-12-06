/**
 * Uploaded brand order lines → the same sales shape Naver campaigns produce
 * (`CampaignDailyPoint` / `CampaignItemSales` / `PulseTotals`), so the content×order timeline
 * and the sales sheet render them unchanged. Excluded (returned/cancelled) lines are skipped.
 * Vocabulary (P7): orders = distinct orderKey, quantity = sum, revenue = amount sum.
 */
import type { CampaignDailyPoint, CampaignItemSales } from "@/lib/order-converter/daily-aggregate";
import type { PulseTotals } from "@/lib/mobile-pulse-data";
import { kstDateKey } from "./parse-order-sheet";

export type ExternalOrderLineLike = {
  orderKey: string;
  orderedAt: Date;
  optionLabel: string;
  quantity: number;
  amount: number | null;
  excluded: boolean;
};

export type ExternalOrderAggregate = {
  cumulative: PulseTotals;
  today: PulseTotals;
  daily: CampaignDailyPoint[];
  items: CampaignItemSales[];
};

function totals(lines: ExternalOrderLineLike[]): PulseTotals {
  return {
    orders: new Set(lines.map((l) => l.orderKey)).size,
    quantity: lines.reduce((sum, l) => sum + l.quantity, 0),
    revenue: lines.reduce((sum, l) => sum + (l.amount ?? 0), 0),
  };
}

function groupBy<K>(lines: ExternalOrderLineLike[], keyOf: (l: ExternalOrderLineLike) => K): Map<K, ExternalOrderLineLike[]> {
  const map = new Map<K, ExternalOrderLineLike[]>();
  for (const line of lines) {
    const key = keyOf(line);
    const bucket = map.get(key);
    if (bucket) bucket.push(line);
    else map.set(key, [line]);
  }
  return map;
}

export function aggregateExternalOrderLines(lines: ExternalOrderLineLike[], now: Date): ExternalOrderAggregate {
  const valid = lines.filter((l) => !l.excluded);
  const todayKey = kstDateKey(now);
  const daily = [...groupBy(valid, (l) => kstDateKey(l.orderedAt))]
    .map(([date, bucket]) => {
      const t = totals(bucket);
      return { date, orders: t.orders, revenue: t.revenue };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  const items = [...groupBy(valid, (l) => l.optionLabel)]
    .map(([name, bucket]) => ({ name, ...totals(bucket) }))
    .sort((a, b) => b.revenue - a.revenue || b.quantity - a.quantity);
  return {
    cumulative: totals(valid),
    today: totals(valid.filter((l) => kstDateKey(l.orderedAt) === todayKey)),
    daily,
    items,
  };
}
