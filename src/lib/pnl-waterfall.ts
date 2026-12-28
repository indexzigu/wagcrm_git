import type { PnlReportData } from "@/lib/pnl-report";

/**
 * 손익 리포트 「수수료매출 → 남는 돈」 그림의 자리 계산(순수 함수).
 *
 * 금액은 전부 `report.totals` 값 그대로 나간다 — 여기서 새로 정하는 것은 막대의 위치·폭과
 * 「항목 합계와의 차이」 줄을 보일지 여부뿐이다. 손익 산식은 `pnl-report.ts` 가 소유한다.
 *
 * 「항목 합계와의 차이」가 필요한 까닭: `pnl-report.ts` 는 캠페인에 저장된 영업이익이 있으면 그 값을
 * 쓰고 비용 칸은 따로 더한다. 저장값이 항목과 어긋난 캠페인이 섞이면 수수료매출에서 항목을 뺀 자리와
 * 영업이익이 만나지 않는다. 그 틈을 숨기면 막대가 거짓말을 하므로 줄로 드러낸다.
 */

export type PnlTotals = PnlReportData["totals"];

export type PnlWaterfallKey =
  | "commissionRevenue"
  | "sellerPayout"
  | "deductedTax"
  | "campaignExpense"
  | "gap"
  | "preTax"
  | "incomeTax"
  | "afterTax";

export type PnlWaterfallRow = {
  key: PnlWaterfallKey;
  label: string;
  /** total = 0 에서 시작하는 막대 · deduction = 앞 줄이 끝난 자리에서 이어지는 막대 · gap = 저장값 차이. */
  kind: "total" | "deduction" | "gap";
  /** 화면에 적는 값. 빠지는 항목은 음수다(되돌려 받은 비용이면 양수). */
  amount: number;
  /** 수수료매출 대비 크기(0~1 배수, 합계 줄은 부호 유지). 수수료매출이 0 이하면 null. */
  share: number | null;
  /** 막대가 시작하는 금액 자리와 끝나는 금액 자리. */
  from: number;
  to: number;
  leftPct: number;
  widthPct: number;
};

export type PnlWaterfall = {
  rows: PnlWaterfallRow[];
  /** 0원 자리(왼쪽에서 %). 음수로 내려가는 값이 없으면 0. */
  zeroPct: number;
  /** 이름 붙은 네 항목 중 가장 크게 빠지는 것. 빠지는 항목이 없으면 null. */
  biggestDeduction: { label: string; amount: number; share: number | null } | null;
};

/** 항목마다 원 단위 반올림이 따로 일어나 캠페인당 몇 원은 저절로 어긋난다. 그 이하는 줄을 만들지 않는다. */
const ROUNDING_WON_PER_CAMPAIGN = 3;

/** 0 이 아닌 금액이 막대에서 사라지지 않게 하는 최소 폭(트랙 대비 %). */
export const MIN_BAR_PCT = 1;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** `-0` 을 0 으로. 빼는 항목의 부호를 뒤집을 때 0 이 `-0` 이 된다. */
const negate = (value: number) => (value === 0 ? 0 : -value);

