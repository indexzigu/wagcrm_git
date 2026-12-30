import { NextResponse } from "next/server";
import { describeErrorChain } from "@/lib/cron-error-text";
import { withSystemTaskStatus } from "@/lib/system-task-status";

// 다른 크론 라우트(enrich-references, collect-instagram 등)와 동일한 상한.
// 딜당 외부 3소스를 순차 처리하므로 전체 240초 수집 예산과 300초 런타임 상한을 명시한다.
export const maxDuration = 300;
import { getPrisma } from "@/lib/prisma";
import {
  buildMonitorWindowWhere,
  buildSearchQuery,
  inferQuantityFromName,
  resolveMonitorFields,
} from "@/lib/price-monitor/query-builder";
import { evaluateMarketPrice, type EvaluatedCandidate } from "@/lib/price-monitor/pipeline";
import { priceMonitorSnapshotRepository } from "@/repositories/priceMonitorSnapshotRepository";
import { fetchAllMarketPrices } from "@/lib/price-monitor/market-fetch";
import type { MarketSourceErrors } from "@/lib/price-monitor/source-errors";
import { createMarketSourceState, type MarketSourceStates } from "@/lib/price-monitor/source-status";
import { verifyCronAuth } from "@/lib/cron-auth";
import { buildBrandIdentities } from "@/lib/price-monitor/match-context";
import type { OwnerMatchLabel } from "@/lib/price-monitor/scoring";
import {
  BUDGET_EXPIRED_REASON,
  checkHistoryByDeal,
  isNaverFailed,
  keepsPreviousVerdict,
  orderByLastTry,
  readLastCheck,
  type DealCheckHistory,
  type LastCheck,
  type SnapshotHistoryRow,
  verdictForStorage,
} from "@/lib/price-monitor/budget-expiry";
import { checkOfficialMallPrices } from "@/lib/price-monitor/official-mall-check";
import { priceMatchLabelRepository } from "@/repositories/priceMatchLabelRepository";

// naver-order-sync/route.ts의 verifyCronAuth 패턴을 그대로 복제한다.
function todayDateKey(): string {
  // KST 기준 YYYY-MM-DD (naverOrderSnapshotRepository.markAllDirty의 toDateKey와 동형)
  const now = new Date();
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, "0");
  const d = String(kst.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function historySinceKey(dateKey: string): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - HISTORY_WINDOW_DAYS);
  return d.toISOString().slice(0, 10);
}

type MonitorTarget = {
  dealId: string;
  campaignId: string | null;
  /** 딜 자신의 dealName — 알림 제목 등 사람이 알아볼 이름에 사용(항상 자기 자신 표시명) */
  dealName: string;
  /** buildSearchQuery의 core 폴백 재료용 dealName(자식이면 부모 dealName, 청사진 §C1-1) */
  coreDealName: string;
  brandName: string | null;
  searchKeyword: string | null;
  /** AI가 추출한 모델명/모델코드(P3-2) — resolveMonitorFields가 자식??부모 순서로 해소한다. */
  modelName: string | null;
  unit: string | null;
  unitQuantity: number | null;
  sellingPrice: number;
  campaignShippingFee: number | null;
  campaignFreeShippingThreshold: number | null;
  /** 자식 딜(하위 옵션)이면 buildSearchQuery의 childDealName/parentDealName에 전달(C1-3) */
  childDealName: string | null;
  parentDealName: string | null;
  /** 오너 표시·회사 이름이 걸리는 루트 딜(옵션이면 부모). */
  rootDealId: string;
  /** 브랜드 축 정체성 이름 = 브랜드명(자식??부모) + 루트 딜의 「같은 회사로 볼 이름」. */
  brandIdentities: string[];
};

type SourceAwareMarketFetchResult = Awaited<ReturnType<typeof fetchAllMarketPrices>>;

