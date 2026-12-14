import { getDisplayDealName } from "@/lib/deal-display";
import {
  buildSearchQuery,
  inferQuantityFromName,
  parseModelNameFromSupplementaryInfo,
  parseSearchKeywordFromSupplementaryInfo,
} from "@/lib/price-monitor/query-builder";

/**
 * 캠페인 「매출 상세 내역」 품목 고르기 목록의 한 줄.
 *
 * 한 캠페인은 대표 딜 하나에 묶이지만, 품목 줄(`CampaignDeal`)은 어느 딜이든 담을 수 있다 —
 * 여러 상품을 한 정산으로 파는 기획전(같은 거래처의 상품 여러 개, 정산·계산서·주문 파일 1건)을
 * 조합 캠페인 N개로 쪼개지 않고 캠페인 1개로 운영하기 위해서다(오너 결정 2026-12-14).
 * 그래서 고르기 목록은 딜 단위 묶음(`groupDealId`)을 가진다: 대표 딜의 구성이 첫 묶음이고,
 * 같은 거래처의 다른 딜을 불러오면 그 딜의 구성이 묶음으로 붙는다.
 */
export type DealPickOption = {
  id: string;
  dealName: string;
  searchQuery: string;
  costPrice: number;
  sellingPrice: number;
  totalCommissionRate: number | null;
  unit?: string | null;
  expectedQuantity?: number | null;
  /** AI가 추출한 모델명/모델코드(P3-2, UX1-B) — 자식(하위품목) supplementaryInfo에서 우선 파싱하고, 없으면 메인 딜로 폴백한다. */
  modelName?: string | null;
  /** 판매 조건 브랜드명(옵션은 부모 것) — 최저가 감시의 브랜드·회사 축 기본 이름. */
  brandName?: string | null;
  /** 이 구성이 속한 대표 딜 id — 고르기 목록의 묶음 기준. */
  groupDealId: string;
  /** 묶음 제목(대표 딜의 화면 이름). */
  groupLabel: string;
  /** 하위 구성이 있는 딜에서 대표 딜 자신을 뜻하는 줄인가 — 「딜 통째로 추가」 때 건너뛴다. */
  isMainOfOptionedDeal: boolean;
};

type DealDetailOption = {
  id: string;
  dealName: string;
  unit?: string | null;
  unitQuantity?: number | null;
  supplementaryInfo?: string | null;
  costPrice?: number | string | null;
  sellingPrice?: number | string | null;
  totalCommissionRate?: number | string | null;
};

/** `GET /api/deals/[id]` 응답 중 고르기 목록이 쓰는 부분. */
export type DealDetailForPick = {
  id: string;
  dealName: string;
  brandName?: string | null;
  unit?: string | null;
  unitQuantity?: number | null;
  supplementaryInfo?: string | null;
  parentDealId?: string | null;
  costPrice?: number | string | null;
  sellingPrice?: number | string | null;
  totalCommissionRate?: number | string | null;
  options?: DealDetailOption[] | null;
};

export function computeSupplyPrice(
  sellingPrice: number | null | undefined,
  commissionRate: number | null | undefined,
) {
  if (sellingPrice == null || commissionRate == null) return null;
  if (!Number.isFinite(sellingPrice) || !Number.isFinite(commissionRate)) return null;
  if (sellingPrice < 0 || commissionRate < 0 || commissionRate >= 100) return null;
  return Math.round(sellingPrice * (1 - commissionRate / 100));
}

/**
 * 딜 상세 1건 → 고르기 목록 줄들(대표 딜 자신 + 하위 구성). 검색어·수량·모델명 규칙은
 * 종전 `campaign-deals-table.tsx` 안에 있던 것을 그대로 옮겼다(동작 변화 없음).
 */
