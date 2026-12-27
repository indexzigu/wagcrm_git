import { formatCampaignActionDate, summarizeCampaignAction } from "@/lib/campaign-actions";
import {
  getTimelineRow,
  TIMELINE_DAYS,
  type TimelineTone,
  type TimelineWindow,
} from "@/lib/campaign-timeline";
import { salesChannelLabels, type CampaignRow } from "@/lib/crm-types";
import { formatCurrency, formatRate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CampaignGapTags } from "./campaign-signal-tags";

/** 타임라인 오른쪽 칸의 그림들. 위치·문구 계산은 `campaign-timeline.ts` 가 하고 여기서는 그리기만 한다. */

const at = (days: number) => `${(days / TIMELINE_DAYS) * 100}%`;

const toneClass: Record<TimelineTone, string> = {
  // 진한 막대에 눌리지 않게 테이블의 지연 태그와 같은 옅은 바탕을 준다.
  overdue:
    "rounded-md bg-status-urgent-bg px-1.5 font-semibold text-status-urgent-text group-hover/row:bg-status-urgent-bg",
  soon: "font-semibold text-status-caution",
  plain: "text-slate-600",
};

/** 막대 색 — 배지가 아니라 지난 날/남은 날을 그리는 바탕이라 캘린더 막대보다 옅다. 판매가 끝난 두 상태(판매마감·정산대기)는
 *  승인된 시안의 범례대로 한 색이다. 상태 이름은 묶음 제목이 글자로 말한다. */
function barClass(status: CampaignRow["status"]) {
  if (status === "ACTIVE") return "border border-status-active bg-status-active/10";
  if (status === "PREPARATION") return "border border-dashed border-slate-500 bg-slate-100";
  return "border border-status-caution bg-status-caution-bg";
}

function TodayLine({ todayIndex }: { todayIndex: number }) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute -bottom-px top-0 z-[1] w-px bg-primary"
      style={{ left: at(todayIndex + 0.5) }}
    />
  );
}

export function TimelineAxis({ window }: { window: TimelineWindow }) {
  return (
    <div className="relative mr-4 h-full text-[11px] font-medium tabular-nums text-muted-foreground">
      <span className="sr-only">판매 기간</span>
      {window.weeks.map((week) =>
        week.showLabel ? (
          <span key={week.index} className="absolute top-1/2 -translate-y-1/2 pl-1" style={{ left: at(week.index) }}>
            {week.label}
          </span>
        ) : null,
      )}
      <span
        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-bold text-primary"
        style={{ left: at(window.todayIndex + 0.5) }}
      >
        {window.todayLabel}
      </span>
    </div>
  );
}

/** 상태 묶음 줄 — 오늘 선만 이어 준다. */
export function TimelineGroupTrack({ window }: { window: TimelineWindow }) {
  return (
    <div className="relative mr-4 h-full">
      <TodayLine todayIndex={window.todayIndex} />
    </div>
  );
}