type ProcessTargetResult = {
  verdict: string;
  sourceFailures: number;
  partial: boolean;
  unprocessed: boolean;
  allSourcesFailed: boolean;
  /** 예산 만료나 네이버 조회 실패로 확정하지 못했지만 최근 실수집 판정이 있어 그 행을 그대로 둔 경우 */
  keptPrevious: boolean;
  /** 예산 만료 행이 아닌 판정을 오늘 행으로 저장했으면 그 행(같은 딜의 뒤 대상이 덮지 않게 이력에 올린다) */
  savedRow: Omit<SnapshotHistoryRow, "dealId" | "snapshotDate"> | null;
  naverFailed: boolean;
  /** 네이버가 연속 실패해 이 대상에서는 네이버를 부르지 않았는가 */
  naverSkipped: boolean;
};

const CRON_BUDGET_MS = 240_000;
const HISTORY_WINDOW_DAYS = 7;
/**
 * 네이버 조회가 이만큼 연달아 실패하면 그 회차에서는 더 부르지 않는다. 한 건이 최대 45초라
 * 3건(135초)에서 멈춰야 나머지 대상이 다른 소스라도 전체 예산(240초) 안에 확인된다.
 */
const NAVER_FAILURE_LIMIT = 3;
const NAVER_SKIPPED_REASON = "네이버 조회가 연속 실패해 이번 회차에서는 더 부르지 않았습니다.";

type MarketFetchOutcome = {
  result: SourceAwareMarketFetchResult;
  unprocessed: boolean;
  naverSkipped: boolean;
};

function buildBudgetExpiredResult(checkedAt = new Date().toISOString()): SourceAwareMarketFetchResult {
  const errors: MarketSourceErrors = {
    naver: BUDGET_EXPIRED_REASON,
    coupang: BUDGET_EXPIRED_REASON,
    kakao: BUDGET_EXPIRED_REASON,
  };
  const sources: MarketSourceStates = {
    naver: createMarketSourceState("error", 0, checkedAt),
    coupang: createMarketSourceState("error", 0, checkedAt),
    kakao: createMarketSourceState("error", 0, checkedAt),
  };
  return { allItems: [], minItem: null, errors, sources };
}

function countSourceFailures(
  errors: Record<string, string | null | undefined> | null | undefined,
  sources: MarketSourceStates | undefined,
): number {
  if (sources) {
    return Object.values(sources).filter((source) => source.status === "error").length;
  }
  return errors ? Object.values(errors).filter((reason) => typeof reason === "string" && reason.trim()).length : 0;
}

function hasPartialSourceResult(
  errors: Record<string, string | null | undefined> | null | undefined,
  sources: MarketSourceStates | undefined,
): boolean {
  if (sources) {
    return Object.values(sources).some((source) => source.status === "error" || source.status === "disabled");
  }
  return countSourceFailures(errors, sources) > 0;
}

/**
 * 판매기간 전후 MONITOR_WINDOW_DAYS일 이내인 캠페인에 연결된 CampaignDeal 중 monitorEnabled인
 * 딜을 모니터링 대상으로 조회한다(오너 확정 2026-07-13 — 시간창 규칙·근거는 query-builder.ts의
 * buildMonitorWindowWhere 주석 참조). 기존엔 status==="ACTIVE"(수동 칸반 상태)로 게이트했으나,
 * 실제 판매기간과 분리돼 판매 직전 세팅주·마감 후 주를 놓치고 상태 미전이 시 영구 수집되는
 * 문제가 있어 날짜 기반 시간창으로 대체했다.
 *
 * searchKeyword(AI 추출 키워드)가 supplementaryInfo JSON에 없어도 brandName+dealName 폴백으로
 * query-builder가 쿼리를 만들 수 있으므로, "searchKeyword 有"는 완화해 monitorEnabled만 필터한다
 * (청사진은 "searchKeyword 有"를 명시했으나, 폴백 경로가 있는 한 아예 스킵하면 신규 딜이 영원히
 * 모니터링되지 않는다 — 다만 청사진 의도를 존중해 searchKeyword 없는 딜은 evidence에 표시만 하고
 * 대상에서 제외하지는 않는다).
 *
 * C1-3: 자식 딜(parentDealId 있음)이면 부모 딜을 join해 searchKeyword/brandName/unit을
 * "자식 ?? 부모" 순서로 해소한다(resolveMonitorFields, 순수함수 — query-builder.ts).
 */
