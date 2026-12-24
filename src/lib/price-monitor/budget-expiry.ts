// 크론 예산 만료 처리용 순수 헬퍼 — 만료로 생긴 "자료 없음" 행을 실수집 행과 구분한다.
export const BUDGET_EXPIRED_REASON = "수집 예산이 만료되어 조회하지 못했습니다.";

export type SnapshotHistoryRow = {
  dealId: string;
  snapshotDate: string;
  verdict: string;
  evidence: unknown;
};

type SnapshotEvidence = { sourceErrors?: Record<string, unknown>; budgetExpired?: unknown };

function parseEvidence(value: unknown): SnapshotEvidence | null {
  if (value == null) return null;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as SnapshotEvidence;
    } catch {
      return null;
    }
  }
  return typeof value === "object" ? (value as SnapshotEvidence) : null;
}

/**
 * 예산 만료로 저장된 "자료 없음" 행인가. 수집 도중 만료는 소스마다 오류 문구가 달라 저장 때 남긴
 * budgetExpired 표시로 판정한다. 문구 대조는 이 표시가 생기기 전에 쌓인 행을 위한 것이다.
 */
export function isBudgetExpiredRow(row: Pick<SnapshotHistoryRow, "verdict" | "evidence">): boolean {
  if (row.verdict !== "NO_DATA") return false;
  const evidence = parseEvidence(row.evidence);
  if (evidence?.budgetExpired === true) return true;
  return Object.values(evidence?.sourceErrors ?? {}).some((reason) => reason === BUDGET_EXPIRED_REASON);
}

/**
 * 딜별 마지막 실수집 행 날짜. 실수집 행이 없는 딜은 맵에 없다.
 * 스냅샷은 딜마다 하루 1행(upsertDaily)이고 campaignId 는 마지막에 쓴 캠페인일 뿐이라 키에 넣지 않는다 —
 * 넣으면 여러 캠페인에 걸린 딜에서 다른 캠페인 쪽 대상이 「이력 없음」이 되어 이전 판정을 덮는다.
 */
export function lastRealDateByDeal(rows: readonly SnapshotHistoryRow[]): Map<string, string> {
  const result = new Map<string, string>();
  for (const row of rows) {
    if (isBudgetExpiredRow(row)) continue;
    const prev = result.get(row.dealId);
    if (prev === undefined || row.snapshotDate > prev) result.set(row.dealId, row.snapshotDate);
  }
  return result;
}

/** 마지막 실수집 날짜 오름차순 — 이력 없는 딜이 맨 앞, 동률은 dealId·campaignId 순. */
export function orderByLastRealDate<T extends { dealId: string; campaignId: string | null }>(
  targets: readonly T[],
  lastReal: ReadonlyMap<string, string>,
): T[] {
  return [...targets].sort((a, b) => {
    const da = lastReal.get(a.dealId) ?? "";
    const db = lastReal.get(b.dealId) ?? "";
    if (da !== db) return da < db ? -1 : 1;
    const ka = `${a.dealId}:${a.campaignId ?? ""}`;
    const kb = `${b.dealId}:${b.campaignId ?? ""}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}