export function TimelineTrack({ campaign, window, now }: { campaign: CampaignRow; window: TimelineWindow; now: Date }) {
  const row = getTimelineRow(campaign, now);
  // 글자 바탕은 줄 바탕과 같은 색이다 — 눈금과 오늘 선이 글자를 가로지르지 않게 가린다.
  const labelBase =
    "absolute top-1/2 z-[2] flex -translate-y-1/2 items-center gap-1 whitespace-nowrap bg-card px-1 text-xs tabular-nums group-hover/row:bg-slate-50";

  return (
    <div className="relative mr-4 h-full">
      {window.weeks.map((week) => (
        <span
          key={week.index}
          aria-hidden="true"
          className="absolute inset-y-0 w-px bg-slate-100"
          style={{ left: at(week.index) }}
        />
      ))}
      <TodayLine todayIndex={window.todayIndex} />
      {row.kind === "text" ? (
        <span className={cn(labelBase, row.side === "left" ? "left-0" : "right-0", toneClass[row.tone])}>
          {row.text}
          <CampaignGapTags campaign={campaign} now={now} />
        </span>
      ) : (
        <>
          <span className="sr-only">
            판매 기간 {formatCampaignActionDate(campaign.startDate)}부터 {formatCampaignActionDate(campaign.endDate)}까지.
          </span>
          <span
            aria-hidden="true"
            data-slot="timeline-bar"
            className={cn(
              "absolute top-1/2 h-[18px] -translate-y-1/2 overflow-hidden rounded-md",
              barClass(campaign.status),
              row.clippedStart && "rounded-l-none border-l-0",
              row.clippedEnd && "rounded-r-none border-r-0",
            )}
            style={{ left: `${row.left}%`, width: `${row.width}%` }}
          >
            {row.elapsed != null ? (
              <span
                data-slot="timeline-elapsed"
                className="absolute inset-y-0 left-0 bg-status-active"
                style={{ width: `${row.elapsed}%` }}
              />
            ) : null}
          </span>
          {row.marker ? (
            <>
              <span
                aria-hidden="true"
                data-slot="timeline-marker"
                className="absolute top-1/2 z-[2] size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-status-caution"
                style={{ left: `${row.marker.at}%` }}
              />
              <span
                className={cn(labelBase, toneClass[row.marker.tone])}
                style={
                  row.marker.side === "after"
                    ? { left: `calc(${row.marker.at}% + 6px)` }
                    : { right: `calc(${100 - row.marker.at}% + 6px)` }
                }
              >
                {row.marker.text}
                <CampaignGapTags campaign={campaign} now={now} />
              </span>
            </>
          ) : null}
          {row.label ? (
            <span
              className={cn(labelBase, toneClass[row.label.tone])}
              style={
                row.label.side === "after"
                  ? { left: `calc(${row.left + row.width}% + 2px)` }
                  : row.label.side === "before"
                    ? { right: `calc(${100 - row.left}% + 2px)` }
                    : { right: 4 }
              }
            >
              <span>
                {row.label.text}
                {row.label.strong ? (
                  <strong className={cn("font-semibold", row.label.tone === "plain" && "text-foreground")}>
                    {row.label.strong}
                  </strong>
                ) : null}
              </span>
              <CampaignGapTags campaign={campaign} now={now} />
            </span>
          ) : null}
        </>
      )}
    </div>
  );
}

const LEGEND = [
  { label: "지난 날", className: "bg-status-active" },
  { label: "남은 날", className: barClass("ACTIVE") },
  { label: "시작 전", className: barClass("PREPARATION") },
  { label: "판매마감·정산대기", className: barClass("SETTLEMENT_WAIT") },
];

/** 범례. 정산이 시작된 캠페인은 타임라인에 없으므로 어디서 보는지 함께 알린다. */
export function TimelineLegend({ settledCount }: { settledCount: number }) {
  return (
    <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-card px-4 py-2 text-xs text-slate-600">
      {LEGEND.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className={cn("h-2.5 w-5 rounded-sm", item.className)} />
          {item.label}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="size-2 rounded-full bg-status-caution" />
        정산확인일
      </span>
      {settledCount > 0 ? (
        <span className="ml-auto text-muted-foreground">정산중·정산완료 {settledCount}건은 테이블에서 볼 수 있습니다.</span>
      ) : null}
    </div>
  );
}

const previewToneClass = { overdue: "text-status-urgent-text", soon: "text-status-caution", plain: "text-foreground" };

/** 줄에 잠깐 머물면 뜨는 미리보기 내용 — 타임라인에 없는 금액·채널을 상세 패널 없이 확인한다(읽기 전용). */
export function TimelinePreview({ campaign, now }: { campaign: CampaignRow; now: Date }) {
  const action = summarizeCampaignAction(campaign, now);
  const items = [
    {
      label: "판매 기간",
      value: campaign.periodUnset
        ? "미정"
        : `${formatCampaignActionDate(campaign.startDate)} ~ ${formatCampaignActionDate(campaign.endDate)}`,
    },
    { label: "다음 할 일", value: action?.text ?? "—", className: action ? previewToneClass[action.tone] : undefined },
    {
      label: "총거래액",
      value: campaign.actualSales == null ? "—" : `${formatCurrency(campaign.actualSales)}원`,
    },
    { label: "순수수료율", value: formatRate(campaign.netMarginRate) },
  ];
  return (
    <>
      <p className="text-[13px] font-semibold leading-snug text-foreground">{campaign.dealName}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        {campaign.sellerName}
        {campaign.roundNumber ? ` ${campaign.roundNumber}차` : ""} · {salesChannelLabels[campaign.salesChannel]}
      </p>
      <dl className="mt-2.5 grid gap-1.5 text-xs">
        {items.map((item) => (
          <div key={item.label} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{item.label}</dt>
            <dd className={cn("font-semibold tabular-nums text-foreground", item.className)}>{item.value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
