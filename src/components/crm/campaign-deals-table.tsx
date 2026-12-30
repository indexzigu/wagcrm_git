"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { ClipboardList, Trash2, Loader2, Info } from "lucide-react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/format";
import type { CampaignRow, CampaignDealRow } from "@/lib/crm-types";
import { sortDealRowsByName } from "@/lib/deal-sort";
import {
  buildDealPickOptions,
  computeSupplyPrice,
  formatPartnerDealLabel,
  groupDealPickOptions,
  selectDealRowsToAdd,
  type DealDetailForPick,
  type DealPickOption,
} from "@/lib/campaign-deal-pick-options";
import { cn } from "@/lib/utils";
import {
  allocateByWeight,
  resolveSellerFeeBasisEligibility,
  sellerFeeFromBasis,
} from "@/lib/campaign-financials";
import { resolveProfitTone, PROFIT_TONE_TEXT, PROFIT_TONE_TEXT_DENSE } from "@/lib/profit-tone";
import { patchCampaign } from "@/lib/campaign-patch";
import { buildFinancialExpectation } from "@/lib/campaign-financial-guard";
import { fetchLatestCampaignRow, mergeListOnlyFields } from "@/lib/campaign-latest-row";
import { DataEmpty } from "@/components/ui/empty";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { MarketPriceMonitor } from "./market-price-monitor";
import { HelpPopover } from "./help-popover";

type CampaignDealsTableProps = {
  campaign: CampaignRow;
  onCampaignUpdated: (campaign: CampaignRow) => void;
  /** 패널이 열 때 최신 행을 확인하는 중이면 저장을 잠근다(옛 품목이 기준선이 되지 않게). */
  isFreshnessPending?: boolean;
};

/** 같은 거래처의 다른 대표 딜(「다른 딜 품목 추가」 목록). */
type PartnerDealItem = { id: string; dealName: string; brandName: string | null };

/**
 * 정산 단계 편집 안내 — **상시 표시가 아니라 설명 팝오버 안에 있다**(오너 지시 2026-08-28).
 * ⛔ 다시 카드 본문에 상시 노출로 되돌리지 말 것: 아래 표를 밀어내기만 한다.
 * ⚠️ 다만 트리거에는 caution 톤을 남긴다 — 「지금부터 스토어 자동 집계가 꺼진다」는
 *    행동 변화 고지라, 접으면서 **주의사항이 있다는 신호**까지 사라지면 정산 단계 내내
 *    한 번도 안 열어볼 수 있다(ss-ux 검토). 색은 심각도 축이다(P8 §1).
 */
const SETTLEMENT_BASIS_NOTICE =
  "정산 단계에서는 스토어 자동 집계가 더 이상 반영되지 않습니다. 여기서 수정한 품목, 주문수량, 판매가, 총 수수료율, 셀러 수수료율이 최종 정산 금액 산식에 사용됩니다. 공급가는 판매가와 총수수료율로 자동 계산됩니다.";

