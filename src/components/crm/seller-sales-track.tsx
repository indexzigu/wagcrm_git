"use client";

// 셀러 목록 「최근 12개월 판매」 열 — 막대 한 줄 + 지금 상태 + 횟수(오너 승인 2026-12-28, 시안 3).
// 위치·종류 계산은 seller-sales-track.ts, 휴면 판정은 부르는 쪽(sellers-management)이 넘긴다 — 여기서 다시 정하지 않는다.
//
// 색: 막대는 청록 한 가지이고 종류는 모양으로 가른다(채움 = 끝난 판매 · 테두리 = 판매중 · 점선 = 시작예정).
// 상태 태그에서 유채색은 휴면뿐이다(행마다 평가 배지·점수 밴드가 이미 색을 쓴다).

import type { SellerSummary } from "@/lib/crm-types";
import { campaignRecency } from "@/lib/partner-seller-display";
import {
  buildSalesTrack,
  salesTrackMonthTicks,
  SALES_TRACK_TODAY_PCT,
  type SalesTrackKind,
} from "@/lib/seller-sales-track";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export const SALES_TRACK_KIND_LABEL: Record<SalesTrackKind, string> = {
  ended: "끝난 판매",
  active: "판매중",
  upcoming: "시작예정",
};

const KIND_CLASS: Record<SalesTrackKind, string> = {
  ended: "bg-primary",
  active: "border border-primary bg-primary-tint",
  upcoming: "border border-dashed border-slate-500 bg-slate-100",
};
const KINDS = Object.keys(SALES_TRACK_KIND_LABEL) as SalesTrackKind[];

/** 머리글 눈금과 행 막대가 같은 폭을 써야 달이 맞는다 — 글자 자리를 고정하고 나머지를 막대가 채운다. */
const TEXT_COLUMN = "w-[94px] shrink-0";
const TRACK_ROW = "flex w-full items-center gap-2";

/** 휴면 판정 결과 — `sellers-management` 의 `resolveSellerRhythm` 이 만든다. */
export type SellerRhythmView = {
  /** 「휴면 N일」. 재계약 검토 대상(`isDormantForReview`)일 때만 있다. */
  dormantLabel: string | null;
  /** 「제외」 티어인가 */
  excludedLabel: string | null;
  /** 과거 진행 기록이 없어 판정을 못 하는가 */
  unknownLabel: string | null;
  /** 근거 한 줄(경과일·기준) */
  note: string;
};

function describeSales(row: SellerSummary, rhythm: SellerRhythmView | null, now: Date) {
  const segments = row.salesSpans ? buildSalesTrack(row.salesSpans, now) : null;
  const total = row.campaignCount ?? row.campaigns?.length ?? 0;
  const dealRows = row.campaignRowCount ?? 0;
  const recency = campaignRecency(row.campaigns, now.getTime(), row);
  const dormant = rhythm?.dormantLabel ?? null;
  const unknown = total > 0 ? (rhythm?.unknownLabel ?? null) : null;

  let state: string;
  if (dormant) state = dormant;
  // 판매중 막대가 있을 때만 범례와 같은 「판매중」이라 적는다. 기간은 됐는데 아직 제안·세팅 단계인 셀러는
  // 막대도 진행 횟수도 없으니 종전 낱말(「진행중」)로 둔다 — 팔고 있지 않은데 판매중이라 하지 않는다.
  else if (recency?.kind === "active")
    state = segments?.some((s) => s.kind === "active") ? SALES_TRACK_KIND_LABEL.active : recency.label;
  else if (recency?.kind === "upcoming") {
    const next = segments?.find((s) => s.kind === "upcoming");
    state = next?.nextStartLabel ? `${next.nextStartLabel} ${SALES_TRACK_KIND_LABEL.upcoming}` : SALES_TRACK_KIND_LABEL.upcoming;
  } else if (recency) state = recency.label;
  else if (total === 0) state = "거래 전";
  else state = unknown ?? "—";

  // 진행 횟수 집계가 실패하면 누적 횟수를 그 이름으로 보인다 — 0회로 그리면 이력을 지워 보이게 된다.
  const count = row.runCount === undefined ? `누적 ${total}회` : `${row.runCount}회`;
  // 판매중이거나 다음 일정이 잡힌 셀러에게 「판정불가」는 할 일이 없는 말이다.
  const booked = recency?.kind === "active" || recency?.kind === "upcoming";
  const extra = dormant ? recency?.label : (rhythm?.excludedLabel ?? (booked || unknown === state ? null : unknown));

  const counts = KINDS.map((kind) => ({ kind, n: segments?.filter((s) => s.kind === kind).length ?? 0 })).filter(
    (c) => c.n > 0,
  );
  // 거래 전 셀러(발굴 후보)는 비어 있는 게 정상이다 — 「판매 없음」을 흠처럼 적지 않는다.
  const summary = total === 0 ? ["거래 전", "누적 0회"] : [
    segments === null
      ? "최근 12개월 판매 기간을 불러오지 못함"
      : counts.length > 0
        ? `최근 12개월 ${counts.map((c) => `${SALES_TRACK_KIND_LABEL[c.kind]} ${c.n}회`).join(" · ")}`
        : "최근 12개월 판매 없음",
    `지금 ${[state, dormant ? recency?.label : null].filter(Boolean).join(" · ")}`,
    [
      `누적 ${total}회`,
      dealRows > total ? `${dealRows}개 판매 조건` : null,
      row.runCount === undefined ? null : `진행 ${row.runCount}회`,
    ]
      .filter(Boolean)
      .join(" · "),
    ...(rhythm ? [rhythm.note] : []),
  ];
  return { segments, state, dormant: dormant !== null, second: [count, extra].filter(Boolean).join(" · "), summary };
}

