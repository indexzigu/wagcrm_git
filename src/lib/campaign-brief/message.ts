/**
 * 캠페인 브리핑(등록 직후)·회고(마감 뒤) 문구 — DB 도 슬랙도 모르는 순수 함수.
 *
 * 사실만 적는다: 빈 값은 0 이 아니라 「아직 없음」(지난 회차는 「기록 없음」)이고, 비교할 수 없으면 증감률을 만들지 않는다.
 * ⛔ 매출은 판매 매출(`actualSales`)이다. `settlementSales` 는 우리 몫(정산 매출)이라 섞으면 비교가 깨진다.
 * ⛔ 수수료·이익은 싣지 않는다. 「판매 수량」과 「주문 N건」은 다른 값이다(P7 Order-Count Vocabulary).
 */
import { toKstYmd } from "@/lib/date-utils";

export type PastRun = {
  roundNumber: number | null;
  startDate: Date;
  endDate: Date;
  sellerName: string;
  dealTitle: string;
  dealIds: string[];
  sales: number | null;
  quantity: number | null;
  /** 조합 멤버 중 매출이 기록되지 않은 수. */
  salesMissing: number;
};

type Period = { startDate: Date; endDate: Date };

type CommonFacts = {
  sellerName: string;
  dealTitle: string;
  roundNumber: number | null;
  /** null = 기간 미정. */
  period: Period | null;
  channelLabel: string;
  now: Date;
};

export type BriefFacts = CommonFacts & {
  sameDealSeller: PastRun[];
  otherSellers: PastRun[];
  /** 같은 셀러의 다른 상품 — 같은 조합의 기록이 없을 때만 쓴다. */
  otherDeals: PastRun[];
  pastNotes: string[];
  /** 유입 측정 주소가 준비된 캠페인 수 / 전체. */
  link: { ready: number; total: number; urls: string[] };
};

export type RetroInflow =
  | { kind: "clicks"; clicks: number }
  | { kind: "paths"; top: { path: string; ratio: number }[] }
  | { kind: "unmeasured" };

export type RetroFacts = CommonFacts & {
  dealIds: string[];
  sales: number | null;
  quantity: number | null;
  /** 조합 멤버 중 매출이 기록되지 않은 수. 0 이 아니면 매출은 합계의 일부라 지난 회차와 견주지 않는다. */
  salesMissing: number;
  /** 결과가 아직 확정되지 않았다(주문 마감이나 매출 기록 전). 자동 회고는 보내지 않는 때라 봇 조회에서만 참이다. */
  provisional: boolean;
  /** 결제 단위 주문 건수. null = 알 수 없음(브랜드몰, 주문 마감 전). */
  orders: number | null;
  previous: PastRun | null;
  inflow: RetroInflow;
  posts: number;
  /** null = 문의를 수집하지 않는 채널이거나 아직 수집 전. */
  inquiries: number | null;
  humanNotes: number;
};

export type CampaignMessage = { title: string; meta: string; lines: string[]; footer: string | null };

const NOTE_MAX_CHARS = 120;
const DAY_MS = 86_400_000;

const dotted = (date: Date) => toKstYmd(date).replaceAll("-", ".");
const won = (value: number | null, empty = "아직 없음") =>
  value === null ? empty : `${Math.round(value).toLocaleString("ko-KR")}원`;
const pieces = (value: number | null, empty = "아직 없음") =>
  value === null ? empty : `${value.toLocaleString("ko-KR")}개`;
/** 이미 끝난 지난 회차의 빈 값 — 더 채워지지 않으므로 「아직」이라 하지 않는다. */
const PAST_EMPTY = "기록 없음";

function periodText({ startDate, endDate }: Period): string {
  const [start, end] = [dotted(startDate), dotted(endDate)];
  return `${start} ~ ${start.slice(0, 4) === end.slice(0, 4) ? end.slice(5) : end}`;
}

function daysBetweenKst(from: Date, to: Date): number {
  return Math.round((Date.parse(toKstYmd(to)) - Date.parse(toKstYmd(from))) / DAY_MS);
}

function timing(period: Period, now: Date): { label: string; started: boolean } {
  const untilStart = daysBetweenKst(now, period.startDate);
  if (untilStart > 0) return { label: `시작 ${untilStart}일 전`, started: false };
  if (untilStart === 0) return { label: "오늘 시작", started: true };
  return { label: daysBetweenKst(now, period.endDate) >= 0 ? "이미 진행 중" : "종료일이 지남", started: true };
}

const roundSuffix = (round: number | null) => (round === null ? "" : ` (${round}회차)`);
const roundPrefix = (round: number | null) => (round === null ? "" : `${round}회차 `);

/** 조합의 일부 멤버만 매출이 있는 지난 회차 — 합계가 전체로 읽히지 않게 밝힌다. */
const partialNote = ({ sales, salesMissing }: PastRun) =>
  sales !== null && salesMissing > 0 ? ` (상품 ${salesMissing}개는 매출 기록 없음)` : "";

const pastLine = (run: PastRun, name?: string) =>
  `   ${name ? `${name} ` : ""}${roundPrefix(run.roundNumber)}${periodText(run)} · 매출 ${won(run.sales, PAST_EMPTY)} · 판매 수량 ${pieces(run.quantity, PAST_EMPTY)}${partialNote(run)}`;

function oneLine(note: string): string {
  const flat = note.replace(/\s+/g, " ").trim();
  return flat.length > NOTE_MAX_CHARS ? `${flat.slice(0, NOTE_MAX_CHARS)}…` : flat;
}

function dateWarning(period: Period | null): string[] {
  return period && period.startDate > period.endDate ? ["• 시작일이 종료일보다 늦습니다. 날짜를 확인해 주세요"] : [];
}

