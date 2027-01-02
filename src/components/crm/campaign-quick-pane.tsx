"use client";

import { useState } from "react";

import { Photo } from "@/components/mobile/mobile-campaign-parts";
import { Button } from "@/components/ui/button";
import { formatCampaignActionDate, summarizeCampaignAction } from "@/lib/campaign-actions";
import { getCampaignGaps } from "@/lib/campaign-gaps";
import { campaignStatusLabels, salesChannelLabels, type CampaignRow, type CampaignStatus } from "@/lib/crm-types";
import { formatDateRange } from "@/lib/date-utils";
import { formatCurrency, formatRate } from "@/lib/format";
import { getSettlementProgress } from "@/lib/settlement-progress";
import type { SettlementReportCampaign } from "@/lib/settlement-report";
import { resolveCampaignInvoiceSlots, resolveCampaignMoneySlots } from "@/lib/tax-filing-board";
import { toast } from "@/lib/toast";
import { MONEY_TERMS } from "@/lib/ui-glossary";
import { DockedPane, PaneFigure, PaneRows, type PaneRow } from "./docked-pane";

const won = (value: number | null | undefined) => (value == null ? "—" : `${formatCurrency(value)}원`);
const sellerText = (campaign: CampaignRow) =>
  [campaign.sellerName, campaign.roundNumber ? `${campaign.roundNumber}차` : null].filter(Boolean).join(" ") || "—";
const periodText = (campaign: CampaignRow) =>
  campaign.periodUnset ? "미정" : formatDateRange(campaign.startDate, campaign.endDate);

/**
 * 칸에서 바로 넘길 수 있는 다음 단계. 정산을 시작하거나 끝내는 단계는 금액 확인이 먼저라 「전체 정보」에서만 한다.
 */
const NEXT_STEP: Partial<Record<CampaignStatus, { status: CampaignStatus; label: string }>> = {
  PREPARATION: { status: "ACTIVE", label: "판매중으로" },
  ACTIVE: { status: "CLOSED", label: "판매마감으로" },
  CLOSED: { status: "SETTLEMENT_WAIT", label: "정산대기로" },
};

const STEP_COOLDOWN_MS = 1000;

type Common = { campaign: CampaignRow; onClose: () => void; onOpenFull: () => void };

const productPhoto = (campaign: CampaignRow) => (
  <Photo src={campaign.productImageUrl} name={campaign.dealName} className="size-11 rounded-xl text-base" />
);

