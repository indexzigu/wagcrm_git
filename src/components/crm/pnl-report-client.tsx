"use client";

import { useMemo, useOptimistic, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
} from "recharts";
import { ChevronDown, InfoIcon } from "lucide-react";

import { CrmShell } from "./crm-shell";
import { PnlWaterfallCard } from "./pnl-waterfall";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { HelpTip } from "./help-tip";
import { resolveProfitTone, PROFIT_TONE_TEXT_DENSE } from "@/lib/profit-tone";
import { salesChannelLabels } from "@/lib/crm-types";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ChartContainer,
  type ChartConfig,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { computeChartLeftMargin, formatYAxisLabel } from "@/lib/y-axis-format";
import type { PnlCampaignRow, PnlReportData } from "@/lib/pnl-report";
import { displayLabel } from "@/lib/display-label";

const MONTHLY_CHART_CONFIG: ChartConfig = {
  preTaxOperatingProfit: { label: "영업이익", color: "var(--chart-2)" },
  afterTaxOperatingProfit: { label: "당기순이익(추정)", color: "var(--chart-1)" },
};

type PnlReportClientProps = {
  report: PnlReportData;
  /** 고를 수 있는 연도(최신순). */
  years: number[];
};

function formatKRW(value: number): string {
  const sign = value < 0 ? "-" : "";
  const absolute = Math.abs(Math.round(value));
  if (absolute >= 100_000_000) {
    return `${sign}${(absolute / 100_000_000).toFixed(1)}억`;
  }
  if (absolute >= 10_000) {
    return `${sign}${Math.round(absolute / 10_000).toLocaleString()}만`;
  }
  return `${sign}${absolute.toLocaleString()}`;
}

function formatFullKRW(value: number): string {
  const rounded = Math.round(value);
  const normalized = rounded === 0 ? 0 : rounded;
  return `${normalized.toLocaleString()}원`;
}

function formatPercent(value: number): string {
  return `${Math.round(value * 10) / 10}%`;
}

function formatDateRange(row: PnlCampaignRow): string {
  return `${row.startDate.slice(5).replace("-", ".")} - ${row.endDate
    .slice(5)
    .replace("-", ".")}`;
}

/**
 * 판매채널 라벨. 정본은 `salesChannelLabels`(`crm-types.ts`) 하나다 — 이 자리에 있던
 * 4개짜리 손수 사본은 지웠다. 사본은 `OWN_MALL`·`UNSPECIFIED` 를 몰라 화면에 원문 코드
 * (`OWN_MALL`)를 그대로 뱉었고, 아는 값의 문구마저 정본과 갈려 있었다
 * (사본 "자사몰N" vs 정본 "자사몰(네이버)"). `salesChannel` 은 스키마상 자유 문자열이라
 * 미지의 값은 원문으로 폴백한다 — 정본 키를 늘리는 것이 그때의 조치다.
 */
function channelLabel(channel: string): string {
  return displayLabel(salesChannelLabels, channel);
}

const TAX_BASIS_HELP =
  "세금은 CRM의 영업이익만으로 넉넉하게 잡은 예상 충당금입니다. 다른 소득, 필요경비, 소득공제, 세액공제는 넣지 않았고, 2025년 실제 신고 내용도 세율에 반영하지 않았습니다.";

/** 안 드는 달이 많은 비용 칸 — 그 해 모든 캠페인이 0 이면 칸을 접고 접었다는 사실을 머리에 적는다. */
const OPTIONAL_COST_COLUMNS = [
  { key: "sellerPayout", label: "셀러지급액" },
  { key: "deductedTax", label: "공제세액" },
  { key: "operatingExpense", label: "운영비" },
  { key: "miscExpense", label: "기타비용" },
] as const;

/**
 * 계산 근거 시트의 한 줄.
 *
 * 비용 줄은 색을 쓰지 않는다 — 값에 이미 `-` 부호가 붙어 있어 방향이 중복 표현되고,
 * 6줄을 칠하면 진짜 신호(적자)가 묻힌다. `amount` 를 준 손익 줄만 부호를 따른다.
 */
