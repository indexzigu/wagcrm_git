import { formatCurrency } from "@/lib/format";
import { MONEY_TERMS } from "@/lib/ui-glossary";
import { cn } from "@/lib/utils";

export type MoneySummaryItem = {
  key: string;
  /** 돈 이름은 `MONEY_TERMS` label, 상태 낱말은 붙여 쓴 한 낱말(「입금대기」). */
  label: string;
  /** null = 아직 불러오지 않음 → 「—」. */
  value: number | null;
  /** 0 보다 크면 오너가 처리할 돈이다(「지급대기」) — 그때만 빨간 숫자로 보인다. */
  actionable?: boolean;
};

/**
 * 돈 흐름 네 칸 — 총거래액 · 수수료매출 · 셀러지급액 · 매출총이익. 정산 관리와 판매 관리가
 * **같은 네 칸·같은 순서**를 쓰도록(오너 결정) 칸 구성은 여기 한 곳이 정한다.
 */
export function moneyFlowGroup(values: {
  grossMerchandise: number | null;
  commissionRevenue: number | null;
  sellerPayout: number | null;
  grossProfit: number | null;
}): MoneySummaryItem[] {
  return [
    { key: "grossMerchandise", label: MONEY_TERMS.grossMerchandise.label, value: values.grossMerchandise },
    { key: "commissionRevenue", label: MONEY_TERMS.commissionRevenue.label, value: values.commissionRevenue },
    { key: "sellerPayout", label: MONEY_TERMS.sellerPayout.label, value: values.sellerPayout },
    { key: "grossProfit", label: MONEY_TERMS.grossProfit.label, value: values.grossProfit },
  ];
}

/** 자금 일정의 누르는 요약띠 틀. 숫자를 크게 보이는 아래 `FigureStrip` 과 따로 쓴다. */
export const MONEY_STRIP_CLASS =
  "flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-panel-edge bg-card px-4 py-2.5 text-xs text-muted-foreground shadow-soft-sm";

export type Figure = { key: string; label: string; value: string; urgent?: boolean };

/**
 * 화면 맨 위 핵심 숫자 — 작은 이름 아래 큰 값(오너 승인 2027-01-02, 「토스 PC처럼」). 아이콘은 두지 않는다.
 * 합계는 판정이 아니라 사실이라 무채색이고(P8 색 사용 원칙 §2), 처리할 돈이 남은 칸만 빨갛다.
 */
export function FigureStrip({
  label,
  groups,
  className,
}: {
  label: string;
  groups: ReadonlyArray<ReadonlyArray<Figure>>;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex flex-wrap gap-y-3 rounded-2xl border border-panel-edge bg-card px-5 py-3 shadow-soft-sm",
        className,
      )}
    >
      {groups.map((group, groupIndex) => (
        <dl
          key={group.map((item) => item.key).join("|")}
          style={{ flexGrow: group.length }}
          className={cn("flex flex-wrap gap-x-6 gap-y-3", groupIndex > 0 && "ml-5 border-l border-border pl-5")}
        >
          {group.map((item) => (
            <div key={item.key} className="min-w-fit flex-1">
              <dt data-slot="figure-label" className="text-xs leading-4 text-muted-foreground">
                {item.label}
              </dt>
              <dd
                className={cn(
                  "whitespace-nowrap text-xl font-bold leading-7 tracking-tight tabular-nums",
                  item.urgent ? "text-status-urgent-text" : "text-foreground",
                )}
              >
                {item.value}
              </dd>
            </div>
          ))}
        </dl>
      ))}
    </div>
  );
}

/** 금액 요약띠 — 정산 관리·판매 관리 공용. */
export function MoneySummaryStrip({
  groups,
  className,
}: {
  groups: ReadonlyArray<ReadonlyArray<MoneySummaryItem>>;
  className?: string;
}) {
  return (
    <FigureStrip
      label="금액 요약"
      className={className}
      groups={groups.map((group) =>
        group.map(({ key, label, value, actionable }) => ({
          key,
          label,
          value: value == null ? "—" : `${formatCurrency(value)}원`,
          urgent: Boolean(actionable && value),
        })),
      )}
    />
  );
}