/** 판매 관리 목록 옆 정보 칸. */
export function CampaignQuickPane({
  campaign,
  onClose,
  onOpenFull,
  onStatusChange,
}: Common & { onStatusChange: (campaignId: string, status: CampaignStatus) => Promise<void> }) {
  const [moving, setMoving] = useState(false);
  const action = summarizeCampaignAction(campaign);
  const gaps = getCampaignGaps(campaign);
  const next = campaign.periodUnset ? undefined : NEXT_STEP[campaign.status];

  const move = async () => {
    if (!next || moving) return;
    setMoving(true);
    try {
      await onStatusChange(campaign.id, next.status);
    } catch (err: unknown) {
      toast.error(err instanceof Error && err.message ? err.message : "진행 단계 이동에 실패했습니다. 다시 시도해주세요.");
    } finally {
      // 성공하면 같은 자리 단추가 그다음 단계로 바뀐다 — 두 번 누름이 두 단계를 넘기지 않게 잠시 막아 둔다.
      setTimeout(() => setMoving(false), STEP_COOLDOWN_MS);
    }
  };

  return (
    <DockedPane
      label="캠페인 정보"
      photo={productPhoto(campaign)}
      title={campaign.dealName}
      meta={campaignStatusLabels[campaign.status]}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onOpenFull}>
            전체 정보
          </Button>
          {next ? (
            <Button disabled={moving} onClick={() => void move()}>
              {next.label}
            </Button>
          ) : null}
        </>
      }
    >
      {action ? (
        <p
          className={
            action.tone === "overdue"
              ? "mt-4 text-xl font-[600] leading-7 tracking-tight tabular-nums text-status-urgent-text"
              : "mt-4 text-xl font-[600] leading-7 tracking-tight tabular-nums text-foreground"
          }
        >
          {action.text}
        </p>
      ) : null}
      <PaneRows
        rows={[
          { label: "셀러", value: sellerText(campaign) },
          { label: "판매 기간", value: periodText(campaign) },
          { label: "판매 채널", value: salesChannelLabels[campaign.salesChannel] },
          { label: "거래처", value: campaign.partnerName || "—" },
          { label: MONEY_TERMS.grossMerchandise.label, value: won(campaign.actualSales) },
          { label: "순수수료율", value: formatRate(campaign.netMarginRate) },
        ]}
      />
      {/* 정산에 들어간 캠페인은 표의 입금일·지급일·회계마감을 접으므로 여기서 보인다. */}
      {campaign.status === "SETTLEMENT_IN_PROGRESS" || campaign.status === "COMPLETED" ? (
        <PaneRows
          title="정산"
          rows={[
            ...settlementTodos(campaign),
            {
              label: "회계마감",
              value: campaign.accountingCompletedAt
                ? formatCampaignActionDate(campaign.accountingCompletedAt.slice(0, 10))
                : "—",
            },
          ]}
        />
      ) : null}
      {gaps.length > 0 ? (
        <section className="mt-3">
          <h3 className="text-[13px] font-medium text-foreground">빠진 것</h3>
          <ul>
            {gaps.map((gap) => (
              <li key={gap.key} className="py-1 text-[13px] font-medium text-status-caution-text">
                {gap.label}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </DockedPane>
  );
}

/** 정산 할 일 — 계산서와 입금·지급 단계. 이름·완료 판정은 정산 표와 같은 정본에서 가져온다. */
function settlementTodos(campaign: CampaignRow): PaneRow[] {
  const nextKey = getSettlementProgress(campaign).next?.key ?? null;
  const row = (key: string, label: string, done: boolean, date: string | null | undefined): PaneRow => ({
    label,
    value: done
      ? `${date ? `${formatCampaignActionDate(date.slice(0, 10))} ` : ""}완료`
      : date
        ? `${formatCampaignActionDate(date.slice(0, 10))} 예정`
        : "미완료",
    tone: !done && key === nextKey ? "caution" : undefined,
  });
  return [
    ...resolveCampaignInvoiceSlots(campaign)
      // 의무가 없어도 기록이 있으면 지우지 않는다(정산 표와 같은 규칙).
      .filter((slot) => slot.applicable || campaign[slot.field])
      .map((slot) => row(slot.field, slot.title, Boolean(campaign[slot.field]), campaign[slot.field])),
    ...resolveCampaignMoneySlots(campaign.salesChannel).map((slot) => {
      const done = Boolean(campaign[slot.flagField]);
      return row(
        slot.key,
        `${slot.counterpartLabel} ${slot.verb}`,
        done,
        done
          ? campaign[slot.completedAtField] || campaign[slot.expectedField]
          : campaign[slot.expectedField] || campaign[slot.completedAtField],
      );
    }),
  ];
}

/** 정산 관리 목록 옆 정보 칸 — 칸이 열린 동안 표에서 접는 값(수수료매출·운영비·브랜드 등)을 모두 보인다. */
export function SettlementQuickPane({
  campaign,
  report,
  selecting = false,
  onClose,
  onOpenFull,
}: Common & {
  report: SettlementReportCampaign | null;
  /** 줄을 골라 화면 아래 합계 바가 떠 있는가 — 바에 가리지 않게 아래를 비운다. */
  selecting?: boolean;
}) {
  const completed = campaign.status === "COMPLETED";
  const sales = Number(campaign.actualSales ?? 0);
  return (
    <DockedPane
      sticky
      label="정산 정보"
      className={selecting ? "pb-24" : undefined}
      photo={productPhoto(campaign)}
      title={campaign.dealName}
      meta={`${sellerText(campaign)}, ${periodText(campaign)}`}
      onClose={onClose}
      footer={
        <Button variant="outline" onClick={onOpenFull}>
          전체 정보
        </Button>
      }
    >
      <PaneFigure label={MONEY_TERMS.grossMerchandise.label}>{won(campaign.actualSales)}</PaneFigure>
      {/* 처리할 일이 남은 동안은 금액보다 먼저 읽는다. */}
      {completed ? null : <PaneRows title="할 일" rows={settlementTodos(campaign)} />}
      <PaneRows
        rows={[
          // 완료 표는 정산 리포트, 진행 표는 캠페인 값을 보인다 — 칸도 누른 표와 같은 값을 쓴다.
          {
            label: MONEY_TERMS.commissionRevenue.label,
            value: won(completed ? report?.totalMarginAmount : campaign.settlementSales),
          },
          {
            label: MONEY_TERMS.sellerPayout.label,
            value: won(completed ? report?.sellerPayoutAmount : campaign.sellerExpense),
          },
          ...(completed
            ? [
                { label: "운영비", value: won(report?.operatingExpense) },
                { label: "공제세액", value: won(report?.taxExpense) },
                { label: "기타비용", value: won(report?.miscExpense) },
              ]
            : []),
          { label: "영업이익", value: won(campaign.operatingProfit) },
          ...(completed
            ? [
                {
                  label: "영업이익률",
                  value:
                    campaign.operatingProfit != null && sales > 0
                      ? `${((Number(campaign.operatingProfit) / sales) * 100).toFixed(1)}%`
                      : "—",
                },
              ]
            : []),
          { label: "브랜드", value: campaign.deal?.brandName || "—" },
          { label: "거래처", value: campaign.partnerName || "—" },
        ]}
      />
      {completed ? <PaneRows title="처리 내역" rows={settlementTodos(campaign)} /> : null}
    </DockedPane>
  );
}