async function fetchMonitorTargets(): Promise<MonitorTarget[]> {
  const prisma = getPrisma();

  const campaignDeals = await prisma.campaignDeal.findMany({
    where: buildMonitorWindowWhere(new Date()),
    include: {
      campaign: { select: { id: true, shippingFee: true, freeShippingThreshold: true } },
      deal: {
        select: {
          id: true,
          dealName: true,
          brandName: true,
          unit: true,
          unitQuantity: true,
          sellingPrice: true,
          supplementaryInfo: true,
          monitorEnabled: true,
          parentDealId: true,
          monitorBrandAliases: true,
          parentDeal: {
            select: {
              dealName: true,
              brandName: true,
              supplementaryInfo: true,
              unit: true,
              monitorBrandAliases: true,
            },
          },
        },
      },
    },
  });

  return campaignDeals.map((cd) => {
    const resolved = resolveMonitorFields(
      {
        dealName: cd.deal.dealName,
        brandName: cd.deal.brandName,
        unit: cd.deal.unit,
        unitQuantity: cd.deal.unitQuantity,
        supplementaryInfo: cd.deal.supplementaryInfo,
      },
      cd.deal.parentDeal
        ? {
            dealName: cd.deal.parentDeal.dealName,
            brandName: cd.deal.parentDeal.brandName,
            unit: cd.deal.parentDeal.unit,
            unitQuantity: null,
            supplementaryInfo: cd.deal.parentDeal.supplementaryInfo,
          }
        : null,
    );
    const sellingPrice = Number(cd.sellingPrice ?? cd.deal.sellingPrice ?? 0);

    return {
      dealId: cd.deal.id,
      campaignId: cd.campaign.id,
      dealName: resolved.dealName,
      coreDealName: resolved.coreDealName,
      brandName: resolved.brandName,
      searchKeyword: resolved.searchKeyword,
      modelName: resolved.modelName,
      unit: resolved.unit,
      unitQuantity: resolved.unitQuantity,
      sellingPrice,
      campaignShippingFee: cd.campaign.shippingFee != null ? Number(cd.campaign.shippingFee) : null,
      campaignFreeShippingThreshold:
        cd.campaign.freeShippingThreshold != null ? Number(cd.campaign.freeShippingThreshold) : null,
      childDealName: resolved.childDealName,
      parentDealName: resolved.parentDealName,
      rootDealId: cd.deal.parentDealId ?? cd.deal.id,
      brandIdentities: buildBrandIdentities(
        resolved.brandName,
        cd.deal.parentDeal ? cd.deal.parentDeal.monitorBrandAliases : cd.deal.monitorBrandAliases,
      ),
    };
  });
}

function computeOurTotalPrice(target: MonitorTarget): number {
  const needsShipping =
    target.campaignShippingFee != null &&
    (!target.campaignFreeShippingThreshold || target.sellingPrice < target.campaignFreeShippingThreshold);
  return target.sellingPrice + (needsShipping ? target.campaignShippingFee! : 0);
}

