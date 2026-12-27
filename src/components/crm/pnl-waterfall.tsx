"use client";

import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { PnlReportData } from "@/lib/pnl-report";
import {
  buildPnlWaterfall,
  formatShare,
  formatWon,
  type PnlWaterfall,
  type PnlWaterfallKey,
  type PnlWaterfallRow,
} from "@/lib/pnl-waterfall";
import {
  PROFIT_TONE_FILL,
  PROFIT_TONE_TEXT,
  PROFIT_TONE_TEXT_DENSE,
  resolveProfitTone,
} from "@/lib/profit-tone";
import { cn } from "@/lib/utils";

/**
 * 손익 리포트 위쪽 — 수수료매출이 어디로 빠지고 얼마가 남는지 한 장으로 읽는다.
 *
 * 오너 승인 2026-12-28(시안 4): 지표 카드 8개·「수익 구성 · 이익률」·「수익 브릿지」가 같은 금액을
 * 세 번 보여 주던 것을 이 카드 하나로 합쳤다. 카드에 상시로 적혀 있던 항목 설명은 이름에 마우스를
 * 올리거나 키보드로 옮겨 가면 열린다.
 *
 * 금액은 `report.totals` 그대로다. 막대 자리만 `pnl-waterfall.ts` 가 정한다.
 */

type PnlWaterfallCardProps = {
  totals: PnlReportData["totals"];
  /** 예상 유효세율(%). */
  effectiveTaxRate: number;
};

/** 이름에 붙는 설명. 포커스로도 열려야 하므로 버튼이다(점선 밑줄 = 설명이 있다는 표시, 앱 공통 모양). */
function HintLabel({ hint, children }: { hint: string; children: ReactNode }) {
  return (
    <Tooltip>
      {/* 터치는 누르는 순간 포커스로 열린 뒤 이어지는 click 이 곧바로 닫는다 — 그 닫기만 막는다. */}
      <TooltipTrigger asChild onClick={(event) => event.preventDefault()}>
        <button
          type="button"
          className="min-h-6 cursor-help rounded-sm underline decoration-slate-400 decoration-dotted underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" align="start" className="break-keep leading-relaxed">
        {hint}
      </TooltipContent>
    </Tooltip>
  );
}

function hintsOf(
  totals: PnlWaterfallCardProps["totals"],
  effectiveTaxRate: number,
): Record<PnlWaterfallKey, string> {
  return {
    commissionRevenue: "브랜드/채널에서 확보한 수수료매출",
    sellerPayout: "셀러 수수료와 지급 비용",
    deductedTax:
      "수수료매출에 든 부가세(납부 예정). 개인 셀러 원천세는 셀러 몫이라 손익에 넣지 않습니다",
    campaignExpense: "택배비, 보정비, 기타 조정 비용",
    gap: "저장된 영업이익이 항목을 더하고 뺀 값과 다른 캠페인이 있습니다. 금액은 저장된 그대로 보여 줍니다.",
    preTax: "캠페인 비용과 공제세액 반영 후",
    incomeTax: `예상 소득세+지방세. 예상 유효세율 ${Math.round(effectiveTaxRate * 10) / 10}%`,
    afterTax: `예상 세금 ${formatWon(totals.estimatedTotalTax)}원 차감`,
  };
}

/**
 * 막대 색. 빠지는 항목은 좋고 나쁨이 없는 **범주**라 무채색만 받는다(P8 §4 — 심각도·달성색 금지).
 * 결론 두 줄은 판정 축이다: 적자면 profit-tone 적자색, 흑자면 당기순이익은 profit-tone 흑자색,
 * 영업이익은 바로 아래 「월별 순이익 흐름」의 영업이익 막대와 같은 색(같은 값 = 같은 색).
 */
function barColor(row: PnlWaterfallRow): string {
  if (row.key === "commissionRevenue") return "var(--chart-5)";
  if (row.kind !== "total") return "var(--color-slate-300)";
  const tone = resolveProfitTone(row.amount) ?? "profit";
  if (tone === "loss" || row.key === "afterTax") return PROFIT_TONE_FILL[tone];
  return "var(--chart-2)";
}

