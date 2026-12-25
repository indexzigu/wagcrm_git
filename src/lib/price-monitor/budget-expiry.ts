// 크론이 "못 본 결과"를 진짜 판정과 구분하는 순수 헬퍼 — 예산 만료 행과, 네이버 조회가 실패한 채 나온 판정.
import { parseStoredJson } from "@/lib/stored-json";
import type { PriceVerdict } from "./verdict";

export const BUDGET_EXPIRED_REASON = "수집 예산이 만료되어 조회하지 못했습니다.";

export type SnapshotHistoryRow = {
  id: string;
  dealId: string;
  snapshotDate: string;
  verdict: string;
  evidence: unknown;
};

type SnapshotEvidence = {
  sourceErrors?: Record<string, unknown> | null;
  sourceStates?: Record<string, { status?: unknown; itemCount?: unknown } | null> | null;
  budgetExpired?: unknown;
  naverSkipped?: unknown;
  lastCheck?: LastCheck | null;
};

/**
 * 이전 판정을 지키느라 오늘 행을 쓰지 않은 점검의 흔적. 지킨 행의 evidence.lastCheck 에 남긴다 —
 * 흔적이 없으면 같은 대상만 매일 먼저 조회하게 되고, 홈 카드도 그날의 네이버 실패를 모른다.
 */
export type LastCheck = {
  date: string;
  /** 네이버를 실제로 부른 마지막 날짜. 연속 실패로 건너뛴 날은 갱신하지 않는다. */
  naverTriedOn: string | null;
  sourceErrors: Record<string, unknown>;
  sourceStates: Record<string, unknown>;
};

export function readLastCheck(evidence: unknown): LastCheck | null {
  const check = parseStoredJson<SnapshotEvidence>(evidence)?.lastCheck;
  return check && typeof check === "object" && typeof check.date === "string" ? check : null;
}

/**
 * 네이버 가격을 하나도 못 봤는가. 의도적으로 꺼 둔 상태(disabled)와 정상 0건(empty)은 실패가 아니다.
 * 일부 상품만 거부된 응답도 status 는 error 지만, 쓸 수 있는 가격이 남아 있으면 본 것이다.
 */
export function isNaverFailed(evidence: Pick<SnapshotEvidence, "sourceErrors" | "sourceStates"> | null | undefined): boolean {
  const state = evidence?.sourceStates?.naver;
  if (typeof state?.status === "string") {
    return state.status === "error" && !(typeof state.itemCount === "number" && state.itemCount > 0);
  }
  const reason = evidence?.sourceErrors?.naver;
  return typeof reason === "string" && reason.trim() !== "";
}

/**
 * 네이버를 못 본 채로는 확정할 수 없는 판정인가. 다른 소스에서 더 싼 같은 상품을 찾았다면(VIOLATED)
 * 네이버와 무관하게 사실이지만, 「더 싼 곳이 없다」는 네이버를 봐야 말할 수 있다.
 */
export function isInconclusiveWithoutNaver(verdict: string, naverFailed: boolean): boolean {
  return naverFailed && verdict !== "VIOLATED";
}

/**
 * 네이버를 못 본 회차의 결과 대신 이전 확정 판정을 지킬 것인가. 다른 소스에서 더 싼 후보를 찾은 「검토」는
 * 오너가 봐야 할 신호라 이전 정상·동가·자료 없음 뒤에 가리지 않는다. 이전 위반은 그대로 지킨다.
 */
export function keepsPreviousVerdict(verdict: string, naverFailed: boolean, history: DealCheckHistory | undefined): boolean {
  if (!history?.newestConclusive || !isInconclusiveWithoutNaver(verdict, naverFailed)) return false;
  return verdict !== "REVIEW" || history.newest.verdict === "VIOLATED";
}

/** 네이버 조회가 실패했으면 정상·동가를 확정하지 않고 「비교불가」로 낮춘다. 검토·위반은 그대로 둔다. */
export function verdictForStorage(verdict: PriceVerdict, naverFailed: boolean): PriceVerdict {
  return naverFailed && (verdict === "OK" || verdict === "TIE") ? "NO_DATA" : verdict;
}