async function processTarget(
  target: MonitorTarget,
  snapshotDate: string,
  fetchPrices: (query: string) => Promise<MarketFetchOutcome>,
  ownerLabels: readonly OwnerMatchLabel[] = [],
  history?: DealCheckHistory,
): Promise<ProcessTargetResult> {
  // expectedQuantity는 자식 자신의 실제 표시명(target.dealName)에서 역추출한다(수량은 자식
  // 이름 자체에 리터럴로 존재). query의 core 폴백 재료는 청사진 §C1-1 규칙대로 부모
  // dealName(target.coreDealName)을 사용한다 — 자식이 아니면 둘은 항상 동일하다.
  const expectedQuantity = target.unitQuantity ?? inferQuantityFromName(target.dealName, target.unit);
  const query = buildSearchQuery({
    searchKeyword: target.searchKeyword,
    brandName: target.brandName,
    dealName: target.coreDealName,
    unitQuantity: target.unitQuantity,
    unit: target.unit,
    childDealName: target.childDealName,
    parentDealName: target.parentDealName,
  });

  const ourTotalPrice = computeOurTotalPrice(target);

  const { result: fetched, unprocessed, naverSkipped } = await fetchPrices(query);
  const { allItems, errors, sources } = fetched;

  const result = evaluateMarketPrice({
    candidates: allItems,
    targetQuery: query,
    ourTotalPrice,
    expectedUnit: target.unit,
    expectedQuantity,
    modelName: target.modelName,
    brandIdentities: target.brandIdentities,
    ownerLabels,
  });

  // 예산 만료로 "자료 없음"이 된 대상은 최근 실수집 판정을 오늘 행으로 덮지 않는다.
  // 실수집 이력이 없으면 종전대로 실패 증거 행을 남긴다(#274).
  // 모든 소스가 답을 준 "자료 없음"은 마감을 넘겨 끝났어도 진짜 결과라 저장한다.
  const expiredNoData = unprocessed && result.verdict === "NO_DATA" && countSourceFailures(errors, sources) > 0;
  // 네이버를 못 본 채 나온 "이상 없음·자료 없음"도 최근 확정 판정을 덮지 않는다. 유지할 판정이 없으면
  // 「비교불가」로 낮춰 저장하고, 네이버 없이 나온 원래 판정은 evidence 에 남긴다.
  const naverFailed = isNaverFailed({ sourceErrors: errors, sourceStates: sources });
  const storedVerdict = verdictForStorage(result.verdict, naverFailed);
  const keptPrevious = expiredNoData
    ? Boolean(history?.hasRealRow)
    : keepsPreviousVerdict(result.verdict, naverFailed, history);
  const evidence = {
    sourceErrors: errors,
    sourceStates: sources,
    ourTotalPrice,
    hasSearchKeyword: !!target.searchKeyword,
    ...(expiredNoData ? { budgetExpired: true } : {}),
    ...(naverSkipped ? { naverSkipped: true } : {}),
    ...(storedVerdict !== result.verdict ? { verdictWithoutNaver: result.verdict } : {}),
  };
  let savedRow: ProcessTargetResult["savedRow"] = null;
  if (keptPrevious && history && !expiredNoData) {
    // 판정은 그대로 두되 오늘 확인을 시도했고 네이버가 실패했다는 사실은 남긴다.
    const keptEvidence = priceMonitorSnapshotRepository.parseEvidence(history.newest) ?? {};
    const lastCheck: LastCheck = {
      date: snapshotDate,
      naverTriedOn: naverSkipped ? (readLastCheck(keptEvidence)?.naverTriedOn ?? null) : snapshotDate,
      sourceErrors: errors,
      sourceStates: sources,
    };
    await priceMonitorSnapshotRepository.updateEvidence(history.newest.id, { ...keptEvidence, lastCheck });
  }
  if (!keptPrevious) {
    const saved = await priceMonitorSnapshotRepository.upsertDaily({
      dealId: target.dealId,
      campaignId: target.campaignId,
      snapshotDate,
      searchQuery: query,
      ourUnitPrice: result.ourUnitPrice,
      minValidPrice: result.minValidItem?.totalPrice ?? null,
      verdict: storedVerdict,
      validCount: result.validCount,
      rawResults: result.allScored as EvaluatedCandidate[],
      evidence,
    });
    if (!expiredNoData) savedRow = { id: saved.id, verdict: storedVerdict, evidence };
  }

  // 위반 신호는 별도 알림을 만들지 않는다 — 홈 "최저가 방어" 카드가 이 스냅샷을
  // 직접 읽어 라이브 표시한다(알림센터 해체, 2026-07-24 오너 확정,
  // /api/price-monitoring/overview). 스냅샷 적재가 곧 신호 발행이다.

  const sourceFailures = countSourceFailures(errors, sources);
  return {
    verdict: storedVerdict,
    sourceFailures,
    partial: hasPartialSourceResult(errors, sources),
    unprocessed,
    allSourcesFailed: !Object.values(sources).some((source) => source.status === "ok" || source.status === "empty"),
    keptPrevious,
    savedRow,
    naverFailed,
    naverSkipped,
  };
}