/** 표시할 손익이 하나도 없으면 null(빈 상태). 매출이 0 이어도 비용이 있으면 손실이므로 그린다. */
export function buildPnlWaterfall(totals: PnlTotals): PnlWaterfall | null {
  const revenue = totals.commissionRevenue;
  const campaignExpense = totals.operatingExpense + totals.miscExpense;
  const preTax = totals.preTaxOperatingProfit;
  const afterTax = totals.afterTaxOperatingProfit;

  const costs = [
    { key: "sellerPayout", label: "셀러지급액", cost: totals.sellerPayout },
    { key: "deductedTax", label: "공제세액", cost: totals.deductedTax },
    { key: "campaignExpense", label: "운영비+기타", cost: campaignExpense },
  ] as const;
  const incomeTax = { key: "incomeTax", label: "예상 세금", cost: totals.estimatedTotalTax } as const;

  if ([revenue, preTax, afterTax, incomeTax.cost, ...costs.map((c) => c.cost)].every((v) => v === 0)) {
    return null;
  }

  const shareOf = (value: number) => (revenue > 0 ? value / revenue : null);

  const steps: Omit<PnlWaterfallRow, "leftPct" | "widthPct">[] = [
    { key: "commissionRevenue", label: "수수료매출", kind: "total", amount: revenue, share: shareOf(revenue), from: 0, to: revenue },
  ];

  let running = revenue;
  for (const { key, label, cost } of costs) {
    const next = running - cost;
    steps.push({ key, label, kind: "deduction", amount: negate(cost), share: shareOf(Math.abs(cost)), from: running, to: next });
    running = next;
  }

  const gap = running - preTax;
  if (Math.abs(gap) > ROUNDING_WON_PER_CAMPAIGN * Math.max(1, totals.campaignCount)) {
    steps.push({
      key: "gap",
      label: "항목 합계와의 차이",
      kind: "gap",
      amount: negate(gap),
      share: shareOf(Math.abs(gap)),
      from: running,
      to: preTax,
    });
  } else {
    // 반올림 몇 원은 마지막 막대의 끝자리에만 흡수한다. 적는 금액은 바꾸지 않는다.
    steps[steps.length - 1].to = preTax;
  }

  steps.push(
    { key: "preTax", label: "영업이익", kind: "total", amount: preTax, share: shareOf(preTax), from: 0, to: preTax },
    {
      key: incomeTax.key,
      label: incomeTax.label,
      kind: "deduction",
      amount: negate(incomeTax.cost),
      share: shareOf(Math.abs(incomeTax.cost)),
      from: preTax,
      to: afterTax,
    },
    { key: "afterTax", label: "당기순이익(추정)", kind: "total", amount: afterTax, share: shareOf(afterTax), from: 0, to: afterTax },
  );

  const points = steps.flatMap((s) => [s.from, s.to]);
  const min = Math.min(0, ...points);
  const span = Math.max(0, ...points) - min || 1;
  const pct = (value: number) => ((value - min) / span) * 100;

  const rows = steps.map((step) => {
    if (step.amount === 0) return { ...step, leftPct: pct(step.from), widthPct: 0 };
    const start = pct(step.from);
    const end = pct(step.to);
    const widthPct = Math.max(Math.abs(end - start), MIN_BAR_PCT);
    // 최소 폭으로 늘어난 막대도 시작 자리에 붙어 있고, 트랙 밖으로 나가지 않는다.
    const leftPct = clamp(step.to < step.from ? start - widthPct : start, 0, 100 - widthPct);
    return { ...step, leftPct, widthPct };
  });

  const biggest = [...costs, incomeTax].reduce<{ label: string; cost: number } | null>(
    (best, item) => (item.cost > (best?.cost ?? 0) ? item : best),
    null,
  );

  return {
    rows,
    zeroPct: pct(0),
    biggestDeduction: biggest && { label: biggest.label, amount: biggest.cost, share: shareOf(biggest.cost) },
  };
}

/** 1원 단위 전체 금액. 음수는 `−`, `signed` 면 양수에 `+` 를 붙인다. `-0` 은 `0`. */
export function formatWon(value: number, { signed = false }: { signed?: boolean } = {}): string {
  const absolute = Math.round(Math.abs(value));
  if (absolute === 0) return "0";
  const sign = value < 0 ? "−" : signed ? "+" : "";
  return `${sign}${absolute.toLocaleString("ko-KR")}`;
}

/** 비율(1 = 100%)을 정수 %로. 0 은 아닌데 반올림하면 0 이 되는 값은 「1% 미만」. 모르면 「—」. */
export function formatShare(share: number | null): string {
  if (share === null) return "—";
  const rounded = Math.round(Math.abs(share) * 100);
  if (rounded === 0) return share === 0 ? "0%" : "1% 미만";
  return `${share < 0 ? "−" : ""}${rounded.toLocaleString("ko-KR")}%`;
}
