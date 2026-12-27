/**
 * 영업 관리 지표 — 전환율 · 제안에서 전환까지 걸린 날 · 판매 조건별/셀러별 전환율.
 *
 * **모든 전환율의 분모는 끝난 건(전환완료 + 드랍)이다.** 종전에는 판매 조건별·셀러별만 진행 중인
 * 건까지 분모에 넣어, 제안을 막 보낸 상대일수록 전환율이 낮게 나왔고 전체 전환율과도 뜻이 달랐다
 * (오너 승인 2026-12-28, 시안 2번). 2건 이상 문턱도 끝난 건으로 센다.
 */

/** 순위 목록에 오르는 최소 끝난 건수 — 1건짜리 0%·100% 는 비교 근거가 못 된다. */
export const MIN_FINISHED_FOR_RANKING = 2;

const DAY_MS = 24 * 3600 * 1000;
const RECENT_WINDOW_DAYS = 30;
const UNLINKED = "미연결";

/** 계산에 필요한 필드만 — 화면 행 타입(OutreachRow)에 묶지 않는다. */
export type OutreachMetricsTask = {
  status: string;
  dealId?: string | null;
  dealName?: string | null;
  sellerId?: string | null;
  sellerName?: string | null;
  proposedAt?: string | null;
  acceptedAt?: string | null;
};

export type ConversionCount = { converted: number; finished: number };

export type RankedConversion = ConversionCount & { key: string; name: string; rate: number };

export type OutreachMetrics = {
  overall: ConversionCount;
  recent: ConversionCount;
  /** 제안에서 전환까지 평균 일수(반올림 전). 셀 건이 없으면 null. */
  overallDays: number | null;
  recentDays: number | null;
  /** 전환율 높은 순. 끝난 건 {@link MIN_FINISHED_FOR_RANKING}건 이상만. */
  deals: RankedConversion[];
  sellers: RankedConversion[];
};

/**
 * 전환율 높은 순. 같은 전환율이면 끝난 건이 많은 쪽을 **자기 쪽 끝**으로 보낸다(반 이상이면 위로,
 * 반 미만이면 아래로) — 목록이 길어 가운데를 생략할 때 「9건 중 0건」이 「2건 중 0건」에 밀려 가려지지
 * 않게 하려는 것이다. 그래도 같으면 이름순이라 새로고침마다 순서가 흔들리지 않는다.
 */
function compareRanked(a: RankedConversion, b: RankedConversion): number {
  if (a.rate !== b.rate) return b.rate - a.rate;
  if (a.finished !== b.finished) {
    return a.rate >= 0.5 ? b.finished - a.finished : a.finished - b.finished;
  }
  return a.name.localeCompare(b.name, "ko") || a.key.localeCompare(b.key);
}

function rank(groups: Map<string, ConversionCount & { name: string }>): RankedConversion[] {
  return [...groups.entries()]
    .filter(([, group]) => group.finished >= MIN_FINISHED_FOR_RANKING)
    .map(([key, group]) => ({ key, ...group, rate: group.converted / group.finished }))
    .sort(compareRanked);
}

export function computeOutreachMetrics(tasks: readonly OutreachMetricsTask[], now: Date): OutreachMetrics {
  const recentFloor = now.getTime() - RECENT_WINDOW_DAYS * DAY_MS;
  const overall: ConversionCount = { converted: 0, finished: 0 };
  const recent: ConversionCount = { converted: 0, finished: 0 };
  let overallDaysSum = 0;
  let overallDaysCount = 0;
  let recentDaysSum = 0;
  let recentDaysCount = 0;
  const deals = new Map<string, ConversionCount & { name: string }>();
  const sellers = new Map<string, ConversionCount & { name: string }>();

  const add = (count: ConversionCount, isConverted: boolean) => {
    count.finished += 1;
    if (isConverted) count.converted += 1;
  };
  const addToGroup = (groups: typeof deals, key: string, name: string, isConverted: boolean) => {
    const group = groups.get(key) ?? { converted: 0, finished: 0, name };
    add(group, isConverted);
    groups.set(key, group);
  };

  for (const task of tasks) {
    const isConverted = task.status === "CONVERTED";
    if (!isConverted && task.status !== "DROPPED") continue;

    // 「최근 30일」의 기준은 끝난 날이 아니라 **제안한 날**이다(종전 기준 그대로).
    const proposedMs = task.proposedAt ? new Date(task.proposedAt).getTime() : null;
    const isRecent = proposedMs !== null && proposedMs >= recentFloor;

    add(overall, isConverted);
    if (isRecent) add(recent, isConverted);
    addToGroup(deals, task.dealId ?? task.dealName ?? UNLINKED, task.dealName || UNLINKED, isConverted);
    addToGroup(sellers, task.sellerId ?? task.sellerName ?? UNLINKED, task.sellerName || UNLINKED, isConverted);

    if (isConverted && proposedMs !== null && task.acceptedAt) {
      const days = (new Date(task.acceptedAt).getTime() - proposedMs) / DAY_MS;
      if (days >= 0) {
        overallDaysSum += days;
        overallDaysCount += 1;
        if (isRecent) {
          recentDaysSum += days;
          recentDaysCount += 1;
        }
      }
    }
  }

  return {
    overall,
    recent,
    overallDays: overallDaysCount > 0 ? overallDaysSum / overallDaysCount : null,
    recentDays: recentDaysCount > 0 ? recentDaysSum / recentDaysCount : null,
    deals: rank(deals),
    sellers: rank(sellers),
  };
}

/** 이 개수까지는 전부 보이고, 넘으면 양 끝 {@link EDGE_COUNT}개씩만 남긴다. */
const MAX_FULL_LIST = 6;
const EDGE_COUNT = 3;

/** 순위 목록을 화면에 보일 만큼 나눈다. 한 항목이 위·아래에 함께 나오지 않는다. */
export function splitRanking<T>(ranked: readonly T[]): { head: T[]; omitted: number; tail: T[] } {
  if (ranked.length <= MAX_FULL_LIST) return { head: [...ranked], omitted: 0, tail: [] };
  return {
    head: ranked.slice(0, EDGE_COUNT),
    omitted: ranked.length - EDGE_COUNT * 2,
    tail: ranked.slice(-EDGE_COUNT),
  };
}
