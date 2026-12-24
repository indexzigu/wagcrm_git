// 크론이 "못 본 결과"를 진짜 판정과 구분하는 순수 헬퍼 — 예산 만료 행과, 네이버 조회가 실패한 채 나온 판정.
import { parseStoredJson } from "@/lib/stored-json";
import type { PriceVerdict } from "./verdict";

export const BUDGET_EXPIRED_REASON = "수집 예산이 만료되어 조회하지 못했습니다.";

export type SnapshotHistoryRow = {
  dealId: string;
  snapshotDate: string;
  verdict: string;
  evidence: unknown;
};

type SnapshotEvidence = {
  sourceErrors?: Record<string, unknown> | null;
  sourceStates?: Record<string, { status?: unknown } | null> | null;
  budgetExpired?: unknown;
};

/** 네이버 조회가 실패했는가. 의도적으로 꺼 둔 상태(disabled)와 정상 0건(empty)은 실패가 아니다. */
export function isNaverFailed(evidence: Pick<SnapshotEvidence, "sourceErrors" | "sourceStates"> | null | undefined): boolean {
  const status = evidence?.sourceStates?.naver?.status;
  if (typeof status === "string") return status === "error";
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

/**
 * 딜별 마지막 실수집 행 날짜. 실수집 행이 없는 딜은 맵에 없다.
 * 네이버 조회가 실패해 확정하지 못한 행도 실수집으로 세지 않는다 — 그 행을 근거로 이전 판정을 지키면 안 된다.
 * 스냅샷은 딜마다 하루 1행(upsertDaily)이고 campaignId 는 마지막에 쓴 캠페인일 뿐이라 키에 넣지 않는다 —
 * 넣으면 여러 캠페인에 걸린 딜에서 다른 캠페인 쪽 대상이 「이력 없음」이 되어 이전 판정을 덮는다.
 */
export function lastRealDateByDeal(rows: readonly SnapshotHistoryRow[]): Map<string, string> {
  const result = new Map<string, string>();
  for (const row of rows) {
    if (isBudgetExpiredRow(row)) continue;
    if (isInconclusiveWithoutNaver(row.verdict, isNaverFailed(parseStoredJson<SnapshotEvidence>(row.evidence)))) continue;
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
