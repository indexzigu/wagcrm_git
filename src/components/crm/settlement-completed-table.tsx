"use client";

import { CURRENT_ROW_CLASS } from "./docked-pane";
import { FileSpreadsheet } from "lucide-react";
import { Photo } from "@/components/mobile/mobile-campaign-parts";
import { DataEmpty } from "@/components/ui/empty";
import { formatDate } from "@/lib/format";
import type { CampaignRow } from "@/lib/crm-types";
import type { SettlementReportCampaign } from "@/lib/settlement-report";
import { isIndividualSeller } from "@/lib/seller-tax-utils";
import { resolveProfitTone, PROFIT_TONE_TEXT_DENSE } from "@/lib/profit-tone";
import {
  settlementCheckboxCol,
  settlementFluidCol,
  settlementTableStyle,
} from "./settlement-table-layout";
import { ListSkeleton } from "@/components/crm/list-skeleton";
import { periodText } from "@/components/crm/settlement-table";

interface SettlementCompletedTableProps {
  campaigns: CampaignRow[];
  /** 옆 정보 칸이 열려 있는가 — 브랜드·거래처·공제세액·기타비용 열을 접는다(칸에 있다). */
  docked?: boolean;
  /** 옆 정보 칸에 열려 있는 캠페인. */
  currentId?: string;
  reportCampaigns: SettlementReportCampaign[];
  onSelectCampaign: (campaign: CampaignRow) => void;
  loading?: boolean;
  /**
   * 선택 상태는 **페이지가 소유한다** — 진행 중 표와 하나의 하단 액션 바를 공유하기
   * 위해서다(표마다 자기 바를 띄우면 `position: fixed` 라 서로 겹친다). 그래서 두 표는
   * 같은 3개 prop 을 받는다(`SettlementTable` 과 동일 계약).
   */
  selectedIds: string[];
  onToggleRow: (campaignId: string, checked: boolean) => void;
  onToggleAll: (campaignIds: string[], checked: boolean) => void;
}

const formatCurrency = (val: number | null | undefined) => {
  if (val == null) return "-";
  return Math.round(Number(val)).toLocaleString();
};