/**
 * 예산 만료로 저장된 "자료 없음" 행인가. 수집 도중 만료는 소스마다 오류 문구가 달라 저장 때 남긴
 * budgetExpired 표시로 판정한다. 문구 대조는 이 표시가 생기기 전에 쌓인 행을 위한 것이다.
 */
export function isBudgetExpiredRow(row: Pick<SnapshotHistoryRow, "verdict" | "evidence">): boolean {
  if (row.verdict !== "NO_DATA") return false;
  const evidence = parseStoredJson<SnapshotEvidence>(row.evidence);
  if (evidence?.budgetExpired === true) return true;
  return Object.values(evidence?.sourceErrors ?? {}).some((reason) => reason === BUDGET_EXPIRED_REASON);
}

export type DealCheckHistory = {
  /** 예산 만료가 아닌 행이 있는가 — 있으면 만료된 회차가 그 행을 덮지 않는다. */
  hasRealRow: boolean;
  /** 화면이 읽는 최신 행. */
  newest: SnapshotHistoryRow;
  /** 최신 행이 확정 판정인가 — 네이버를 못 본 회차는 이때만 이전 판정을 지킨다. */
  newestConclusive: boolean;
  /** 네이버까지 실제로 확인을 시도한 마지막 날짜. 점검 순서의 기준이다. */
  lastTriedOn: string | null;
  /** 그 마지막 시도에서 네이버가 실패했는가. */
  lastTryFailed: boolean;
};

/**
 * 딜별 최근 점검 이력. 스냅샷은 딜마다 하루 1행(upsertDaily)이고 campaignId 는 마지막에 쓴 캠페인일 뿐이라
 * 키에 넣지 않는다 — 넣으면 여러 캠페인에 걸린 딜에서 다른 캠페인 쪽 대상이 「이력 없음」이 되어 이전 판정을 덮는다.
 */
export function checkHistoryByDeal(rows: readonly SnapshotHistoryRow[]): Map<string, DealCheckHistory> {
  const result = new Map<string, DealCheckHistory>();
  const ascending = [...rows].sort((a, b) => (a.snapshotDate < b.snapshotDate ? -1 : a.snapshotDate > b.snapshotDate ? 1 : 0));
  for (const row of ascending) {
    const evidence = parseStoredJson<SnapshotEvidence>(row.evidence);
    const expired = isBudgetExpiredRow(row);
    const naverFailed = isNaverFailed(evidence);
    const entry: DealCheckHistory = result.get(row.dealId) ?? {
      hasRealRow: false,
      newest: row,
      newestConclusive: false,
      lastTriedOn: null,
      lastTryFailed: false,
    };
    const tried = (date: string, failed: boolean) => {
      if (entry.lastTriedOn !== null && date < entry.lastTriedOn) return;
      entry.lastTriedOn = date;
      entry.lastTryFailed = failed;
    };
    entry.newest = row;
    entry.newestConclusive = !expired && !isInconclusiveWithoutNaver(row.verdict, naverFailed);
    if (!expired) {
      entry.hasRealRow = true;
      if (evidence?.naverSkipped !== true) tried(row.snapshotDate, naverFailed);
    }
    const naverTriedOn = readLastCheck(evidence)?.naverTriedOn;
    if (naverTriedOn) tried(naverTriedOn, true);
    result.set(row.dealId, entry);
  }
  return result;
}

/**
 * 마지막 시도 날짜 오름차순 — 시도한 적 없는 딜이 맨 앞. 날짜가 같으면 지난번에 네이버가 실패한 딜을 뒤로 보내,
 * 늘 실패하는 몇 건이 매번 앞에서 연속 실패를 채워 멀쩡한 딜의 네이버 조회를 막지 않게 한다.
 */
export function orderByLastTry<T extends { dealId: string; campaignId: string | null }>(
  targets: readonly T[],
  history: ReadonlyMap<string, DealCheckHistory>,
): T[] {
  const key = (target: T) => {
    const entry = history.get(target.dealId);
    return [entry?.lastTriedOn ?? "", entry?.lastTryFailed ? "1" : "0", `${target.dealId}:${target.campaignId ?? ""}`];
  };
  return [...targets].sort((a, b) => {
    const [ka, kb] = [key(a), key(b)];
    for (let i = 0; i < ka.length; i += 1) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
    return 0;
  });
}
