"use client";

import { Fragment, useCallback, useEffect, useState, type ReactNode } from "react";
import { Link2Icon } from "lucide-react";

import { CrmShell } from "./crm-shell";
import { LinkPreviewRefresh } from "./link-preview-refresh";
import { SegmentToggle } from "./segment-toggle";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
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
import { PROFIT_TONE_TEXT_DENSE, resolveProfitTone } from "@/lib/profit-tone";
import { toKstYmd } from "@/lib/date-utils";
import { toast } from "@/lib/toast";
import type { InflowLinkRow, InflowReport, InflowStage } from "@/lib/inflow-report";

/**
 * 유입 리포트 — 발급된 단축링크를 캠페인 가로질러 본다.
 *
 * 답하려는 질문은 **"어느 셀러가, 어느 경로로 유입을 만들었는가"** 다. 사이드패널 카드가
 * "이 링크가 살아있는가"(클릭·순방문자 둘)를 답한다면, 여기는 그 위 질문이다.
 *
 * 한국 인플루언서 트래픽은 referer 가 비어 오는 경우가 대부분이라 **인앱 브라우저 판정이
 * 사실상 유입경로의 정본**이다. 이게 없으면 대부분이 "직접 유입" 으로 뭉개진다.
 */

/** 기계값 → 사람이 읽는 라벨. 없는 값은 원문 그대로 보여준다(새 채널을 숨기지 않는다). */
const CHANNEL_LABELS: Record<string, string> = {
  kakaotalk: "카카오톡",
  instagram: "인스타그램",
  facebook: "페이스북",
  naver: "네이버",
  daum: "다음",
  line: "라인",
  threads: "스레드",
  tiktok: "틱톡",
  youtube: "유튜브",
  x: "X",
  google: "구글",
  kakao: "카카오",
  webview: "인앱 브라우저",
  direct: "직접 유입",
};

const DEVICE_LABELS: Record<string, string> = {
  mobile: "모바일",
  tablet: "태블릿",
  desktop: "PC",
};

function labelOf(map: Record<string, string>, key: string) {
  return map[key] ?? key;
}

function formatDate(value: Date | string | null) {
  if (!value) return "-";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("ko-KR", {
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Seoul",
  }).format(date);
}

function formatDateTime(value: Date | string | null) {
  if (!value) return "-";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("ko-KR", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    // 24시간제 고정 — 오전/오후 글리프는 서버·브라우저의 ICU 데이터가 다르면
    // ("오전" vs "AM") 하이드레이션이 깨진다(실측: dev 서버 Node). 표 안 시각은
    // 24h 가 tabular 하게 읽히기도 한다.
    hour12: false,
    timeZone: "Asia/Seoul",
  }).format(date);
}

const nf = new Intl.NumberFormat("ko-KR");
const krw = new Intl.NumberFormat("ko-KR", { style: "currency", currency: "KRW", maximumFractionDigits: 0 });

const STAGE_GROUPS: ReadonlyArray<{ stage: InflowStage; label: string }> = [
  { stage: "silent", label: "판매 중인데 클릭 없음" },
  { stage: "selling", label: "판매중" },
  { stage: "upcoming", label: "예정" },
  { stage: "closed", label: "마감" },
  { stage: "unlinked", label: "캠페인 없는 링크" },
];

// 1280 에서 가로 스크롤 없이 들어가는 폭. 더 좁으면 표 안에서만 민다.
const ROW_GRID =
  "grid min-w-[940px] grid-cols-[minmax(180px,1.1fr)_minmax(110px,0.5fr)_minmax(280px,1.7fr)_64px_92px_104px] items-center gap-x-4 px-5";