/**
 * 표의 금액 칸. **0 만** 무채색으로 낮춘다.
 *
 * ⚠️ 이건 종전에 기각된 "비용 열 강등"(`emphasis === "cost" && text-muted-foreground`,
 * `desktop-money-axis.test.ts` 가 재유입을 막는다)과 다른 규칙이다. 그때는 **값이 얼마든
 * 범주가 비용이면** 캡션처럼 흐리게 칠해 실제 지출액을 못 읽게 만든 것이 버그였다.
 * 여기 기준은 범주가 아니라 **값**이다 — 0 은 어느 열에 있든 읽을 것이 없고, P8 §2
 * ("무채색은 랭크지 부재가 아니다")가 말하는 "볼 것 없음" 등급 그 자체다. 운영비·기타비용이
 * 대부분 0 인 이 표에서 0 이 본문과 같은 농도면 실제 숫자가 그 격자에 묻힌다.
 */
function AmountCell({ value }: { value: number }) {
  return (
    <TableCell
      className={cn("text-right tabular-nums", value === 0 && "text-muted-foreground")}
    >
      {formatKRW(value)}
    </TableCell>
  );
}

function DetailLine({
  label,
  value,
  strong,
  amount,
}: {
  label: string;
  value: string;
  strong?: boolean;
  /** 손익 금액. 주면 부호에 따라 색이 갈린다(profit-tone SSOT). */
  amount?: number | null;
}) {
  const tone = amount === undefined ? null : resolveProfitTone(amount);
  return (
    <div className="flex items-center justify-between gap-4 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("text-right tabular-nums", strong && "font-semibold", tone && PROFIT_TONE_TEXT_DENSE[tone])}>
        {value}
      </span>
    </div>
  );
}