async function handler(request: Request) {
  const deadlineAt = Date.now() + CRON_BUDGET_MS;
  if (!verifyCronAuth(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const snapshotDate = todayDateKey();
  const summary = {
    total: 0,
    OK: 0,
    TIE: 0,
    VIOLATED: 0,
    REVIEW: 0,
    NO_DATA: 0,
    failed: 0,
    sourceFailures: 0,
    partial: 0,
    unprocessed: 0,
    keptPrevious: 0,
    naverFailed: 0,
    naverSkipped: 0,
    collectionFailures: 0,
  };

  // 공식몰 확인은 다른 사이트를 읽으므로 아래 수집과 나란히 돌린다(예산을 나눠 쓰지 않게). 실패해도 던지지 않는다.
  const officialMallCheck = checkOfficialMallPrices(deadlineAt);

  try {
    const fetchedTargets = await fetchMonitorTargets();
    summary.total = fetchedTargets.length;
    // 최근 7일 이력 1회 조회 — 마지막으로 확인을 시도한 날짜가 오래된 대상부터 처리해 예산 만료가
    // 같은 대상만 반복해 굶기지 않게 하고, 만료 시 유지할 이전 판정이 있는지 판별한다.
    const historyRows = (await getPrisma().priceMonitorSnapshot.findMany({
      where: { snapshotDate: { gte: historySinceKey(snapshotDate) } },
      select: { id: true, dealId: true, snapshotDate: true, verdict: true, evidence: true },
    })) as SnapshotHistoryRow[];
    const history = checkHistoryByDeal(historyRows);
    const targets = orderByLastTry(fetchedTargets, history);
    let naverFailureStreak = 0;
    let naverStopped = false;
    const fetchCache = new Map<string, Promise<MarketFetchOutcome>>();
    const fetchPrices = (query: string): Promise<MarketFetchOutcome> => {
      if (Date.now() >= deadlineAt) {
        return Promise.resolve({
          result: buildBudgetExpiredResult(),
          unprocessed: true,
          naverSkipped: false,
        });
      }
      const cached = fetchCache.get(query);
      if (cached) return cached;
      const naverSkipped = naverStopped;
      const request = fetchAllMarketPrices(query, {
        deadlineAt,
        ...(naverSkipped ? { skipNaverReason: NAVER_SKIPPED_REASON } : {}),
      }).then((result) => {
        if (!naverSkipped) {
          const naverFailed = isNaverFailed({ sourceErrors: result.errors, sourceStates: result.sources });
          naverFailureStreak = naverFailed ? naverFailureStreak + 1 : 0;
          if (naverFailureStreak >= NAVER_FAILURE_LIMIT) naverStopped = true;
        }
        return {
          result,
          // 수집 중 예산이 만료되면 결과가 일부 저장되더라도 실행은 미완료로 보고한다.
          unprocessed: Date.now() >= deadlineAt,
          naverSkipped,
        };
      });
      fetchCache.set(query, request);
      return request;
    };

    // 순차 배치 처리(Promise.allSettled) — 외부 소스에 대한 동시 과호출 방지.
    // 동일 query는 fetchCache에서 재사용하고, 전체 예산은 fetchAllMarketPrices에 전달한다.
    const labelsByRoot = await priceMatchLabelRepository.findByRootDealIds(
      Array.from(new Set(targets.map((target) => target.rootDealId))),
    );
    const settled: PromiseSettledResult<ProcessTargetResult>[] = [];
    for (const target of targets) {
      const outcome = await Promise.allSettled([
        processTarget(target, snapshotDate, fetchPrices, labelsByRoot.get(target.rootDealId) ?? [], history.get(target.dealId)),
      ]);
      settled.push(outcome[0]);
      // 같은 딜이 여러 캠페인에 걸려 있으면 하루 1행을 함께 쓴다 — 방금 실수집한 오늘 판정을
      // 뒤에서 예산이 만료된 같은 딜의 대상이 「자료 없음」으로 덮지 않게 이력에 올린다.
      if (outcome[0].status === "fulfilled" && outcome[0].value.savedRow) {
        const row = { ...outcome[0].value.savedRow, dealId: target.dealId, snapshotDate };
        const today = checkHistoryByDeal([row]).get(target.dealId);
        if (today) history.set(target.dealId, today);
      }
    }

    for (const s of settled) {
      if (s.status === "fulfilled") {
        summary[s.value.verdict as keyof typeof summary] =
          (summary[s.value.verdict as keyof typeof summary] as number) + 1;
        summary.sourceFailures += s.value.sourceFailures;
        if (s.value.partial) summary.partial += 1;
        if (s.value.unprocessed) summary.unprocessed += 1;
        if (s.value.keptPrevious) summary.keptPrevious += 1;
        if (s.value.naverFailed) summary.naverFailed += 1;
        if (s.value.naverSkipped) summary.naverSkipped += 1;
        if (s.value.allSourcesFailed) summary.collectionFailures += 1;
      } else {
        summary.failed++;
        console.error("[cron/price-monitoring] target 처리 실패:", s.reason);
      }
    }

    const officialMall = await officialMallCheck;
    // 네이버를 멈춰서 시간 안에 끝났어도 성공으로 보고하지 않는다 — 빨리 멈추기가 고장을 숨기면 안 된다.
    const failed =
      summary.failed > 0 || summary.unprocessed > 0 || summary.collectionFailures > 0 || naverStopped;
    const failureReasons: string[] = [];
    if (summary.unprocessed > 0) {
      failureReasons.push(`예산 만료로 ${summary.unprocessed}건을 처리하지 못했습니다.`);
    } else if (summary.failed > 0 || summary.collectionFailures > 0) {
      failureReasons.push(
        `${summary.failed}건의 대상 처리 실패, ${summary.collectionFailures}건의 전체 소스 조회 실패가 발생했습니다.`,
      );
    }
    if (naverStopped) {
      failureReasons.push(`네이버 조회가 연속 실패해 멈췄고, ${summary.naverFailed}건은 네이버 가격을 확인하지 못했습니다.`);
    }
    return NextResponse.json({
      success: !failed,
      failed,
      failureReason: failureReasons.length > 0 ? failureReasons.join(" ") : undefined,
      snapshotDate,
      // 정상화 증거용 최상위 대상 수 — 래퍼(`settleIncidentsAfterSuccess`)가 읽는다. 이 작업은 `output: null` 이라
      // targets 가 있어도 산출 판정(사고 B)은 켜지지 않는다.
      targets: summary.total,
      summary,
      officialMall,
    });
  } catch (error) {
    console.error("[cron/price-monitoring] Unexpected error:", error);
    return NextResponse.json(
      { error: describeErrorChain(error) },
      { status: 500 },
    );
  }
}

export const GET = withSystemTaskStatus("price-monitoring", handler);