export function buildDealPickOptions(
  data: DealDetailForPick,
  campaignTotalMarginRate: number | null | undefined,
): DealPickOption[] {
  const options: DealPickOption[] = [];
  const groupDealId = data.id;
  const groupLabel = getDisplayDealName(data);
  const childOptions = Array.isArray(data.options) ? data.options : [];

  const mainBrandName = data.brandName || "";
  const mainDealName = data.dealName || "";
  // 버그② 복구: AI가 추출한 searchKeyword(supplementaryInfo JSON)를 검색쿼리의 core로
  // 사용한다. 메인 딜에서 1회 추출되며 수량을 포함하지 않는 것이 설계 의도(청사진 §설계).
  const mainSearchKeyword = parseSearchKeywordFromSupplementaryInfo(data.supplementaryInfo);
  // P3-2 + UX1-B: 모델명은 메인 딜 supplementaryInfo에서도 파싱하되, 실제로는 하위품목
  // (자식 옵션)에 붙는 경우가 대부분이라 자식 자신의 modelName을 우선 사용하고 이 값은
  // 자식에 modelName이 없을 때의 폴백으로만 쓰인다(아래 childModelName ?? mainModelName).
  const mainModelName = parseModelNameFromSupplementaryInfo(data.supplementaryInfo);

  // Major 4: 정규식 특수문자가 unit에 섞여 있어도(예: "개[") 크래시 없이 안전하게
  // 처리하도록 query-builder의 inferQuantityFromName(이미 escapeRegExp 처리됨)을 재사용한다.
  let mainParsedQuantity = data.unitQuantity;
  if (!mainParsedQuantity && data.unit) {
    const inferred = inferQuantityFromName(mainDealName, data.unit);
    if (inferred != null) {
      mainParsedQuantity = inferred;
    }
  }

  const mainRate = data.totalCommissionRate ? Number(data.totalCommissionRate) : null;
  // 메인 딜 자체도 옵션으로 추가할 수 있도록 포함
  options.push({
    id: data.id,
    dealName: groupLabel,
    searchQuery: buildSearchQuery({
      searchKeyword: mainSearchKeyword,
      brandName: mainBrandName,
      dealName: mainDealName,
      unitQuantity: mainParsedQuantity,
      unit: data.unit,
    }),
    sellingPrice: Number(data.sellingPrice || 0),
    totalCommissionRate: mainRate,
    costPrice:
      computeSupplyPrice(Number(data.sellingPrice || 0), mainRate ?? campaignTotalMarginRate) ??
      Number(data.costPrice || 0),
    unit: data.unit,
    expectedQuantity: mainParsedQuantity,
    modelName: mainModelName,
    brandName: mainBrandName || null,
    groupDealId,
    groupLabel,
    isMainOfOptionedDeal: childOptions.length > 0,
  });

  for (const opt of childOptions) {
    const combinedName = opt.dealName;
    // C1-2: 자식 자신의 unit이 null이면 부모 unit으로 폴백한다(기존 데이터 구제 —
    // 자식 unit이 비어 있어도 부모 unit 기준으로 dealName에서 수량을 역추출할 수 있다).
    const resolvedUnit = opt.unit ?? data.unit;

    let parsedQuantity = opt.unitQuantity;
    if (!parsedQuantity && resolvedUnit) {
      const inferred = inferQuantityFromName(combinedName, resolvedUnit);
      if (inferred != null) {
        parsedQuantity = inferred;
      }
    }

    // 버그③ 복구 + C1-1 쿼리 규칙 통일: core는 메인 딜의 searchKeyword(없으면
    // brandName+mainDealName 폴백)를 그대로 쓰고, childDealName/parentDealName을 전달해
    // 옵션 자신의 차별화 요소(색상/맛/구성 등)를 쿼리에 포함시킨다.
    // UX1-B 도메인 교정: 모델명은 자식 ?? 부모 순으로 해소한다.
    const childModelName = parseModelNameFromSupplementaryInfo(opt.supplementaryInfo);
    const optRate = opt.totalCommissionRate ? Number(opt.totalCommissionRate) : null;
    options.push({
      id: opt.id,
      dealName: combinedName,
      searchQuery: buildSearchQuery({
        searchKeyword: mainSearchKeyword,
        brandName: mainBrandName,
        dealName: mainDealName,
        unitQuantity: parsedQuantity,
        unit: resolvedUnit,
        childDealName: opt.dealName,
        parentDealName: mainDealName,
      }),
      sellingPrice: Number(opt.sellingPrice || 0),
      totalCommissionRate: optRate,
      costPrice:
        computeSupplyPrice(Number(opt.sellingPrice || 0), optRate ?? campaignTotalMarginRate) ??
        Number(opt.costPrice || 0),
      unit: resolvedUnit,
      expectedQuantity: parsedQuantity,
      modelName: childModelName ?? mainModelName,
      brandName: mainBrandName || null,
      groupDealId,
      groupLabel,
      isMainOfOptionedDeal: false,
    });
  }

  return options;
}

/**
 * 「다른 딜 품목 추가」로 한 딜을 통째로 담을 때 새로 들어갈 구성.
 * 하위 구성이 있으면 구성만(대표 딜 줄은 빼고), 없으면 대표 딜 한 줄. 이미 담긴 줄은 건너뛴다.
 */
export function selectDealRowsToAdd(
  dealOptions: readonly DealPickOption[],
  existingDealIds: ReadonlySet<string>,
): DealPickOption[] {
  return dealOptions.filter(
    (option) => !option.isMainOfOptionedDeal && !existingDealIds.has(option.id),
  );
}

/** 고르기 목록을 딜 묶음 순서(처음 등장 순)대로 나눈다. */
export function groupDealPickOptions(
  options: readonly DealPickOption[],
): Array<{ groupDealId: string; groupLabel: string; options: DealPickOption[] }> {
  const groups: Array<{ groupDealId: string; groupLabel: string; options: DealPickOption[] }> = [];
  const byId = new Map<string, (typeof groups)[number]>();
  for (const option of options) {
    let group = byId.get(option.groupDealId);
    if (!group) {
      group = { groupDealId: option.groupDealId, groupLabel: option.groupLabel, options: [] };
      byId.set(option.groupDealId, group);
      groups.push(group);
    }
    group.options.push(option);
  }
  return groups;
}

/**
 * 캠페인 품목에 담긴 **다른** 대표 판매 조건 id(처음 등장 순, 중복 없음). 캠페인 정보의
 * 「연결된 판매 조건」이 대표 판매 조건 하나만 보이면 여러 상품을 파는 캠페인이 한 상품짜리로
 * 읽히므로, 품목에서 이 목록을 뽑아 함께 보인다. 저장된 품목(`rootDealId` 가 있는 행)만 센다.
 */
export function listExtraRootDealIds(
  mainDealId: string | null | undefined,
  rows: ReadonlyArray<{ rootDealId?: string | null }> | null | undefined,
): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const row of rows ?? []) {
    const id = row.rootDealId;
    if (!id || id === mainDealId || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/** 「다른 판매 조건 추가」 목록 한 줄의 글자 — 이름이 비슷한 상품을 브랜드로 가른다. */
export function formatPartnerDealLabel(dealName: string, brandName: string | null | undefined): string {
  const brand = brandName?.trim();
  return brand ? `${dealName} (${brand})` : dealName;
}