export function buildBriefMessage(facts: BriefFacts): CampaignMessage {
  const when = facts.period ? timing(facts.period, facts.now) : null;
  const lines = dateWarning(facts.period);
  if (facts.sameDealSeller.length > 0) {
    lines.push("• 같은 상품·셀러 지난 판매", ...facts.sameDealSeller.map((run) => pastLine(run)));
  } else {
    lines.push("• 이 셀러가 같은 상품을 판 끝난 기록이 없습니다");
    if (facts.otherDeals.length > 0) {
      lines.push("• 이 셀러의 다른 상품", ...facts.otherDeals.map((run) => pastLine(run, run.dealTitle)));
    }
  }
  if (facts.otherSellers.length > 0) {
    lines.push("• 같은 상품 다른 셀러", ...facts.otherSellers.map((run) => pastLine(run, run.sellerName)));
  }
  for (const note of facts.pastNotes) lines.push(`• 지난 회차 메모: "${oneLine(note)}"`);

  const { ready, total, urls } = facts.link;
  if (ready === 0) {
    lines.push(
      when?.started
        ? "• 유입 측정 주소: CRM에 없음. 지금 만들면 그 뒤 유입부터 남습니다"
        : "• 유입 측정 주소: CRM에 없음. 시작 전에 만들어야 어디서 들어왔는지 남습니다",
    );
  } else if (ready < total) {
    lines.push(`• 유입 측정 주소: 상품 ${total}개 중 ${ready}개만 있음`);
  } else {
    lines.push(`• 유입 측정 주소: 있음${urls.length > 0 ? ` (${urls.join(", ")})` : ""}`);
  }

  return {
    title: `새 캠페인 등록: ${facts.sellerName} × ${facts.dealTitle}${roundSuffix(facts.roundNumber)}`,
    meta: [facts.period ? periodText(facts.period) : "기간 미정", facts.channelLabel, when?.label].filter(Boolean).join(" · "),
    lines,
    footer: null,
  };
}

function comparisonLine(facts: RetroFacts): string {
  const { previous } = facts;
  if (!previous) return "• 비교할 지난 회차가 없습니다";
  const label = `지난 회차(${roundPrefix(previous.roundNumber)}${periodText(previous)})`;
  const sameDeals = [...previous.dealIds].sort().join() === [...facts.dealIds].sort().join();
  const complete = !facts.provisional && facts.salesMissing === 0 && previous.salesMissing === 0;
  if (sameDeals && complete && facts.sales !== null && previous.sales !== null && previous.sales > 0) {
    const percent = Math.round(((facts.sales - previous.sales) / previous.sales) * 100);
    return `• ${label}보다 매출 ${percent >= 0 ? "+" : ""}${percent}%`;
  }
  return `• ${label}: 매출 ${won(previous.sales, PAST_EMPTY)}${partialNote(previous)}${sameDeals ? "" : " (상품 구성이 달라 비율은 비교하지 않음)"}`;
}

function inflowLine(inflow: RetroInflow): string {
  if (inflow.kind === "clicks") return `• 유입: 단축링크 클릭 ${inflow.clicks.toLocaleString("ko-KR")}회`;
  if (inflow.kind === "paths") {
    return `• 유입(주문 기준): ${inflow.top.map(({ path, ratio }) => `${path} ${Math.round(ratio)}%`).join(" · ")}`;
  }
  return "• 유입: CRM에 집계된 값 없음";
}

export function buildRetroMessage(facts: RetroFacts): CampaignMessage {
  const totals = [`매출 ${won(facts.sales)}`, `판매 수량 ${pieces(facts.quantity)}`];
  if (facts.orders !== null) totals.push(`주문 ${facts.orders.toLocaleString("ko-KR")}건`);
  const lines = [...dateWarning(facts.period), `• ${totals.join(" · ")}`];
  if (facts.sales !== null && facts.salesMissing > 0) {
    lines.push(`• 매출이 0이거나 기록되지 않은 상품이 ${facts.salesMissing}개 있어 위 매출은 전체가 아닐 수 있습니다`);
  }
  if (facts.provisional) lines.push("• 아직 확정 전입니다(주문 마감이나 매출 기록이 끝나지 않음). 매출이 더 바뀔 수 있습니다");
  lines.push(comparisonLine(facts), inflowLine(facts.inflow));
  if (facts.posts > 0) lines.push(`• 홍보 게시물: ${facts.posts}건 등록`);
  if (facts.inquiries !== null) lines.push(`• 상품 문의: ${facts.inquiries}건`);
  const missing = [facts.posts === 0 && "홍보 게시물", facts.humanNotes === 0 && "메모"].filter(Boolean);
  if (missing.length > 0) lines.push(`• 기록이 없는 것: ${missing.join(" · ")}`);
  return {
    title: `캠페인 정리: ${facts.sellerName} × ${facts.dealTitle}${roundSuffix(facts.roundNumber)}`,
    meta: [facts.period ? periodText(facts.period) : "기간 미정", facts.channelLabel].join(" · "),
    lines,
    footer: `${dotted(facts.now)} 기준 · 취소·반품에 따라 바뀔 수 있음`,
  };
}

/** 캠페인 메모·봇 답변용 평문. */
export function toNoteText({ title, meta, lines, footer }: CampaignMessage): string {
  return [title, meta, "", ...lines, ...(footer ? ["", footer] : [])].join("\n");
}

const slackEscape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function toSlackText(message: CampaignMessage, campaignUrl: string): string {
  const [title, ...rest] = toNoteText(message).split("\n");
  return [`*${slackEscape(title)}*`, ...rest.map(slackEscape), `<${campaignUrl}|캠페인 열기>`].join("\n");
}