export function CampaignDealsTable({
  campaign,
  onCampaignUpdated,
  isFreshnessPending = false,
}: CampaignDealsTableProps) {
  const [dealOptions, setDealOptions] = useState<DealPickOption[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [partnerDeals, setPartnerDeals] = useState<PartnerDealItem[]>([]);
  const [loadingPartnerDealId, setLoadingPartnerDealId] = useState<string | null>(null);
  // 패널은 캠페인을 바꿔도 이 표를 다시 만들지 않는다 — 늦게 도착한 응답이 다른 캠페인의 표에
  // 끼어들지 않도록 「지금 보고 있는 캠페인」을 들고 있다가 응답이 오면 대조한다.
  const currentCampaignIdRef = useRef(campaign.id);
  useEffect(() => {
    currentCampaignIdRef.current = campaign.id;
  }, [campaign.id]);
  const optionsCampaignIdRef = useRef<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);

  // 로컬에서 테이블 편집 상태 관리
  const [localDeals, setLocalDeals] = useState<CampaignDealRow[]>([]);
  const isSettlementEditingStage =
    campaign.status === "SETTLEMENT_IN_PROGRESS" || campaign.status === "COMPLETED";

  // 부모 캠페인의 데이터가 변경되면 로컬 데이터 동기화
  useEffect(() => {
    let active = true;
    const run = async () => {
      await Promise.resolve(); // Defer state update
      if (active) {
        setLocalDeals(sortDealRowsByName(campaign.campaignDeals ?? []));
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [campaign.campaignDeals]);

  // 메인 딜의 전체 상세 정보(하위 옵션 포함) 조회 + 같은 거래처의 다른 대표 딜 목록
  useEffect(() => {
    let active = true;

    if (!campaign.dealId) {
      const runEmpty = async () => {
        await Promise.resolve();
        if (active) {
          setDealOptions([]);
          setPartnerDeals([]);
        }
      };
      void runEmpty();
      return () => {
        active = false;
      };
    }

    async function fetchDealDetails() {
      if (active) {
        setLoadingOptions(true);
      }
      try {
        const response = await fetch(`/api/deals/${campaign.dealId}`);
        if (!response.ok) throw new Error("판매 조건 상세 정보를 불러오지 못했습니다.");
        const data = (await response.json()) as DealDetailForPick & { partnerId?: string | null };

        if (active) {
          const mainOptions = buildDealPickOptions(data, campaign.totalMarginRate);
          const sameCampaign = optionsCampaignIdRef.current === campaign.id;
          optionsCampaignIdRef.current = campaign.id;
          // 같은 캠페인에서 다시 읽을 때(수수료율 변경 등)는 이미 불러온 다른 판매 조건 묶음을 지키고,
          // 다른 캠페인으로 넘어왔으면 통째로 바꾼다.
          setDealOptions((prev) =>
            sameCampaign
              ? [...mainOptions, ...prev.filter((option) => option.groupDealId !== data.id)]
              : mainOptions,
          );
        }

        // 기획전처럼 한 거래처의 여러 상품을 한 캠페인으로 파는 경우를 위해 같은 거래처의 다른
        // 대표 딜을 고를 수 있게 한다. 목록 실패는 품목 편집을 막지 않는다(조용히 빈 목록).
        if (data.partnerId) {
          try {
            const listResponse = await fetch(
              `/api/deals?partnerId=${encodeURIComponent(data.partnerId)}`,
            );
            const listData = listResponse.ok ? await listResponse.json() : null;
            const deals: unknown[] = Array.isArray(listData?.deals) ? listData.deals : [];
            if (active) {
              setPartnerDeals(
                deals
                  .filter(
                    (
                      deal,
                    ): deal is {
                      id: string;
                      dealName: string;
                      brandName?: string | null;
                      parentDealId?: string | null;
                    } =>
                      typeof deal === "object" &&
                      deal !== null &&
                      typeof (deal as { id?: unknown }).id === "string" &&
                      typeof (deal as { dealName?: unknown }).dealName === "string",
                  )
                  // 드랍한 판매 조건은 고를 일이 없다. 종료한 판매 조건은 같은 상품을 다시 파는 경우라 남긴다.
                  .filter(
                    (deal) =>
                      deal.id !== campaign.dealId &&
                      !deal.parentDealId &&
                      (deal as { status?: unknown }).status !== "DROPPED",
                  )
                  .map((deal) => ({
                    id: deal.id,
                    dealName: deal.dealName,
                    brandName: typeof deal.brandName === "string" ? deal.brandName : null,
                  })),
              );
            }
          } catch (listError) {
            console.error("Failed to fetch partner deals:", listError);
          }
        } else if (active) {
          setPartnerDeals([]);
        }
      } catch (err) {
        console.error("Failed to fetch deal options:", err);
      } finally {
        if (active) setLoadingOptions(false);
      }
    }

    void fetchDealDetails();
    return () => {
      active = false;
    };
  }, [campaign.id, campaign.dealId, campaign.totalMarginRate]);

  // 로컬 행 데이터 수정 핸들러
  const handleFieldChange = useCallback(
    (index: number, field: keyof CampaignDealRow, value: string | number | null) => {
      setLocalDeals((prev) => {
        const next = [...prev];
        const item = { ...next[index] };
        const valueStr = value !== null ? String(value) : "";

        if (field === "quantity") {
          const quantity = Math.max(0, parseInt(valueStr) || 0);
          item.quantity = quantity;
          // 주문수량이나 판매가 변경 시 매출액(actualSales) 자동 계산
          const sp = item.sellingPrice ?? 0;
          item.actualSales = sp * quantity;
        } else if (field === "sellingPrice") {
          const sellingPrice = Math.max(0, parseFloat(valueStr) || 0);
          item.sellingPrice = sellingPrice;
          item.costPrice = computeSupplyPrice(sellingPrice, item.feeRate ?? campaign.totalMarginRate) ?? 0;
          item.actualSales = sellingPrice * item.quantity;
        } else if (field === "actualSales") {
          item.actualSales = Math.max(0, parseFloat(valueStr) || 0);
        } else if (field === "feeRate") {
          // 수수료율은 null 허용, 0 미만 100 초과 차단
          if (valueStr === "") {
            item.feeRate = null;
          } else {
            const val = parseFloat(valueStr);
            item.feeRate = isNaN(val) ? 0 : Math.min(100, Math.max(0, val));
            item.costPrice = computeSupplyPrice(item.sellingPrice ?? 0, item.feeRate) ?? 0;
          }
        } else if (field === "sellerMarginRate") {
          if (valueStr === "") {
            item.sellerMarginRate = null;
          } else {
            const val = parseFloat(valueStr);
            item.sellerMarginRate = isNaN(val) ? 0 : Math.min(100, Math.max(0, val));
          }
        }

        next[index] = item;
        return next;
      });
    },
    [campaign.totalMarginRate]
  );

  // 품목 추가 핸들러
  const handleAddOption = useCallback(
    (optionId: string) => {
      const option = dealOptions.find((o) => o.id === optionId);
      if (!option) return;

      // 이미 추가되어 있는지 검증
      if (localDeals.some((d) => d.dealId === optionId)) {
        toast.warning("이미 등록된 상품 구성입니다.");
        return;
      }

      const newRow: CampaignDealRow = {
        id: "", // 신규 생성
        campaignId: campaign.id,
        dealId: option.id,
        dealName: option.dealName,
        rootDealId: option.groupDealId,
        quantity: 0,
        actualSales: 0,
        feeRate: option.totalCommissionRate ?? campaign.totalMarginRate,
        sellerMarginRate: campaign.sellerMarginRate,
        sellingPrice: option.sellingPrice,
        costPrice: computeSupplyPrice(
          option.sellingPrice,
          option.totalCommissionRate ?? campaign.totalMarginRate,
        ) ?? option.costPrice,
      };

      setLocalDeals((prev) => sortDealRowsByName([...prev, newRow]));
      toast.success(`"${option.dealName}"이(가) 추가되었습니다.`);
    },
    [dealOptions, localDeals, campaign.id, campaign.sellerMarginRate, campaign.totalMarginRate]
  );

  // 「다른 판매 조건 추가」 — 같은 거래처의 다른 대표 딜을 불러와 그 딜의 구성을 한 번에 담는다.
  // 이번에 팔지 않는 구성은 행에서 지우면 되고, 지운 구성은 「옵션 품목 추가」에서 다시 고를 수 있다.
  const handleAddPartnerDeal = useCallback(
    async (partnerDealId: string) => {
      const partnerDeal = partnerDeals.find((deal) => deal.id === partnerDealId);
      if (!partnerDeal) return;
      const requestCampaignId = campaign.id;
      setLoadingPartnerDealId(partnerDealId);
      try {
        const response = await fetch(`/api/deals/${partnerDealId}`);
        if (!response.ok) throw new Error("판매 조건 상세 정보를 불러오지 못했습니다.");
        const data = (await response.json()) as DealDetailForPick;
        const loaded = buildDealPickOptions(data, campaign.totalMarginRate);
        // 기다리는 사이 다른 캠페인으로 넘어갔으면 버린다(그 캠페인 표에 행이 끼면 저장 때 그리로 간다).
        if (currentCampaignIdRef.current !== requestCampaignId) return;

        setDealOptions((prev) => {
          const known = new Set(prev.map((option) => option.id));
          return [...prev, ...loaded.filter((option) => !known.has(option.id))];
        });

        const toAdd = selectDealRowsToAdd(loaded, new Set(localDeals.map((row) => row.dealId)));
        if (toAdd.length === 0) {
          toast.warning(`"${partnerDeal.dealName}"의 구성은 이미 모두 등록되어 있습니다.`);
          return;
        }
        const newRows: CampaignDealRow[] = toAdd.map((option) => ({
          id: "", // 신규 생성
          campaignId: campaign.id,
          dealId: option.id,
          dealName: option.dealName,
          rootDealId: option.groupDealId,
          quantity: 0,
          actualSales: 0,
          feeRate: option.totalCommissionRate ?? campaign.totalMarginRate,
          sellerMarginRate: campaign.sellerMarginRate,
          sellingPrice: option.sellingPrice,
          costPrice:
            computeSupplyPrice(
              option.sellingPrice,
              option.totalCommissionRate ?? campaign.totalMarginRate,
            ) ?? option.costPrice,
        }));
        setLocalDeals((prev) => {
          const present = new Set(prev.map((row) => row.dealId));
          return sortDealRowsByName([...prev, ...newRows.filter((row) => !present.has(row.dealId))]);
        });
        toast.success(
          `"${partnerDeal.dealName}" 구성 ${newRows.length}개를 추가했습니다. 저장해야 반영됩니다.`,
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "판매 조건을 불러오지 못했습니다.");
      } finally {
        setLoadingPartnerDealId(null);
      }
    },
    [partnerDeals, localDeals, campaign.id, campaign.sellerMarginRate, campaign.totalMarginRate],
  );

  // 품목 제거 핸들러
  const handleRemoveRow = useCallback((index: number) => {
    setLocalDeals((prev) => prev.filter((_, i) => i !== index));
  }, []);

  // 저장 API 전송
  const handleSave = async () => {
    setSaving(true);
    try {
      const body = {
          campaignDeals: localDeals.map((ld) => ({
            dealId: ld.dealId,
            quantity: ld.quantity,
            actualSales: ld.actualSales ?? 0,
            feeRate: ld.feeRate,
            sellerMarginRate: ld.sellerMarginRate ?? campaign.sellerMarginRate,
            costPrice: computeSupplyPrice(
              ld.sellingPrice ?? 0,
              ld.feeRate ?? campaign.totalMarginRate,
            ) ?? 0,
            sellingPrice: ld.sellingPrice,
          })),
      };
      // 낙관적 동시성 — 품목 목록은 통째로 교체되므로 「이 표가 본 품목」을 함께 보낸다. 그사이
      // 다른 화면에서 품목·수량이 바뀌었으면 서버가 409 로 저장 전체를 버린다(`campaign-financial-guard.ts`).
      // 기준선은 지금의 `campaign` 이다 — 위 동기화 effect 가 행이 바뀔 때마다 표를 그 값으로 다시 채운다.
      const expectedFinancials = buildFinancialExpectation(campaign, body);
      const result = await patchCampaign<CampaignRow>(
        campaign.id,
        expectedFinancials ? { ...body, expectedFinancials } : body,
        { fallbackError: "매출 내역 저장 실패", preferServerError: true },
      );

      if (!result.ok) {
        if (result.stale) {
          try {
            onCampaignUpdated(mergeListOnlyFields(campaign, await fetchLatestCampaignRow(campaign.id)));
            toast.error(result.error);
          } catch (refreshError) {
            console.error("[campaign-deals] 충돌 후 최신 값 재조회 실패:", refreshError);
            toast.error("정산 값이 방금 바뀌어 저장하지 않았습니다. 패널을 닫았다 다시 열어 최신 값을 확인해주세요.");
          }
          return;
        }
        throw new Error(result.error);
      }

      onCampaignUpdated(result.data);
      toast.success("매출 상세 내역이 성공적으로 저장되었습니다.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "오류가 발생했습니다.");
    } finally {
      setSaving(false);
    }
  };

  // 저장 버튼 클릭 시 정합성 검사 후 저장 진행 또는 컨펌 다이얼로그 호출
  const handleSaveClick = () => {
    const hasInconsistency = localDeals.some(
      (d) => (d.quantity === 0 && (d.actualSales ?? 0) > 0) ||
             ((d.quantity ?? 0) > 0 && d.actualSales === 0)
    );
    if (hasInconsistency) {
      setIsConfirmOpen(true);
    } else {
      void handleSave();
    }
  };

  // 수동 정산 기준액 캠페인 — 판매대행비는 품목 매출이 아니라 기준액 × 단일 요율이다
  // (저장값과 같은 SSOT 식). 품목 행은 그 금액을 품목 매출 비례로 나눠 행 합 = 합계가 되게 한다.
  const basisEligibility = resolveSellerFeeBasisEligibility({
    deals: localDeals,
    campaignSellerMarginRate: campaign.sellerMarginRate,
  });
  const basisOverrideSellerFees =
    campaign.sellerFeeBasisOverride != null && basisEligibility.eligible
      ? allocateByWeight(
          sellerFeeFromBasis(campaign.sellerFeeBasisOverride, basisEligibility.sellerRate),
          localDeals.map((deal) => deal.actualSales ?? 0),
        )
      : null;
  const dealSellerFee = (deal: CampaignDealRow, index: number) =>
    basisOverrideSellerFees
      ? basisOverrideSellerFees[index]
      : (deal.actualSales ?? 0) * ((deal.sellerMarginRate ?? campaign.sellerMarginRate ?? 0) / 100);

  // 합계 계산
  const totals = localDeals.reduce(
    (acc, cur, index) => {
      const sales = cur.actualSales ?? 0;
      const commissionRate = cur.feeRate ?? 0;
      const commission = sales * (commissionRate / 100);
      const sellerFee = dealSellerFee(cur, index);

      return {
        quantity: acc.quantity + (cur.quantity || 0),
        actualSales: acc.actualSales + sales,
        commission: acc.commission + commission,
        sellerFee: acc.sellerFee + sellerFee,
        grossProfit: acc.grossProfit + commission - sellerFee,
      };
    },
    { quantity: 0, actualSales: 0, commission: 0, sellerFee: 0, grossProfit: 0 }
  );
  const totalsGrossProfitTone = resolveProfitTone(totals.grossProfit);

  // 아직 매출 상세내역에 추가되지 않은 옵션 목록 필터링
  const availableOptions = dealOptions.filter(
    (opt) => !localDeals.some((ld) => ld.dealId === opt.id)
  );
  const availableOptionGroups = groupDealPickOptions(availableOptions);
  // 이미 구성을 불러온 딜은 다시 고를 필요가 없다 — 남은 구성은 「옵션 품목 추가」에 있다.
  const loadedGroupDealIds = new Set(dealOptions.map((option) => option.groupDealId));
  const addablePartnerDeals = partnerDeals.filter((deal) => !loadedGroupDealIds.has(deal.id));

  return (
    <div className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-soft-sm">
      {/* 폭이 모자라면 **제목을 쪼개지 말고 액션 묶음을 다음 줄로** 내린다 — 종전엔
          제목이 「매출 상 / 세 내역」으로 갈라졌다(오너 지적 2026-08-28). */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <ClipboardList className="size-4 shrink-0 text-slate-500" />
          <h3 className="whitespace-nowrap text-sm font-semibold text-foreground">
            매출 상세 내역
          </h3>
          {isSettlementEditingStage ? (
            <HelpPopover
              ariaLabel="최종 정산 기준 데이터 안내"
              title="최종 정산 기준 데이터"
              text={SETTLEMENT_BASIS_NOTICE}
              className="text-status-caution-text hover:text-status-caution"
            />
          ) : null}
        </div>

        {/* 헤더가 줄바꿈되면 이 묶음이 자기 줄에 홀로 남아 `justify-between` 이 무력해진다 —
            `ml-auto` 로 우측 정렬을 유지한다(ss-ux 검토 P2). */}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {/* 품목 추가 드롭다운 */}
          {availableOptions.length > 0 && (
            <select
              onChange={(e) => {
                if (e.target.value) {
                  handleAddOption(e.target.value);
                  e.target.value = "";
                }
              }}
              defaultValue=""
              // ⚠️ `max-w-*` 는 장식이 아니다 — 셀렉트는 **가장 긴 옵션 이름만큼** 늘어나서
              //    헤더를 통째로 밀어냈다(오너 지적 2026-08-28). 폭을 묶어 한 줄에 들어가게 한다.
              className="h-8 max-w-[168px] min-w-0 rounded-lg border border-key-edge bg-card px-2.5 py-1 text-xs text-foreground focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring bg-(image:--face-key) shadow-key"
              disabled={loadingOptions}
            >
              <option value="" disabled>
                {loadingOptions ? "판매 조건 목록 로딩 중..." : "+ 옵션 품목 추가"}
              </option>
              {availableOptionGroups.length > 1
                ? availableOptionGroups.map((group) => (
                    <optgroup key={group.groupDealId} label={group.groupLabel}>
                      {group.options.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.dealName} ({formatCurrency(opt.sellingPrice)}원)
                        </option>
                      ))}
                    </optgroup>
                  ))
                : availableOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.dealName} ({formatCurrency(opt.sellingPrice)}원)
                    </option>
                  ))}
            </select>
          )}
          {/* 다른 딜 품목 추가 — 같은 거래처의 여러 상품을 한 캠페인·한 정산으로 파는 기획전용.
              고르면 그 딜의 구성이 한 번에 행으로 들어간다(저장 전까지는 화면에만). */}
          {addablePartnerDeals.length > 0 && (
            <select
              aria-label="같은 거래처의 다른 판매 조건 추가"
              onChange={(e) => {
                if (e.target.value) {
                  void handleAddPartnerDeal(e.target.value);
                  e.target.value = "";
                }
              }}
              defaultValue=""
              className="h-8 max-w-[168px] min-w-0 rounded-lg border border-key-edge bg-card px-2.5 py-1 text-xs text-foreground focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring bg-(image:--face-key) shadow-key"
              disabled={loadingOptions || loadingPartnerDealId !== null}
            >
              <option value="" disabled>
                {loadingPartnerDealId ? "구성 불러오는 중..." : "+ 다른 판매 조건 추가"}
              </option>
              {addablePartnerDeals.map((deal) => (
                <option key={deal.id} value={deal.id}>
                  {formatPartnerDealLabel(deal.dealName, deal.brandName)}
                </option>
              ))}
            </select>
          )}
          {localDeals.length > 0 ? (
            <>
              <MarketPriceMonitor 
                // ⚠️ 알려진 한계: 다른 판매 조건에서 담아 저장한 행은 패널을 다시 열면 그 판매 조건을
                //    불러오기 전까지 고르기 목록에 없어서, 여기 가격조회는 품목 이름만으로 찾는다
                //    (단위·모델명·브랜드 없음). 밤 최저가 감시 크론은 행마다 자기 판매 조건을 읽어 영향 없다.
                items={localDeals.map((deal) => {
                  const originOpt = dealOptions.find(o => o.id === deal.dealId);
                  return {
                    id: deal.dealId,
                    name: deal.dealName,
                    searchQuery: originOpt?.searchQuery || deal.dealName,
                    sellingPrice: deal.sellingPrice ?? 0,
                    unit: originOpt?.unit,
                    expectedQuantity: originOpt?.expectedQuantity,
                    modelName: originOpt?.modelName,
                    brandName: originOpt?.brandName,
                  };
                })}
                campaignShippingFee={campaign.shippingFee}
                campaignFreeShippingThreshold={campaign.freeShippingThreshold}
              />
              <Button
                size="sm"
                onClick={handleSaveClick}
                disabled={saving || isFreshnessPending}
                title={isFreshnessPending ? "최신 값을 확인하는 중입니다" : undefined}
                className="h-8 rounded-lg px-4 text-xs font-semibold bg-primary text-primary-foreground hover:bg-primary/95 transition-colors"
              >
                {saving && <Loader2 className="mr-1.5 size-3 animate-spin" />}
                저장
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {localDeals.length === 0 ? (
        <DataEmpty
          icon={Info}
          title="등록된 매출 품목 없음"
          description={
            availableOptions.length > 0
              ? "우측 상단에서 옵션 품목을 선택하여 추가하세요."
              : "추가할 수 있는 옵션 상품 없음"
          }
        />
      ) : (
          <div className="overflow-hidden rounded-xl border border-border/60 bg-white shadow-soft-sm">
            <div className="overflow-x-auto">
                <table className="w-full table-fixed border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border/70 bg-slate-50/60 text-[10px] font-semibold text-muted-foreground">
                      <th className="w-[34%] whitespace-nowrap px-3 py-2">구성</th>
                      <th className="w-[9%] whitespace-nowrap pl-2 pr-[15px] py-2 text-right">주문수량</th>
                      <th className="w-[12%] whitespace-nowrap px-2 py-2 text-right">총거래액</th>
                      <th className="w-[12%] whitespace-nowrap px-2 py-2 text-right">수수료매출</th>
                      <th className="w-[12%] whitespace-nowrap px-2 py-2 text-right">셀러지급액</th>
                      <th className="w-[12%] whitespace-nowrap px-2 py-2 text-right">영업이익</th>
                      <th className="w-[9%] whitespace-nowrap px-2 py-2 text-center">관리</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                {localDeals.map((deal, idx) => {
                  const sales = deal.actualSales ?? 0;
                  const commission = sales * ((deal.feeRate ?? 0) / 100);
                  const sellerFee = dealSellerFee(deal, idx);
                  const grossProfit = commission - sellerFee;
                  const grossProfitTone = resolveProfitTone(grossProfit);

                  return (
                    <tr key={deal.dealId || idx} className="hover:bg-slate-50/40">
                      <td className="px-3 py-1.5 align-top font-medium text-slate-700">
                        <div className="truncate text-[11px]">{deal.dealName}</div>
                        <div className="mt-1 grid grid-cols-2 gap-1 text-[8px] leading-tight text-slate-500">
                          <MiniNumberField
                            label="판매가"
                            value={deal.sellingPrice ?? ""}
                            onChange={(value) => handleFieldChange(idx, "sellingPrice", value)}
                          />
                          <MiniNumberField
                            label="공급가"
                            value={computeSupplyPrice(deal.sellingPrice ?? 0, deal.feeRate ?? campaign.totalMarginRate) ?? deal.costPrice ?? ""}
                            readOnly
                          />
                          <MiniNumberField
                            label="총수수료율"
                            value={deal.feeRate ?? ""}
                            suffix="%"
                            step="0.1"
                            onChange={(value) => handleFieldChange(idx, "feeRate", value)}
                          />
                          <MiniNumberField
                            label="셀러수수료율"
                            value={deal.sellerMarginRate ?? campaign.sellerMarginRate ?? ""}
                            suffix="%"
                            step="0.1"
                            onChange={(value) => handleFieldChange(idx, "sellerMarginRate", value)}
                          />
                        </div>
                      </td>
                      <td className="px-2 py-1.5 text-right align-middle">
                        <input
                          type="number"
                          value={deal.quantity ?? ""}
                          onChange={(e) => handleFieldChange(idx, "quantity", e.target.value)}
                          className="h-7 w-full rounded border bg-white px-1.5 py-0.5 text-right text-[10px] font-semibold focus:outline-none focus:ring-1 focus:ring-focus-ring [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none shadow-well"
                          placeholder="0"
                          min="0"
                        />
                      </td>
                      <td className="px-1.5 py-1.5 text-right align-middle text-[10px] font-semibold tabular-nums text-slate-700">
                        {formatCurrency(sales)}
                      </td>
                      <td className="px-1.5 py-1.5 text-right align-middle text-[10px] font-medium tabular-nums text-slate-700">
                        {formatCurrency(commission)}
                      </td>
                      <td className="px-1.5 py-1.5 text-right align-middle text-[10px] font-medium tabular-nums text-money-out">
                        {formatCurrency(sellerFee)}
                      </td>
                      {/* 영업이익 = 영업 수익 − 판매대행비 로 상쇄된 **판정값**이다(P8 §1 판정축).
                          종전엔 부호와 무관하게 무조건 초록이라 적자 품목도 초록으로 보였다. 품목 행마다
                          되풀이되는 표 열이라 **밀집 강도** — 흑자는 무색, 적자만 경고색(profit-tone SSOT). */}
                      <td
                        className={cn(
                          // 흑자는 옆 칸과 같은 본문색(slate-700) — 적자 톤이 cn(twMerge)으로 이를 덮는다.
                          "px-1.5 py-1.5 text-right align-middle text-[10px] font-semibold tabular-nums text-slate-700",
                          grossProfitTone && PROFIT_TONE_TEXT_DENSE[grossProfitTone],
                        )}
                      >
                        {formatCurrency(grossProfit)}
                      </td>
                      <td className="px-2 py-1.5 text-center align-middle">
                        <div className="flex items-center justify-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveRow(idx)}
                            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-status-urgent-text transition-colors"
                            aria-label="품목 삭제"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}

                <tr className="bg-slate-50/80 text-[10px] font-bold border-t border-border/80 text-slate-900">
                  <td className="px-3 py-2">합계 (VAT 포함)</td>
                  <td className="px-2 py-2 text-right text-primary">{totals.quantity}</td>
                  <td className="px-1.5 py-2 text-right text-slate-700">{formatCurrency(totals.actualSales)}</td>
                  <td className="px-1.5 py-2 text-right text-slate-700">{formatCurrency(totals.commission)}</td>
                  <td className="px-1.5 py-2 text-right text-money-out">{formatCurrency(totals.sellerFee)}</td>
                  {/* 합계는 표당 1개뿐인 결론 값이라 **초점 강도**다(흑자 초록·적자 경고) — 품목 행만 밀집.
                      선례: campaign-side-panel 「헤더 요약값은 패널당 1개라 초점 강도다」. */}
                  <td
                    className={cn(
                      "px-1.5 py-2 text-right",
                      totalsGrossProfitTone && PROFIT_TONE_TEXT[totalsGrossProfitTone],
                    )}
                  >
                    {formatCurrency(totals.grossProfit)}
                  </td>
                  <td className="px-2 py-2"></td>
                </tr>
                  </tbody>
                </table>
          </div>
        </div>
      )}
      {/* 정합성 확인 컨펌 다이얼로그 */}
      <AlertDialog open={isConfirmOpen} onOpenChange={setIsConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>매출 데이터 정합성 확인</AlertDialogTitle>
            <AlertDialogDescription className="text-xs">
              현재 입력된 매출 데이터 중 아래와 같은 불일치가 감지되었습니다:
              <br /><br />
              <strong className="text-status-caution-text">• 주문 수량이 0인데 거래 금액이 등록되었거나, 주문 수량은 있으나 거래 금액이 0원인 품목이 존재합니다.</strong>
              <br /><br />
              이대로 저장하시겠습니까?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="text-xs">취소</AlertDialogCancel>
            <AlertDialogAction
              className="text-xs"
              onClick={() => {
                setIsConfirmOpen(false);
                void handleSave();
              }}
            >
              저장 진행
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function MiniNumberField({
  label,
  value,
  suffix,
  step,
  readOnly = false,
  onChange,
}: {
  label: string;
  value: string | number;
  suffix?: string;
  step?: string;
  readOnly?: boolean;
  onChange?: (value: string) => void;
}) {
  return (
    // 입력칸이 칩 안에 꽉 차 있어 링은 칩(라벨)이 그린다 — 입력 자체는 outline-none(P8 포커스 링 표준).
    <label
      className={cn(
        "flex min-w-0 items-center gap-0.5 rounded bg-slate-100 px-1 py-0.5",
        !readOnly && "focus-within:ring-2 focus-within:ring-focus-ring",
      )}
    >
      <span className="shrink-0 text-[8px] text-slate-500">{label}</span>
      <input
        type="number"
        value={value}
        step={step}
        min="0"
        readOnly={readOnly}
        tabIndex={readOnly ? -1 : undefined}
        onChange={(event) => onChange?.(event.target.value)}
        className={cn(
          "min-w-0 flex-1 bg-transparent text-right text-[9px] font-semibold tabular-nums text-slate-700 outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none",
          readOnly && "cursor-default text-slate-500",
        )}
      />
      {suffix ? <span className="shrink-0 text-[8px] text-slate-500">{suffix}</span> : null}
    </label>
  );
}