export function PnlReportClient({ report, years }: PnlReportClientProps) {
  const router = useRouter();
  const [isChangingYear, startYearChange] = useTransition();
  const [shownYear, setShownYear] = useOptimistic(report.year);
  const [selectedCampaign, setSelectedCampaign] = useState<PnlCampaignRow | null>(null);
  const { totals, taxEstimate } = report;

  const monthlyChartData = useMemo(
    () =>
      report.monthly.map((row) => ({
        month: row.month.slice(5),
        preTaxOperatingProfit: row.preTaxOperatingProfit,
        afterTaxOperatingProfit: row.afterTaxOperatingProfit,
      })),
    [report.monthly],
  );

  const campaignsByMonth = useMemo(() => {
    const grouped = new Map<
      string,
      { month: string; rows: PnlCampaignRow[]; preTaxOperatingProfit: number; afterTaxOperatingProfit: number }
    >();

    for (const campaign of report.campaigns) {
      if (!grouped.has(campaign.month)) {
        grouped.set(campaign.month, {
          month: campaign.month,
          rows: [],
          preTaxOperatingProfit: 0,
          afterTaxOperatingProfit: 0,
        });
      }

      const monthGroup = grouped.get(campaign.month)!;
      monthGroup.rows.push(campaign);
      monthGroup.preTaxOperatingProfit += campaign.preTaxOperatingProfit;
      monthGroup.afterTaxOperatingProfit += campaign.afterTaxOperatingProfit;
    }

    return Array.from(grouped.values()).sort((a, b) => b.month.localeCompare(a.month));
  }, [report.campaigns]);

  // 접은 달 — 기본은 모두 펼침. 접어도 월 합계는 머리 줄에 남는다.
  const [collapsedMonths, setCollapsedMonths] = useState<ReadonlySet<string>>(new Set());
  const toggleMonth = (month: string) =>
    setCollapsedMonths((prev) => {
      const next = new Set(prev);
      if (!next.delete(month)) next.add(month);
      return next;
    });
  const isAllZero = (key: (typeof OPTIONAL_COST_COLUMNS)[number]["key"]) =>
    report.campaigns.every((row) => Math.round(row[key]) === 0);
  const shownCosts = OPTIONAL_COST_COLUMNS.filter((column) => !isAllZero(column.key));
  const hiddenCosts = OPTIONAL_COST_COLUMNS.filter((column) => isAllZero(column.key));

  const maxChartValue = Math.max(
    0,
    ...report.monthly.map((row) => Math.abs(row.preTaxOperatingProfit)),
    ...report.monthly.map((row) => Math.abs(row.afterTaxOperatingProfit)),
  );

  return (
    <CrmShell>
      <div className="flex min-h-0 flex-1 flex-col p-4 md:p-6 md:px-8">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-panel-edge bg-card shadow-ambient">
          {/* 페이지 머리(제목·설명) 없음 — 오너 디자인 방침(2026-10-21). 연도·캠페인 수·세율 기준은
              이 보고서의 범위라 카드 도구줄에 둔다. */}
          <div className="crm-topbar flex shrink-0 flex-col gap-3 border-b border-border bg-card px-4 py-4 md:flex-row md:items-start md:justify-between md:px-5">
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={String(shownYear)}
                onValueChange={(year) =>
                  startYearChange(() => {
                    setShownYear(Number(year));
                    router.push(`/reports/pnl?year=${year}`);
                  })
                }
              >
                <SelectTrigger aria-label="연도" className="font-semibold tabular-nums">
                  <SelectValue>{shownYear}년</SelectValue>
                </SelectTrigger>
                <SelectContent position="popper" align="start" className="min-w-24">
                  {years.map((year) => (
                    <SelectItem key={year} value={String(year)} className="tabular-nums">
                      {year}년
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Badge variant="outline" className={cn(isChangingYear && "opacity-50")}>
                {totals.campaignCount}개 캠페인
              </Badge>
            </div>
            <div className="flex flex-col items-start gap-1 text-xs text-muted-foreground md:items-end">
              <span className="flex items-center gap-0.5">
                {report.taxRules.label}
                <HelpTip label="세금 계산 기준" text={TAX_BASIS_HELP} />
              </span>
              <span>
                귀속 {report.taxRules.incomeYear}년 · 신고 {report.taxRules.filingYear}년
              </span>
            </div>
          </div>

          {/* 다른 해를 불러오는 동안 앞 해의 숫자가 고른 해의 것으로 읽히지 않게 흐린다. */}
          <div
            aria-busy={isChangingYear}
            className={cn("flex-1 overflow-y-auto p-4 md:p-5", isChangingYear && "opacity-50")}
          >
            <div className="flex flex-col gap-5">
              <PnlWaterfallCard totals={totals} effectiveTaxRate={taxEstimate.effectiveTaxRate} />

              <Card className="rounded-lg">
                <CardHeader>
                  <CardTitle>월별 순이익 흐름</CardTitle>
                  <CardDescription>
                    영업이익과 당기순이익(추정)의 월별 차이
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {monthlyChartData.length > 0 ? (
                    <ChartContainer
                      config={MONTHLY_CHART_CONFIG}
                      className="h-[290px] w-full"
                    >
                      <ComposedChart
                        data={monthlyChartData}
                        margin={{
                          top: 12,
                          right: 12,
                          left: computeChartLeftMargin(maxChartValue),
                          bottom: 0,
                        }}
                      >
                        <CartesianGrid vertical={false} strokeDasharray="3 3" />
                        <XAxis
                          dataKey="month"
                          tickLine={false}
                          axisLine={false}
                          tick={{ fontSize: 11 }}
                        />
                        <YAxis
                          tickLine={false}
                          axisLine={false}
                          tickFormatter={(value) => formatYAxisLabel(value)}
                          tick={{ fontSize: 11 }}
                        />
                        <ChartTooltip content={<ChartTooltipContent />} />
                        <ChartLegend content={<ChartLegendContent />} />
                        <Bar
                          dataKey="preTaxOperatingProfit"
                          name="영업이익"
                          fill="var(--chart-2)"
                          radius={[4, 4, 0, 0]}
                          maxBarSize={32}
                        />
                        <Line
                          type="monotone"
                          dataKey="afterTaxOperatingProfit"
                          name="당기순이익(추정)"
                          stroke="var(--chart-1)"
                          strokeWidth={2}
                          dot={{ r: 3, strokeWidth: 1.5, fill: "var(--background)" }}
                        />
                      </ComposedChart>
                    </ChartContainer>
                  ) : (
                    <div className="flex h-[240px] items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">
                      완료된 캠페인 없음
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="gap-0 overflow-hidden rounded-lg p-0">
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
                  <CardTitle>캠페인별 손익</CardTitle>
                  {report.campaigns.length > 0 && hiddenCosts.length > 0 ? (
                    <span className="text-xs text-muted-foreground">
                      모두 0원이라 숨긴 칸: {hiddenCosts.map((column) => column.label).join(", ")}
                    </span>
                  ) : null}
                </CardHeader>
                <CardContent className="p-0">
                  {campaignsByMonth.length === 0 ? (
                    <p className="px-4 py-10 text-center text-sm text-muted-foreground">완료된 캠페인 없음</p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="min-w-[220px] pl-4">캠페인명</TableHead>
                          <TableHead>기간</TableHead>
                          <TableHead className="text-right">총거래액</TableHead>
                          <TableHead className="text-right">수수료매출</TableHead>
                          {shownCosts.map((column) => (
                            <TableHead key={column.key} className="text-right">
                              {column.label}
                            </TableHead>
                          ))}
                          {/* 결과 블록 시작 — 구성요소(매출·비용)와 결론(순이익·이익률)을
                              헤어라인 하나로 가른다. 경계가 없으면 눈이 "어디까지가 재료이고
                              어디부터가 답인가"를 매 행 다시 찾는다. */}
                          <TableHead className="border-l text-right">영업이익</TableHead>
                          <TableHead className="text-right">당기순이익(추정)</TableHead>
                          <TableHead className="pr-4 text-right">이익률</TableHead>
                        </TableRow>
                      </TableHeader>
                      {campaignsByMonth.map((monthGroup) => {
                        const open = !collapsedMonths.has(monthGroup.month);
                        const monthPreTone = resolveProfitTone(monthGroup.preTaxOperatingProfit);
                        const monthAfterTone = resolveProfitTone(monthGroup.afterTaxOperatingProfit);
                        return (
                          <TableBody key={monthGroup.month} className="border-b last:border-b-0">
                            <TableRow className="bg-muted/40 hover:bg-muted/40">
                              <TableHead scope="rowgroup" colSpan={4 + shownCosts.length} className="h-10 pl-2">
                                <button
                                  type="button"
                                  aria-expanded={open}
                                  onClick={() => toggleMonth(monthGroup.month)}
                                  className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                                >
                                  <ChevronDown
                                    aria-hidden="true"
                                    className={cn(
                                      "size-4 text-muted-foreground transition-transform motion-reduce:transition-none",
                                      !open && "-rotate-90",
                                    )}
                                  />
                                  {monthGroup.month.replace("-", "년 ")}월
                                  <span className="text-xs font-normal text-muted-foreground">
                                    {monthGroup.rows.length}건
                                  </span>
                                </button>
                              </TableHead>
                              <TableCell className={cn("border-l text-right font-semibold tabular-nums", monthPreTone && PROFIT_TONE_TEXT_DENSE[monthPreTone])}>
                                {formatKRW(monthGroup.preTaxOperatingProfit)}
                              </TableCell>
                              <TableCell className={cn("text-right font-semibold tabular-nums", monthAfterTone && PROFIT_TONE_TEXT_DENSE[monthAfterTone])}>
                                {formatKRW(monthGroup.afterTaxOperatingProfit)}
                              </TableCell>
                              <TableCell />
                            </TableRow>
                      {open && monthGroup.rows.map((row) => {
                        const preTaxTone = resolveProfitTone(row.preTaxOperatingProfit);
                        const afterTaxTone = resolveProfitTone(row.afterTaxOperatingProfit);
                        return (
                        <TableRow
                          key={row.id}
                          className="cursor-pointer"
                          tabIndex={0}
                          onClick={() => setSelectedCampaign(row)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              setSelectedCampaign(row);
                            }
                          }}
                        >
                          {/* 손익 리포트의 초점은 숫자다 — 이름 칸은 배지 없이 한 줄로 둔다.
                              걷어낸 둘:
                              ① "비용 미입력" — 운영비·기타비용은 원래 안 드는 캠페인이 많아
                                 전 행에 떴다. 발화율 100% 인 경고는 신호가 0 이고(습관화),
                                 0 원 계산 사실은 행을 열면 상세 시트가 항목까지 말한다.
                              ② 채널 — 좋고 나쁨이 없는 범주다(P8 색 원칙 4). 이 표가 돕는
                                 판단은 "어느 캠페인이 얼마 남겼나"라서 채널은 그 판단에
                                 참여하지 않는다. 역시 상세 시트가 보유한다.
                              남긴 배지는 "적자" 하나뿐 — 소수 행에만 뜨는 예외라 표에서 색을
                              받을 자격이 있는 유일한 항목이다(P8 "표=주의가 필요한 소수만").
                              status-urgent 로 정렬 — shadcn 범용 destructive 는 별개 토큰
                              계열이라 같은 "적자"가 모바일(캠페인 카드)과 다른 빨강으로
                              떴다. 이 variant 는 --status-urgent-text 를 쓰므로 옆의
                              손익 숫자와 같은 hex 가 되어 한 색으로 읽힌다. */}
                          <TableCell className="max-w-[320px] pl-9">
                            <div className="flex items-center gap-2">
                              <span className="truncate font-medium" title={row.campaignName}>
                                {row.campaignName}
                              </span>
                              {row.preTaxOperatingProfit < 0 ? (
                                <Badge variant="status-urgent">적자</Badge>
                              ) : null}
                            </div>
                          </TableCell>
                          <TableCell>{formatDateRange(row)}</TableCell>
                          <AmountCell value={row.grossSales} />
                          <AmountCell value={row.commissionRevenue} />
                          {shownCosts.map((column) => (
                            <AmountCell key={column.key} value={row[column.key]} />
                          ))}
                          {/* 손익 3열은 부호를 따르되 **밀집 강도**다(profit-tone SSOT):
                              적자만 색을 받고 흑자는 본문 색을 상속한다. 이 표는 대부분의
                              행이 흑자라 초점 강도를 쓰면 열 전체가 초록이 되고, 그러면
                              색이 값의 함수이기를 멈춘다 — 같은 회차에 걷어낸 "전 행에
                              뜨는 비용 미입력 배지"와 구조가 같은 습관화다(P8 §2·§3).
                              비용 열들은 그대로 무채색: 라벨이 이미 비용이라고 말한다. */}
                          <TableCell className={cn("border-l text-right font-semibold tabular-nums", preTaxTone && PROFIT_TONE_TEXT_DENSE[preTaxTone])}>
                            {formatKRW(row.preTaxOperatingProfit)}
                          </TableCell>
                          <TableCell className={cn("text-right font-semibold tabular-nums", afterTaxTone && PROFIT_TONE_TEXT_DENSE[afterTaxTone])}>
                            {formatKRW(row.afterTaxOperatingProfit)}
                          </TableCell>
                          <TableCell className={cn("pr-4 text-right font-semibold tabular-nums", afterTaxTone && PROFIT_TONE_TEXT_DENSE[afterTaxTone])}>
                            {formatPercent(row.afterTaxProfitRate)}
                          </TableCell>
                        </TableRow>
                        );
                      })}
                          </TableBody>
                        );
                      })}
                    </Table>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      </div>

      <Sheet
        open={selectedCampaign != null}
        onOpenChange={(open) => {
          if (!open) setSelectedCampaign(null);
        }}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
          {selectedCampaign ? (
            <>
              <SheetHeader>
                <SheetTitle>{selectedCampaign.campaignName}</SheetTitle>
                <SheetDescription>
                  {selectedCampaign.startDate} - {selectedCampaign.endDate}
                </SheetDescription>
              </SheetHeader>

              <div className="flex flex-col gap-5 px-4 pb-4">
                <Card size="sm" className="rounded-lg">
                  <CardHeader className="px-0">
                    <CardTitle>캠페인 메타</CardTitle>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3 px-0">
                    <DetailLine label="상품/판매 조건" value={selectedCampaign.dealName} />
                    <DetailLine label="셀러" value={selectedCampaign.sellerName} />
                    <DetailLine
                      label="브랜드"
                      value={selectedCampaign.brandName ?? "미입력"}
                    />
                    <DetailLine
                      label="거래처"
                      value={selectedCampaign.partnerName ?? "미연결"}
                    />
                    <DetailLine
                      label="채널"
                      value={channelLabel(selectedCampaign.salesChannel)}
                    />
                  </CardContent>
                </Card>

                <Card size="sm" className="rounded-lg">
                  <CardHeader className="px-0">
                    <CardTitle>계산 근거</CardTitle>
                    <CardDescription>
                      수수료매출에서 캠페인 비용과 예상 세금을 차감합니다.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3 px-0">
                    <DetailLine
                      label="총거래액"
                      value={formatFullKRW(selectedCampaign.grossSales)}
                    />
                    <DetailLine
                      label="수수료매출"
                      value={formatFullKRW(selectedCampaign.commissionRevenue)}
                      strong
                    />
                    <DetailLine
                      label="셀러지급액"
                      value={formatFullKRW(-selectedCampaign.sellerPayout)}
                    />
                    <DetailLine
                      label="공제세액"
                      value={formatFullKRW(-selectedCampaign.deductedTax)}
                    />
                    <DetailLine
                      label="운영비"
                      value={formatFullKRW(-selectedCampaign.operatingExpense)}
                    />
                    <DetailLine
                      label="기타비용"
                      value={formatFullKRW(-selectedCampaign.miscExpense)}
                    />
                    <DetailLine
                      label="영업이익"
                      value={formatFullKRW(selectedCampaign.preTaxOperatingProfit)}
                      strong
                      amount={selectedCampaign.preTaxOperatingProfit}
                    />
                    <DetailLine
                      label="예상 소득세"
                      value={formatFullKRW(-selectedCampaign.estimatedIncomeTax)}
                    />
                    <DetailLine
                      label="예상 지방세"
                      value={formatFullKRW(-selectedCampaign.estimatedLocalIncomeTax)}
                    />
                    <DetailLine
                      label="당기순이익(추정)"
                      value={formatFullKRW(selectedCampaign.afterTaxOperatingProfit)}
                      strong
                      amount={selectedCampaign.afterTaxOperatingProfit}
                    />
                  </CardContent>
                </Card>

                {selectedCampaign.missingCostFields.length > 0 ? (
                  <Alert>
                    <InfoIcon />
                    <AlertTitle>비용 미입력 항목</AlertTitle>
                    <AlertDescription>
                      {selectedCampaign.missingCostFields.join(", ")} 값이 없어 0원으로
                      계산했습니다.
                    </AlertDescription>
                  </Alert>
                ) : null}

                <Alert>
                  <InfoIcon />
                  <AlertTitle>예상 세금 배분</AlertTitle>
                  <AlertDescription>
                    연간 예상 소득세와 지방세를 이 캠페인의 양수 세전 이익 비중에
                    따라 배분했습니다. 확정 신고 세액과 다를 수 있습니다.
                  </AlertDescription>
                </Alert>
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </CrmShell>
  );
}