export function SettlementCompletedTable({
  campaigns,
  docked = false,
  currentId,
  reportCampaigns,
  onSelectCampaign,
  loading = false,
  selectedIds,
  onToggleRow,
  onToggleAll,
}: SettlementCompletedTableProps) {
  // reportCampaigns를 ID로 빠르게 매핑하기 위한 맵
  const reportMap = new Map(reportCampaigns.map((rc) => [rc.id, rc]));
  const isAllSelected =
    campaigns.length > 0 && campaigns.every((campaign) => selectedIds.includes(campaign.id));

  return (
    <div className="relative flex flex-col min-h-[150px]">
      {loading ? (
        <ListSkeleton
          label="정산완료 목록 불러오는 중"
          rows={4}
          rowClassName="h-10"
          className="p-4"
        />
      ) : campaigns.length === 0 ? (
        <DataEmpty
          icon={FileSpreadsheet}
          // 빈 목록은 짧은 명사구 한 줄이다(오너 확정 2026-10-08 D5) — 제목을 되풀이하던 설명 줄은 뺐다.
          title="정산완료 캠페인 없음"
          className="flex-1 justify-center py-16"
        />
      ) : (
        <div>
          <div className="overflow-x-auto pt-1">
            {/* 폭 규약의 정본은 `settlement-table-layout.ts` 다 — 진행 표와 **같은 모듈**을 써야
                체크박스 폭·캠페인명 시작 좌표·오른쪽 끝이 어긋나지 않는다.
                🪤 종전 `max-w-[1060px]` 상한은 제거됐다(오너 요청 2026-08-28) — 근거는 그 모듈 주석. */}
            <table
              className="w-full border-collapse text-left text-xs table-fixed"
              style={settlementTableStyle(docked)}
            >
              <colgroup>
                {/* ⛔ **모든 열에 폭을 지정하지 말 것** — `table-fixed w-full` 은 지정폭 합이
                    컨테이너보다 작으면 남는 폭을 **전 열에 비례 배분**한다. 그래서 48px 체크박스
                    열이 54px 로 부풀어 진행 목록과 캠페인명 시작 좌표가 6px 어긋났다(오너 신고
                    2026-08-25, 실측 1124px 컨테이너에서 48→54 · 캠페인명 left 166 vs 172).
                    🪤 **종전 이 자리의 「진행 목록은 총폭이 컨테이너를 넘어 스크롤 = 선언폭 유지」는
                    이제 틀렸다** — 2026-08-26 아이콘화로 그 표도 994px 로 줄어 같은 비례 배분에
                    걸렸고(1600px 에서 체크박스 63.59px 실측), 그래서 그쪽도 캠페인명을 폭 미지정
                    흡수 열로 바꿨다. **두 표 모두 흡수 열 규약을 쓴다** — 한쪽만 되돌리면 갈린다.
                    처방은 **흡수 열 하나를 폭 미지정으로 두는 것**이다 — CSS 표 사양상 폭이
                    지정되지 않은 열이 하나라도 있으면 남는 폭은 그 열로만 가고 나머지는 선언폭을
                    정확히 유지한다. 흡수 열로 캠페인명을 고른 이유: 좌측 정렬 + truncate 라
                    넓어지면 이름이 더 보이고(현재 잘리는 표다) 좁아져도 레이아웃이 깨지지 않는다. */}
                <col style={settlementCheckboxCol} />
                <col />
                {/* 금액 8열은 **여백(px-2)과 선언폭이 한 벌**이다 — 여백만 늘리면 금액이 잘리고, 폭만 늘리면
                    캠페인명이 좁아진다. 「영업이익률」·「수수료매출」은 헤더가 내용보다 길어 헤더 필요폭이 하한이다.
                    옆 정보 칸이 열려도 줄끼리 비교하는 금액은 남기고 브랜드·거래처·공제세액·기타비용만 접는다. */}
                {docked ? null : (
                  <>
                    <col style={settlementFluidCol(80)} />
                    <col style={settlementFluidCol(80)} />
                  </>
                )}
                <col style={settlementFluidCol(80, docked)} />
                <col style={settlementFluidCol(76, docked)} />
                <col style={settlementFluidCol(76, docked)} />
                <col style={settlementFluidCol(68, docked)} />
                {docked ? null : (
                  <>
                    <col style={settlementFluidCol(64)} />
                    <col style={settlementFluidCol(58)} />
                  </>
                )}
                <col style={settlementFluidCol(70, docked)} />
                <col style={settlementFluidCol(82, docked)} />
              </colgroup>
              <thead>
                <tr className="border-b border-border text-muted-foreground [&>th]:font-medium select-none">
                  <th className="px-4 py-3 text-center">
                    <input
                      type="checkbox"
                      checked={isAllSelected}
                      onChange={(event) =>
                        onToggleAll(campaigns.map((campaign) => campaign.id), event.target.checked)
                      }
                      className="size-4 cursor-pointer rounded border-slate-300 text-primary focus:ring-focus-ring"
                      aria-label="모든 정산 완료 항목 선택"
                    />
                  </th>
                  <th className="px-4 py-3">캠페인명</th>
                  {docked ? null : (
                    <>
                      <th className="px-4 py-3">브랜드</th>
                      <th className="px-4 py-3">거래처</th>
                    </>
                  )}
                  <th className="px-2 py-3 text-right">총거래액</th>
                  <th className="px-2 py-3 text-right">수수료매출</th>
                  <th className="px-2 py-3 text-right">셀러지급액</th>
                  <th className="px-2 py-3 text-right">운영비</th>
                  {docked ? null : (
                    <>
                      <th className="px-2 py-3 text-right">공제세액</th>
                      <th className="px-2 py-3 text-right">기타비용</th>
                    </>
                  )}
                  <th className="px-2 py-3 text-right">영업이익률</th>
                  <th className="pl-2 pr-4 py-3 text-right">영업이익</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {campaigns.map((campaign) => {
                  const reportCampaign = reportMap.get(campaign.id);
                  const profitTone = resolveProfitTone(campaign.operatingProfit);
                  const isSelected = selectedIds.includes(campaign.id);
                  const isIndividual = isIndividualSeller(campaign);

                  return (
                    <tr
                      key={campaign.id}
                      aria-current={currentId === campaign.id || undefined}
                      className={`transition-colors ${
                        currentId === campaign.id ? CURRENT_ROW_CLASS : isSelected ? "bg-primary/5 hover:bg-primary/5" : "hover:bg-slate-50/50"
                      }`}
                    >
                      {/* 선택 — 진행 중 표와 같은 체크박스 계약(라벨만 다르다) */}
                      <td className="px-4 py-3 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={(event) => onToggleRow(campaign.id, event.target.checked)}
                          className="size-4 cursor-pointer rounded border-slate-300 text-primary focus:ring-focus-ring"
                          aria-label={`${campaign.campaignName ?? "캠페인"} 선택`}
                        />
                      </td>

                      {/* 캠페인명 */}
                      <td className="min-w-0 py-2 pl-4 pr-1">
                        <button
                          type="button"
                          onClick={() => onSelectCampaign(campaign)}
                          title={`${campaign.dealName} - ${campaign.sellerName}${campaign.roundNumber ? ` (${campaign.roundNumber}차)` : ""} · ${formatDate(campaign.startDate)} ~ ${formatDate(campaign.endDate)}`}
                          className="group flex w-full min-w-0 items-center gap-2.5 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          <Photo src={campaign.productImageUrl} name={campaign.dealName} className="size-7.5 rounded-lg text-xs" />
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="block w-full truncate text-[13px] font-medium text-foreground group-hover:underline">
                              {campaign.dealName}
                            </span>
                            <span className="flex w-full min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
                              <span className="truncate">{campaign.sellerName}</span>
                              {campaign.roundNumber ? <span className="shrink-0">({campaign.roundNumber}차)</span> : null}
                              <span aria-hidden="true" className="shrink-0">·</span>
                              <span className="shrink-0 whitespace-nowrap tabular-nums">{periodText(campaign)}</span>
                              {/* 개인 셀러(원천징수 대상)는 색이 아니라 라벨로 구분한다(WCAG 1.4.1). */}
                              {isIndividual ? (
                                <span
                                  className="shrink-0 rounded-md bg-primary/10 px-1.5 font-medium text-primary"
                                  title="개인 셀러 · 원천징수 대상"
                                >
                                  개인
                                </span>
                              ) : null}
                            </span>
                          </span>
                        </button>
                      </td>

                      {docked ? null : (
                        <>
                          <td className="min-w-0 px-4 py-3">
                            <span className="block truncate text-slate-600" title={campaign.deal?.brandName || undefined}>{campaign.deal?.brandName || "-"}</span>
                          </td>
                          <td className="min-w-0 px-4 py-3">
                            <span className="block truncate text-slate-600" title={campaign.partnerName || undefined}>{campaign.partnerName || "-"}</span>
                          </td>
                        </>
                      )}

                      <td className="px-2 py-3 text-right font-medium tabular-nums text-foreground">
                        {formatCurrency(campaign.actualSales)}
                      </td>

                      <td className="px-2 py-3 text-right tabular-nums text-slate-600">
                        {reportCampaign ? formatCurrency(reportCampaign.totalMarginAmount) : "-"}
                      </td>

                      {/* 셀러지급액 — 진행 표와 같은 본문색 */}
                      <td className="px-2 py-3 text-right font-medium tabular-nums text-foreground">
                        {reportCampaign ? formatCurrency(reportCampaign.sellerPayoutAmount) : "-"}
                      </td>

                      <td className="px-2 py-3 text-right tabular-nums text-slate-600">
                        {reportCampaign ? formatCurrency(reportCampaign.operatingExpense) : "-"}
                      </td>

                      {docked ? null : (
                        <>
                          <td className="px-2 py-3 text-right tabular-nums text-slate-600">
                            {reportCampaign ? formatCurrency(reportCampaign.taxExpense) : "-"}
                          </td>
                          <td className="px-2 py-3 text-right tabular-nums text-slate-600">
                            {reportCampaign ? formatCurrency(reportCampaign.miscExpense) : "-"}
                          </td>
                        </>
                      )}

                      <td className="px-2 py-3 text-right tabular-nums text-slate-600">
                        {campaign.operatingProfit != null && campaign.actualSales && campaign.actualSales > 0
                          ? `${(Number(campaign.operatingProfit) / Number(campaign.actualSales) * 100).toFixed(1)}%`
                          : "-"}
                      </td>

                      {/* 영업이익 — 부호를 따른다(profit-tone SSOT). 이전엔 무조건 emerald-600 이라
                          적자 캠페인도 초록이었고, 그 값(#059669)은 흰 배경 3.77:1 로 AA 미달이었다. */}
                      <td className={`pl-2 pr-4 py-3 text-right font-medium tabular-nums ${(profitTone && PROFIT_TONE_TEXT_DENSE[profitTone]) || ""}`}>
                        {formatCurrency(campaign.operatingProfit)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