/** 터치는 누르는 순간 포커스로 열린 뒤 이어지는 click 이 곧바로 닫는다 — 그 닫기만 막는다(행 열기는 그대로). */
const keepOpenOnTap = (event: React.MouseEvent) => event.preventDefault();

export function SellerSalesTrackCell({
  row,
  rhythm,
  now,
}: {
  row: SellerSummary;
  rhythm: SellerRhythmView | null;
  now: Date;
}) {
  const { segments, state, dormant, second, summary } = describeSales(row, rhythm, now);
  return (
    <div className={TRACK_ROW}>
      <TooltipProvider>
        <Tooltip>
          {/* 누적 횟수·판매 조건 수·경과일은 여기에만 있으므로 마우스뿐 아니라 키보드 포커스로도 열려야 한다. */}
          <TooltipTrigger asChild onClick={keepOpenOnTap}>
            <div
              role="img"
              tabIndex={0}
              aria-label={summary.join(", ")}
              className="relative h-[43px] min-w-0 flex-1 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
            >
              {segments === null ? (
                <span className="flex h-full items-center justify-center text-xs text-slate-500">—</span>
              ) : (
                <>
                  {salesTrackMonthTicks(now).map((tick) => (
                    <span
                      key={tick.label}
                      className="absolute inset-y-0 w-px bg-slate-100"
                      style={{ left: `${tick.leftPct}%` }}
                    />
                  ))}
                  <span
                    data-testid="sales-track-today"
                    className="absolute inset-y-0 w-[1.5px] bg-primary/75"
                    style={{ left: `${SALES_TRACK_TODAY_PCT}%` }}
                  />
                  {segments.map((s, i) => (
                    // 흰 테 1px: 붙어 있는 두 판매가 긴 판매 하나로 보이지 않게 한다.
                    <span
                      key={i}
                      data-kind={s.kind}
                      className={cn("absolute top-1/2 h-3.5 -translate-y-1/2 rounded ring-1 ring-card", KIND_CLASS[s.kind])}
                      style={{ left: `${s.leftPct}%`, width: `${s.widthPct}%` }}
                    />
                  ))}
                </>
              )}
            </div>
          </TooltipTrigger>
          <TooltipContent side="top" align="start">
            <div className="flex flex-col gap-0.5">
              {summary.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <span className={cn(TEXT_COLUMN, "flex flex-col items-start gap-0.5 leading-tight")}>
        <span
          title={dormant ? rhythm?.note : state}
          className={cn(
            "max-w-full truncate rounded px-1.5 py-0.5 text-[10px] tabular-nums",
            dormant ? "bg-status-caution-bg font-semibold text-status-caution" : "bg-slate-100 font-medium text-slate-600",
          )}
        >
          {state}
        </span>
        <span title={second} className="max-w-full truncate text-[10px] tabular-nums text-slate-500">
          {second}
        </span>
      </span>
    </div>
  );
}

/** 머리글 아랫줄 — 두 달 간격 월 이름과 「오늘」. 행의 세로줄과 같은 자리에 선다. */
export function SellerSalesTrackScale({ now }: { now: Date }) {
  return (
    <div aria-hidden="true" className={cn(TRACK_ROW, "text-[10px] font-normal leading-none")}>
      <div className="relative h-3 min-w-0 flex-1">
        {salesTrackMonthTicks(now).map((tick) => (
          <span key={tick.label} className="absolute top-0 whitespace-nowrap text-slate-500" style={{ left: `${tick.leftPct}%` }}>
            {tick.label}
          </span>
        ))}
        <span
          className="absolute top-0 whitespace-nowrap font-bold text-primary"
          style={{ left: `${SALES_TRACK_TODAY_PCT}%` }}
        >
          오늘
        </span>
      </div>
      <span className={TEXT_COLUMN} />
    </div>
  );
}

export function SellerSalesTrackLegend() {
  return (
    <ul aria-label="막대 표시 뜻" className="flex items-center gap-3 text-xs text-slate-600">
      {KINDS.map((kind) => (
        <li key={kind} className="flex items-center gap-1.5">
          <span aria-hidden="true" className={cn("h-2.5 w-[18px] rounded-[3px]", KIND_CLASS[kind])} />
          {SALES_TRACK_KIND_LABEL[kind]}
        </li>
      ))}
    </ul>
  );
}