/**
 * 한 줄 = 이름 · 막대 · 금액 · 수수료매출 대비.
 *
 * 빠지는 항목의 금액은 칠하지도 흐리게 하지도 않는다 — 이름과 `−` 부호가 이미 비용이라고 말하고,
 * 넷을 칠하면 진짜 신호(적자)가 묻히며, 흐리게 하면 읽어야 할 금액이 캡션처럼 보인다.
 *
 * 카드가 좁으면(480px 미만) 막대가 이름·금액 아래 줄로 내려간다 — 한 줄에 두면 금액이 잘린다.
 */
function WaterfallRow({ row, zeroPct, hint }: { row: PnlWaterfallRow; zeroPct: number; hint: string }) {
  const isTotal = row.kind === "total";
  // 수수료매출은 손익 판정이 아니라 출발점이라 부호 색을 받지 않는다.
  const tone = isTotal && row.key !== "commissionRevenue" ? resolveProfitTone(row.amount) : null;
  return (
    <tr
      data-row={row.key}
      className={cn(
        "h-9 @max-[480px]:grid @max-[480px]:h-auto @max-[480px]:grid-cols-[minmax(0,1fr)_auto_3.5rem] @max-[480px]:items-center @max-[480px]:gap-y-1 @max-[480px]:py-1.5",
        isTotal && "font-semibold",
      )}
    >
      <th
        scope="row"
        className={cn(
          "whitespace-nowrap pr-4 text-left @max-[480px]:pr-0",
          isTotal ? "font-semibold" : "pl-3 font-normal",
        )}
      >
        <span className="inline-flex items-center gap-1.5">
          <HintLabel hint={hint}>{row.label}</HintLabel>
          {tone === "loss" && <Badge variant="status-urgent">적자</Badge>}
        </span>
      </th>
      <td aria-hidden="true" className="w-full min-w-16 @max-[480px]:order-last @max-[480px]:col-span-3">
        <div className="relative h-4">
          {zeroPct > 0 && (
            <span
              data-zero-line
              className="absolute -inset-y-2.5 w-px @max-[480px]:inset-y-0 bg-slate-400"
              style={{ left: `${zeroPct}%` }}
            />
          )}
          {row.widthPct > 0 && (
            <span
              data-bar
              className={cn(
                "absolute inset-y-0 rounded",
                // 저장값 차이는 실제로 나간 돈이 아니라서 속이 빈 점선 막대로 구분한다(경고색 아님).
                row.kind === "gap" && "border border-dashed border-slate-400",
              )}
              style={{
                left: `${row.leftPct}%`,
                width: `${row.widthPct}%`,
                background: row.kind === "gap" ? undefined : barColor(row),
              }}
            />
          )}
        </div>
      </td>
      <td
        className={cn(
          "whitespace-nowrap pl-4 text-right tabular-nums @max-[480px]:pl-2",
          // 0 은 어느 줄에 있든 읽을 것이 없다(표의 `AmountCell` 과 같은 규칙).
          row.amount === 0 && "text-muted-foreground",
          tone && PROFIT_TONE_TEXT_DENSE[tone],
        )}
      >
        {formatWon(row.amount, { signed: !isTotal })}
      </td>
      <td className="whitespace-nowrap pl-4 text-right text-xs @max-[480px]:pl-2 font-normal tabular-nums text-muted-foreground">
        {formatShare(row.share)}
      </td>
    </tr>
  );
}

/** 「수수료매출 100원 중 N원」. 적자에 「100원 중 −N원」은 뜻이 안 통하므로 말로 적는다. */
function netSentence(netProfit: number, revenue: number): string {
  if (netProfit < 0) return "남는 돈 없이 적자입니다";
  if (netProfit === 0) return "남는 돈이 없습니다";
  if (revenue <= 0) return "수수료매출 없이 남은 금액입니다";
  const kept = Math.round((netProfit / revenue) * 100);
  return `수수료매출 100원 중 ${kept === 0 ? "1원 미만" : `${kept.toLocaleString("ko-KR")}원`}`;
}