export function InflowReportClient({ report }: { report: InflowReport }) {
  const [selected, setSelected] = useState<InflowLinkRow | null>(null);
  const [onlySelling, setOnlySelling] = useState(false);

  // 막대 높이는 화면 전체에서 한 눈금이다 — 셀러끼리 견줘지게(오너 승인 시안 2026-12-30).
  const peak = Math.max(1, ...report.links.flatMap((link) => link.dailyClicks));
  const groups = STAGE_GROUPS.map((group) => ({
    ...group,
    rows: report.links.filter((link) => link.stage === group.stage),
  })).filter(
    (group) => group.rows.length > 0 && (!onlySelling || group.stage === "silent" || group.stage === "selling"),
  );

  return (
    <CrmShell>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-5 pb-5 pt-5 md:px-8">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-ambient">
          {/* 페이지 머리(제목·설명) 없음 — 오너 디자인 방침(2026-10-21) */}
          <div className="crm-topbar flex shrink-0 items-center border-b border-border bg-card px-5 py-2">
            <SegmentToggle
              ariaLabel="링크 범위"
              options={[
                { value: "all", label: "전체" },
                { value: "selling", label: "판매중만" },
              ]}
              value={onlySelling ? "selling" : "all"}
              onValueChange={(value) => setOnlySelling(value === "selling")}
            />
          </div>

          {report.links.length === 0 ? (
            <div className="p-5">
              <EmptyState />
            </div>
          ) : groups.length === 0 ? (
            <p className="px-5 py-16 text-center text-xs text-slate-500">지금 판매 중인 링크 없음</p>
          ) : (
            <TooltipProvider delayDuration={200}>
              <div role="table" aria-label="링크별 유입" className="min-h-0 flex-1 overflow-auto">
                <div role="rowgroup" className="sticky top-0 z-10">
                  <div role="row" className={cn(ROW_GRID, "h-9 border-b border-border bg-muted text-[11px] font-medium text-slate-500")}>
                    <span role="columnheader">캠페인</span>
                    <span role="columnheader">셀러</span>
                    <span role="columnheader" aria-label="판매 시작부터 14일 동안의 클릭" className="grid grid-cols-14">
                      <span className="col-span-6">1일째</span>
                      <span className="col-span-6">7일째</span>
                      <span className="col-span-2 whitespace-nowrap text-right">14일째</span>
                    </span>
                    <span role="columnheader" className="text-right">클릭</span>
                    <span role="columnheader" className="text-right">클릭당 이익</span>
                    <span role="columnheader" className="text-right">마지막 클릭</span>
                  </div>
                </div>
                {groups.map((group) => (
                  <div role="rowgroup" key={group.stage} aria-label={group.label}>
                    <div
                      role="row"
                      className={cn(
                        "h-9 min-w-[940px] border-b border-border bg-muted/60 px-5 text-xs font-semibold",
                        group.stage === "silent" ? "text-status-caution-text" : "text-slate-800",
                      )}
                    >
                      <div role="cell" aria-colspan={6}>
                        <h2 className="flex h-9 items-center gap-2">
                          {group.label}
                          <span className="font-medium tabular-nums text-slate-500">{group.rows.length}</span>
                        </h2>
                      </div>
                    </div>
                    {group.rows.map((link) => (
                      <div
                        role="row"
                        key={link.code}
                        onClick={() => setSelected(link)}
                        className={cn(ROW_GRID, "h-13 cursor-pointer border-b border-border text-xs text-slate-700 transition-colors hover:bg-muted/40")}
                      >
                        <div role="cell" className="min-w-0">
                          {/* 행 클릭은 포인터 편의이고, 키보드 도달은 이 button 이 진다(interfaces 점검 G2).
                              stopPropagation — 행 onClick 과 이중 호출 방지. */}
                          <button
                            type="button"
                            title={`${link.campaignName ?? link.label ?? "캠페인 미연결"} · ${link.code}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelected(link);
                            }}
                            className="block max-w-full truncate rounded-sm text-left text-[13px] font-semibold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                          >
                            {link.dealName ?? link.campaignName ?? link.label ?? "캠페인 미연결"}
                          </button>
                        </div>
                        <div role="cell" className="truncate">
                          {link.sellerName ? `${link.sellerName}${link.roundNumber != null ? ` ${link.roundNumber}차` : ""}` : "—"}
                        </div>
                        <div role="cell">
                          <DailyBars link={link} peak={peak} />
                        </div>
                        <div role="cell" className="text-right text-[13px] font-semibold tabular-nums text-slate-800">
                          {nf.format(link.clicks)}
                        </div>
                        <div role="cell" className="text-right tabular-nums">
                          <Money value={link.profitPerClick} tone />
                        </div>
                        <div role="cell" className="text-right tabular-nums">
                          {link.stage === "silent" ? (
                            <CopyLinkButton url={link.shortUrl} />
                          ) : (
                            formatLastClick(link.lastClickAt, report.generatedAt)
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </TooltipProvider>
          )}
        </div>
      </div>

      <LinkDetailSheet link={selected} onOpenChange={(open) => !open && setSelected(null)} />
    </CrmShell>
  );
}

/** 오늘·어제는 말로, 그 전은 날짜로. */
function formatLastClick(value: Date | null, now: Date) {
  if (!value) return "—";
  const text = formatDateTime(value);
  const time = text.slice(-5);
  const day = toKstYmd(new Date(value));
  if (day === toKstYmd(new Date(now))) return `오늘 ${time}`;
  if (day === toKstYmd(new Date(new Date(now).getTime() - 86_400_000))) return `어제 ${time}`;
  return `${day.slice(5).replace("-", ".")} ${time}`;
}

/**
 * 판매 시작일부터 14일 동안의 날짜별 클릭. 0 은 1px 선, 아직 오지 않은 날은 빈칸이다
 * (없었던 것과 아직 모르는 것을 모양으로 가른다). 가장 많았던 날만 청록이다.
 */
function DailyBars({ link, peak }: { link: InflowLinkRow; peak: number }) {
  const days = link.dailyClicks;
  if (days.length === 0) return <span className="text-slate-500">—</span>;
  const max = Math.max(...days);
  const summary = days.map((clicks, i) => `${i + 1}일째 ${nf.format(clicks)}`).join(", ");
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div role="img" tabIndex={0} aria-label={`날짜별 클릭: ${summary}`} className="grid h-9 grid-cols-14 items-end gap-x-[3px] rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
          {days.map((clicks, i) =>
            clicks === 0 ? (
              <span key={i} className="h-px bg-slate-300" />
            ) : (
              <span
                key={i}
                className={cn("rounded-t-sm", clicks === max ? "bg-primary" : "bg-slate-400")}
                style={{ height: `${Math.max((clicks / peak) * 100, 8)}%` }}
              />
            ),
          )}
        </div>
      </TooltipTrigger>
      <TooltipContent side="top">
        <span className="grid grid-cols-[auto_auto] gap-x-3 tabular-nums">
          {days.map((clicks, i) => (
            <Fragment key={i}>
              <span>{i + 1}일째</span>
              <span className="text-right">{nf.format(clicks)}</span>
            </Fragment>
          ))}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}

function CopyLinkButton({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-8 w-20 text-xs"
      onClick={async (event) => {
        event.stopPropagation();
        try {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          toast.error("복사하지 못했습니다");
        }
      }}
    >
      <span aria-live="polite">{copied ? "복사됨" : "링크 복사"}</span>
    </Button>
  );
}

/**
 * 원 단위 금액 — 값이 없으면 **"—"**로 표기한다.
 *
 * 0 으로 접지 말 것. 리포트는 시차를 담는 물건이라(오너 2026-07-31) "아직 정산 전"과
 * "정산했는데 0원"은 전혀 다른 상태이고, 0 으로 뭉개면 그 구분이 사라진다.
 */
function Money({ value, tone = false }: { value: number | null; tone?: boolean }) {
  if (value === null) {
    // 대비 하한 준수 — P8 데이터 그리드 3단 사다리가 소극 상태의 하한을 slate-500 으로
    // 못박았고, 같은 표의 보조 셀(기간·마지막 클릭)이 이미 이 처리를 쓴다. slate-400 은
    // 흰 카드에서 2.57:1 로 AA 미달이다.
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  // ⚠️ 손익 판정색은 **부호가 뒤집힐 수 있는 값**에만 얹는다(P8: 색은 주의가 필요한
  // 소수에만). 매출은 항상 양수라 색을 주면 늘 초록이고, 그건 정보가 없는 장식이 된다.
  // 순이익만 적자로 뒤집힐 수 있으므로 그쪽만 tone 을 켠다.
  const profitTone = tone ? resolveProfitTone(value) : null;
  return (
    <span className={cn("tabular-nums", profitTone && PROFIT_TONE_TEXT_DENSE[profitTone])}>
      {krw.format(Math.round(value))}
    </span>
  );
}

/**
 * 직전 회차 대비 클릭 증감.
 *
 * 색을 쓰지 않는다 — 증감은 P8 의 5개 의미축(방향·판정·심각도·생애주기·달성) 어디에도
 * 속하지 않아서, 색을 얹으면 6번째 축을 발명하는 셈이다. 방향은 기호가 말한다.
 */
function RoundDelta({ clicks, previous }: { clicks: number; previous: number | null }) {
  if (previous === null) {
    return <span className="text-xs text-muted-foreground">비교 대상 없음</span>;
  }
  if (previous === 0) {
    // 0 으로 나누지 않는다. 직전이 0 이면 배수가 무한이라 숫자가 거짓말을 한다.
    return <span className="text-xs text-muted-foreground">직전 0회</span>;
  }
  const delta = (clicks - previous) / previous;
  const sign = delta > 0 ? "▲" : delta < 0 ? "▼" : "―";
  const percent = Math.abs(Math.round(delta * 100));
  const direction = delta > 0 ? "증가" : delta < 0 ? "감소" : "동일";
  return (
    <span
      className="text-xs tabular-nums text-muted-foreground"
      // 기호가 유일한 전달 수단이면 스크린리더에는 "위쪽 삼각형 38%" 로만 읽힌다.
      aria-label={`직전 회차 대비 ${percent}% ${direction}`}
    >
      <span aria-hidden>{sign} {percent}%</span>
    </span>
  );
}

function DetailFact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right tabular-nums text-foreground">{children}</dd>
    </div>
  );
}

function SummaryTile({
  label,
  value,
  unit,
  note,
}: {
  label: string;
  value: number;
  unit: string;
  note?: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-soft-sm">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-foreground">
        <span className="text-2xl font-semibold tabular-nums">{nf.format(value)}</span>
        <span className="ml-1 text-xs text-muted-foreground">{unit}</span>
      </p>
      {note && <p className="mt-1 text-[11px] text-slate-500">{note}</p>}
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed bg-slate-50/50 p-10 text-center">
      <Link2Icon className="size-5 text-muted-foreground" />
      <p className="text-sm font-medium text-foreground">아직 발급된 단축링크 없음</p>
      <p className="max-w-md text-xs leading-relaxed text-slate-500">
        판매 관리에서 캠페인을 열고 &ldquo;셀러 배포용 링크&rdquo; 카드에서 발급하면 여기에
        유입이 쌓입니다.
      </p>
    </div>
  );
}

type LinkStatsResponse = {
  stats: {
    totalClicks: number;
    visitDays: number;
    botClicks: number;
    byChannel: Array<{
      key: string;
      clicks: number;
      byDay: Array<{ date: string; clicks: number }>;
    }>;
    byDevice: Array<{ key: string; clicks: number }>;
    bySub: Array<{ key: string; clicks: number }>;
    byHour: Array<{ hour: number; clicks: number }>;
    byDay: Array<{
      date: string;
      clicks: number;
      uniqueVisitors: number;
      byHour: Array<{ hour: number; clicks: number }>;
    }>;
  };
};

export function LinkDetailSheet({
  link,
  onOpenChange,
}: {
  link: InflowLinkRow | null;
  onOpenChange: (open: boolean) => void;
}) {
  const [includeBots, setIncludeBots] = useState(false);
  const [data, setData] = useState<LinkStatsResponse["stats"] | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  // 닫힘 애니메이션 동안 내용이 비지 않도록 마지막 값을 스냅샷으로 유지한다(P8 Sheet 관례).
  const [snapshot, setSnapshot] = useState<InflowLinkRow | null>(null);
  useEffect(() => {
    if (link) setSnapshot(link);
  }, [link]);

  const code = link?.code;
  const load = useCallback(async () => {
    if (!code) return;
    setState("loading");
    try {
      const res = await fetch(
        `/api/tracked-links/${encodeURIComponent(code)}/stats${includeBots ? "?includeBots=1" : ""}`,
      );
      if (!res.ok) throw new Error("조회 실패");
      const body = (await res.json()) as LinkStatsResponse;
      setData(body.stats);
      setState("ready");
    } catch {
      setState("error");
    }
  }, [code, includeBots]);

  useEffect(() => {
    if (code) void load();
  }, [code, load]);

  // 링크를 바꾸면 토글은 기본값으로 되돌린다 — 앞 링크에서 켠 "봇 포함" 이 따라오면
  // 다음 링크의 숫자를 봇 포함으로 오독한다.
  useEffect(() => {
    setIncludeBots(false);
  }, [code]);

  return (
    <Sheet open={Boolean(link)} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="sm:max-w-xl">
        <SheetHeader>
          <SheetTitle className="text-sm font-bold text-slate-800">
            {snapshot?.campaignName ?? snapshot?.label ?? "링크 상세"}
          </SheetTitle>
          <SheetDescription>
            {snapshot?.sellerName ? `${snapshot.sellerName} · ` : ""}
            <span className="font-mono">{snapshot?.shortUrl}</span>
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-4 pb-6">
          {/* 소스는 `link` 가 아니라 `snapshot` 이다 — 이 시트는 닫힘 애니메이션
              동안 마지막 값을 유지하고, 새 행만 link 를 쓰면 그 줄만 먼저 사라진다. */}
          {snapshot ? (
            // key: 표시 중인 링크가 바뀌면 내부 snapshot state 를 새로 시작해야
            // 한다 — prop 은 마운트 시 1회만 소비되므로 없으면 이전 링크의
            // 제목·썸네일이 남는다.
            <LinkPreviewRefresh
              key={snapshot.code}
              code={snapshot.code}
              shortUrl={snapshot.shortUrl}
              preview={snapshot}
            />
          ) : null}

          {snapshot?.startDate ? (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
              <DetailFact label="기간">{`${formatDate(snapshot.startDate)} ~ ${formatDate(snapshot.endDate)}`}</DetailFact>
              <DetailFact label="직전 회차 대비">
                <RoundDelta clicks={snapshot.clicks} previous={snapshot.previousRoundClicks} />
              </DetailFact>
              {snapshot.expiresAt ? <DetailFact label="링크 만료">{formatDate(snapshot.expiresAt)}</DetailFact> : null}
            </dl>
          ) : null}

          <div className="flex items-center justify-between rounded-lg border border-border/70 bg-muted/30 px-3 py-2">
            <div className="flex flex-col">
              <span className="text-xs font-medium text-foreground">봇 클릭 포함</span>
              <span className="text-[11px] text-slate-500">
                {data ? `링크 미리보기 크롤러 ${nf.format(data.botClicks)}회` : "링크 미리보기 크롤러"}
              </span>
            </div>
            <Switch
              checked={includeBots}
              onCheckedChange={setIncludeBots}
              aria-label="봇 클릭 포함"
            />
          </div>

          {state === "loading" ? (
            <div className="space-y-4">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-40 w-full" />
              <Skeleton className="h-40 w-full" />
            </div>
          ) : state === "error" ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-dashed p-4">
              <span className="text-xs text-muted-foreground">상세를 불러오지 못했습니다.</span>
              <button
                type="button"
                onClick={() => void load()}
                className="rounded-md px-2 py-1 text-xs underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                다시 시도
              </button>
            </div>
          ) : data ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <SummaryTile label="클릭" value={data.totalClicks} unit="회" />
                {/* 캠페인 전 기간이라 **연인원**이다. 아래 일자별 표의 "순 방문자"만
                    진짜 사람 수다(visitorHash 에 KST 날짜가 섞여 있다). */}
                <SummaryTile label="방문 연인원" value={data.visitDays} unit="명" />
              </div>

              <SettlementSection link={snapshot} />

              <HourlySection rows={data.byHour} total={data.totalClicks} />

              <Breakdown
                title="유입 경로"
                hint="referer 가 비어 오는 경우가 많아 인앱 브라우저 판정이 정본입니다. 경로를 누르면 일자별로 펼쳐집니다."
                rows={data.byChannel.map((r) => ({ ...r, label: labelOf(CHANNEL_LABELS, r.key) }))}
                total={data.totalClicks}
              />
              <Breakdown
                title="기기"
                rows={data.byDevice.map((r) => ({ ...r, label: labelOf(DEVICE_LABELS, r.key) }))}
                total={data.totalClicks}
              />
              <Breakdown
                title="콘텐츠"
                hint="셀러가 링크 뒤에 ?s= 를 붙인 경우에만 갈립니다."
                rows={data.bySub.map((r) => ({ ...r, label: r.key }))}
                total={data.totalClicks}
                emptyText="콘텐츠 구분자를 쓴 클릭 없음"
              />
              <DailyTable rows={data.byDay} />
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/**
 * 정산 조인 — 리포트는 시차를 담는다. 아직 정산 전이면 그 사실을 말하고 0 을 만들지 않는다.
 *
 * 목록 표에는 클릭당 이익만 있다. 여기서는 지면이 있으므로
 * 매출·비용·순이익 셋을 같이 놓아 "이 셀러의 트래픽을 얼마에 사서 얼마가 남았나" 를
 * 한눈에 본다.
 */
function SettlementSection({ link }: { link: InflowLinkRow | null }) {
  if (!link) return null;

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-foreground">정산</h3>
      {link.sales === null ? (
        <p className="rounded-lg border border-dashed bg-slate-50/50 px-3 py-4 text-center text-xs text-muted-foreground">
          아직 정산 전입니다. 확정되면 수수료매출과 영업이익이 여기 붙습니다.
        </p>
      ) : (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-border/70 bg-muted/30 px-3 py-3 text-xs">
          <SettlementRow label="수수료매출" value={link.sales} />
          <SettlementRow label="클릭당 수수료매출" value={link.revenuePerClick} />
          <SettlementRow label="셀러지급액" value={link.sellerExpense} />
          <SettlementRow label="클릭당 셀러비용" value={link.costPerClick} />
          <SettlementRow label="영업이익" value={link.operatingProfit} tone />
          <SettlementRow label="클릭당 영업이익" value={link.profitPerClick} tone />
        </dl>
      )}
      {link.quantity !== null && (
        <p className="text-[11px] text-slate-500">
          확정 판매 수량 {nf.format(link.quantity)}개. 주문 건수가 아니라 수량입니다.
        </p>
      )}
    </section>
  );
}

function SettlementRow({
  label,
  value,
  tone = false,
}: {
  label: string;
  value: number | null;
  tone?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">
        <Money value={value} tone={tone} />
      </dd>
    </div>
  );
}

/**
 * 시간대별 분포 — "어느 시간대에 반응이 오는가"(다음 게시 시각 판단의 근거).
 *
 * 24칸 고정 컬럼 차트다. 분포는 **빈 시간대가 자리를 가져야** 모양이 성립하므로
 * 0인 시간대도 그린다. 시간대는 좋고 나쁨이 없는 축이라 색을 받지 않는다(P8 §4) —
 * 최다 시간대 하나만 진하게 해 "피크가 어디인가"를 읽게 한다(강조는 색상 축이 아니라
 * 명도 차이라 무지개 금지에 걸리지 않는다).
 */
function HourlySection({
  rows,
  total,
}: {
  rows: Array<{ hour: number; clicks: number }>;
  total: number;
}) {
  const max = Math.max(...rows.map((r) => r.clicks), 0);
  // 동률 피크는 전부 강조하고 캡션도 전부 말한다 — 차트가 3칸을 강조했는데 문구가
  // 1개만 언급하면 시각과 어긋난다(ss-ux 검토 P1).
  const peakHours = max > 0 ? rows.filter((r) => r.clicks === max).map((r) => r.hour) : [];
  // 막대는 hover title 에만 값을 싣는다 — 키보드·화면낭독기로는 닿지 않는다. 그래서 그림
  // 전체의 텍스트 대안(role="img" 의 aria-label)이 값을 진다. 24칸을 전부 읽히면 듣기 어려우니
  // 클릭이 있었던 시간대를 많은 순 상위 5곳까지만 말하고 나머지는 개수로 접는다.
  const activeRows = rows.filter((r) => r.clicks > 0).sort((a, b) => b.clicks - a.clicks);
  const chartSummary =
    activeRows.length === 0
      ? "시간대별 클릭 분포. 클릭이 없습니다."
      : [
          "시간대별 클릭 분포.",
          `가장 많은 시간대 ${peakHours.map((h) => `${h}시`).join("·")} ${nf.format(max)}회.`,
          `클릭이 있었던 시간대 ${activeRows.length}곳, 많은 순: ${activeRows
            .slice(0, 5)
            .map((r) => `${r.hour}시 ${nf.format(r.clicks)}회`)
            .join(", ")}${activeRows.length > 5 ? " 외" : ""}.`,
        ].join(" ");

  return (
    <section className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">시간대별</h3>
        {peakHours.length > 0 && (
          <span className="text-[10px] text-slate-500">
            가장 반응이 많은 시간대 {peakHours.map((h) => `${h}시`).join("·")} (
            {nf.format(max)}회)
          </span>
        )}
      </div>
      {total === 0 ? (
        <p className="rounded-lg border border-dashed bg-slate-50/50 px-3 py-4 text-center text-xs text-slate-500">
          아직 클릭 없음
        </p>
      ) : (
        <div className="rounded-lg border border-border/70 bg-muted/30 px-3 pb-2 pt-3">
          <div className="flex h-16 items-end gap-[3px]" role="img" aria-label={chartSummary}>
            {rows.map((row) => (
              <div
                key={row.hour}
                // h-full + items-end 가 없으면 자식의 height:% 가 auto 부모에서 0 으로
                // 풀려 막대가 아예 안 그려진다(실렌더에서 잡힌 결함).
                className="flex h-full flex-1 items-end"
                title={`${row.hour}시 ${nf.format(row.clicks)}회`}
              >
                {/* 0 과 소량을 **모양**으로 가른다(WCAG 1.4.1 · interfaces 묶음 F). 종전엔 둘 다
                    최소 4% 높이였고 구분은 색(연회색 vs 중회색)만 졌다. 이제 0 은 채운 막대가 없는
                    1px 기준선 틱이고, 1회 이상은 최소 10% 높이의 막대라 색을 못 가려도 "있다/없다"가
                    읽힌다. 명도 단(slate-400 → 피크 slate-600)은 강조 축으로 그대로 둔다. */}
                {row.clicks === 0 ? (
                  <div className="h-px w-full bg-slate-300" />
                ) : (
                  <div
                    className={cn(
                      "w-full rounded-sm",
                      row.clicks === max ? "bg-slate-600" : "bg-slate-400",
                    )}
                    style={{ height: `${Math.max((row.clicks / max) * 100, 10)}%` }}
                  />
                )}
              </div>
            ))}
          </div>
          <div className="mt-1 flex justify-between text-[10px] tabular-nums text-slate-500" aria-hidden>
            <span>0시</span>
            <span>6시</span>
            <span>12시</span>
            <span>18시</span>
            <span>23시</span>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * 분해표 — 채널·기기·콘텐츠는 **좋고 나쁨이 없는 범주**라 색을 받지 않는다(P8 §4).
 * 비율은 색이 아니라 막대 길이로 읽힌다.
 *
 * 행에 `byDay` 가 있으면(유입 경로) 클릭으로 일자별 추이가 펼쳐진다 — "이 경로가
 * 며칠까지 살아 있었나"(스토리는 하루, 피드는 며칠)를 여기서 가른다.
 */
function Breakdown({
  title,
  hint,
  rows,
  total,
  emptyText = "데이터 없음",
}: {
  title: string;
  hint?: string;
  rows: Array<{
    key: string;
    label: string;
    clicks: number;
    byDay?: Array<{ date: string; clicks: number }>;
  }>;
  total: number;
  emptyText?: string;
}) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  return (
    <section className="space-y-2">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {hint && <p className="text-[11px] leading-5 text-slate-500">{hint}</p>}
      </div>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed bg-slate-50/50 px-3 py-4 text-center text-xs text-slate-500">
          {emptyText}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map((row) => {
            const ratio = total > 0 ? row.clicks / total : 0;
            const expandable = (row.byDay?.length ?? 0) > 0;
            const expanded = expandable && expandedKey === row.key;
            const bar = (
              <>
                <span className="flex w-24 shrink-0 items-center gap-1 truncate text-left text-xs text-foreground">
                  {row.label}
                  {expandable && (
                    <span aria-hidden className="text-[10px] text-slate-500">
                      {expanded ? "▾" : "▸"}
                    </span>
                  )}
                </span>
                {/* 트랙 = 전체 클릭(100%) 기준선이라 빈 구간이 보여야 몫이 읽힌다 — slate-100 은 흰 시트 대비
                    1.10:1 로 사라져 slate-300(1.48)으로 맞춘다(과세기준매출 카드·홈 퍼널과 같은 처리).
                    채움은 범주라 무채색 유지(P8 §4)하되 slate-400 은 트랙 대비 1.77 이라 slate-500(3.21)으로. */}
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-slate-300">
                  <span
                    className="block h-full rounded-full bg-slate-500"
                    style={{ width: `${Math.max(ratio * 100, ratio > 0 ? 2 : 0)}%` }}
                  />
                </span>
                <span className="w-20 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {nf.format(row.clicks)}회 · {Math.round(ratio * 100)}%
                </span>
              </>
            );
            return (
              <li key={row.key}>
                {expandable ? (
                  <button
                    type="button"
                    onClick={() => setExpandedKey(expanded ? null : row.key)}
                    aria-expanded={expanded}
                    className="flex w-full items-center gap-3 rounded-md px-1 py-0.5 -mx-1 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    {bar}
                  </button>
                ) : (
                  <div className="flex items-center gap-3">{bar}</div>
                )}
                {expanded && row.byDay && (
                  <ul className="mt-1 space-y-1 rounded-md bg-muted/30 px-2 py-1.5">
                    {row.byDay.map((day) => {
                      const dayRatio = row.clicks > 0 ? day.clicks / row.clicks : 0;
                      return (
                        <li key={day.date} className="flex items-center gap-3">
                          <span className="w-24 shrink-0 text-[10px] tabular-nums text-slate-500">
                            {day.date.slice(5)}
                          </span>
                          {/* 펼친 하위 막대도 같은 트랙·채움 — 종전 채움 slate-300 은 새 트랙과 같은 색이라 사라진다.
                              부모·자식 구분은 채움 명도가 아니라 높이(h-2 / h-1.5)·10px 라벨·들여쓴 박스가 맡는다. */}
                          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-300">
                            <span
                              className="block h-full rounded-full bg-slate-500"
                              style={{ width: `${Math.max(dayRatio * 100, dayRatio > 0 ? 2 : 0)}%` }}
                            />
                          </span>
                          <span className="w-20 shrink-0 text-right text-[10px] tabular-nums text-muted-foreground">
                            {nf.format(day.clicks)}회
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * 일자별 표 — 행을 누르면 그 날의 시간대 기록이 펼쳐진다(구체적인 기록 확인용).
 * 시간대 상세는 클릭이 있던 시간만 나열한다 — 여기는 분포 모양이 아니라 "그날 몇 시에
 * 정확히 몇 번"이라는 장부라서, 0인 시간대 20줄이 오히려 판독을 방해한다.
 */
function DailyTable({
  rows,
}: {
  rows: Array<{
    date: string;
    clicks: number;
    uniqueVisitors: number;
    byHour: Array<{ hour: number; clicks: number }>;
  }>;
}) {
  const [expandedDate, setExpandedDate] = useState<string | null>(null);

  // 데이터가 다시 로드되면(링크 전환·봇 포함 토글·재시도 — rows 는 매 조회 새 참조다)
  // 펼친 날짜를 접는다. 펼친 채 두면 토글 전 수치로 읽은 시간대 상세가 낡은 채 남는다.
  useEffect(() => {
    setExpandedDate(null);
  }, [rows]);

  return (
    <section className="space-y-2">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-sm font-semibold text-foreground">일자별</h3>
        {rows.length > 0 && (
          <p className="text-[11px] leading-5 text-slate-500">
            날짜를 누르면 그 날의 시간대별 기록이 펼쳐집니다.
          </p>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed bg-slate-50/50 px-3 py-4 text-center text-xs text-slate-500">
          아직 클릭 없음
        </p>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border/70">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>날짜</TableHead>
                <TableHead className="text-right">클릭</TableHead>
                <TableHead className="text-right">순 방문자</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const expanded = expandedDate === row.date;
                return (
                  <Fragment key={row.date}>
                    {/* 행 클릭은 포인터 편의이고, 접근성 계약(키보드 도달·aria-expanded)은
                        날짜 셀의 실제 button 이 진다 — tr 의 암묵 role(row)에는 aria-expanded
                        가 유효하지 않다(ss-ux 검토 P0). */}
                    <TableRow
                      onClick={() => setExpandedDate(expanded ? null : row.date)}
                      className="cursor-pointer"
                    >
                      <TableCell className="text-xs">
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={(event) => {
                            // 행 onClick 과 겹치면 토글이 두 번 돌아 원위치가 된다.
                            event.stopPropagation();
                            setExpandedDate(expanded ? null : row.date);
                          }}
                          className="flex items-center gap-1 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          {row.date}
                          <span aria-hidden className="text-[10px] text-slate-500">
                            {expanded ? "▾" : "▸"}
                          </span>
                        </button>
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        {nf.format(row.clicks)}
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        {nf.format(row.uniqueVisitors)}
                      </TableCell>
                    </TableRow>
                    {expanded && (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={3} className="bg-muted/30 py-2">
                          <ul className="space-y-1">
                            {row.byHour.map((slot) => {
                              const ratio = row.clicks > 0 ? slot.clicks / row.clicks : 0;
                              return (
                                <li key={slot.hour} className="flex items-center gap-3">
                                  <span className="w-12 shrink-0 text-[10px] tabular-nums text-slate-500">
                                    {slot.hour}시
                                  </span>
                                  {/* 유입 경로 하위 막대와 같은 트랙·채움(slate-300 / slate-500, 대비 3.21). */}
                                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-300">
                                    <span
                                      className="block h-full rounded-full bg-slate-500"
                                      style={{
                                        width: `${Math.max(ratio * 100, ratio > 0 ? 2 : 0)}%`,
                                      }}
                                    />
                                  </span>
                                  <span className="w-14 shrink-0 text-right text-[10px] tabular-nums text-muted-foreground">
                                    {nf.format(slot.clicks)}회
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