function NetBlock({
  netProfit,
  revenue,
  biggest,
}: {
  netProfit: number;
  revenue: number;
  biggest: PnlWaterfall["biggestDeduction"];
}) {
  const tone = resolveProfitTone(netProfit);
  const amount = formatWon(netProfit);
  return (
    <div
      role="group"
      aria-label="남는 돈"
      // 좁은 카드에서는 결론인 「남는 돈」이 막대 아래로 밀리지 않게 맨 위에 둔다.
      className="order-first flex min-w-0 flex-col justify-center gap-1 border-b border-border pb-5 @[720px]:order-none @[720px]:min-w-56 @[720px]:max-w-80 @[720px]:border-b-0 @[720px]:border-l @[720px]:pb-0 @[720px]:pl-6"
    >
      <span className="text-[13px] text-muted-foreground">남는 돈</span>
      <strong
        className={cn(
          "font-bold leading-tight [overflow-wrap:anywhere]",
          // 13자리 금액도 이 칸 안에서 한 줄로 끝나게 한 단 낮춘다.
          amount.length > 12 ? "text-xl" : "text-[28px]",
          tone && PROFIT_TONE_TEXT[tone],
        )}
      >
        {amount}
        <span className="ml-0.5 text-sm font-semibold">원</span>
      </strong>
      <span className="text-[13px] text-foreground">{netSentence(netProfit, revenue)}</span>
      {biggest && (
        <p className="mt-3 text-[13px] text-muted-foreground">
          가장 크게 빠지는 항목은
          <br />
          <b className="font-semibold text-foreground">
            {biggest.label}
            {biggest.share !== null && ` ${formatShare(biggest.share)}`}
          </b>
          입니다
        </p>
      )}
    </div>
  );
}

export function PnlWaterfallCard({ totals, effectiveTaxRate }: PnlWaterfallCardProps) {
  const waterfall = buildPnlWaterfall(totals);
  const hints = hintsOf(totals, effectiveTaxRate);
  const revenueShare =
    totals.grossSales > 0
      ? Math.round((totals.commissionRevenue / totals.grossSales) * 1000) / 10
      : null;

  return (
    <TooltipProvider>
      <Card className="rounded-lg">
        {/* 컨테이너는 격자의 부모에 둔다 — 컨테이너 쿼리는 조상만 찾는다(`order-dashboard.tsx` 실사고). */}
        <div className="@container">
          {waterfall ? (
            <div className="grid gap-5 @[720px]:grid-cols-[minmax(0,1fr)_auto] @[720px]:gap-8">
              <div className="min-w-0 overflow-x-auto">
                <table className="w-full text-[13px] text-foreground">
                  <caption className="sr-only">수수료매출에서 당기순이익(추정)까지 빠지는 금액</caption>
                  <thead className="sr-only">
                    <tr>
                      <th scope="col">항목</th>
                      <td aria-hidden="true" />
                      <th scope="col">금액(원)</th>
                      <th scope="col">수수료매출 대비</th>
                    </tr>
                  </thead>
                  <tbody>
                    {waterfall.rows.map((row) => (
                      <WaterfallRow key={row.key} row={row} zeroPct={waterfall.zeroPct} hint={hints[row.key]} />
                    ))}
                  </tbody>
                </table>
              </div>
              <NetBlock
                netProfit={totals.afterTaxOperatingProfit}
                revenue={totals.commissionRevenue}
                biggest={waterfall.biggestDeduction}
              />
            </div>
          ) : (
            <div className="flex h-40 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">
              수수료매출이 아직 없습니다
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          <HintLabel hint="완료 캠페인의 판매 총액">총거래액</HintLabel>{" "}
          <span className="tabular-nums">{formatWon(totals.grossSales)}원</span>
          {revenueShare !== null && (
            <>
              {" · 그중 "}
              <span className="tabular-nums">{revenueShare}%</span>가 수수료매출
            </>
          )}
        </p>
      </Card>
    </TooltipProvider>
  );
}
