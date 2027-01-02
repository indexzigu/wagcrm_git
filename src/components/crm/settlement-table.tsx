"use client";

import { CURRENT_ROW_CLASS } from "./docked-pane";
import { Check, FileSpreadsheet } from "lucide-react";
import { Photo } from "@/components/mobile/mobile-campaign-parts";
import { DataEmpty } from "@/components/ui/empty";
import {
  settlementCheckboxCol,
  settlementFluidCol,
  settlementTableStyle,
} from "./settlement-table-layout";
import { formatDate } from "@/lib/format";
import { resolveProfitTone, PROFIT_TONE_TEXT_DENSE } from "@/lib/profit-tone";
import { cn } from "@/lib/utils";
import type { CampaignRow } from "@/lib/crm-types";
import {
  resolveCampaignInvoiceSlots,
  resolveCampaignMoneySlots,
  resolveSlotBadgeText,
} from "@/lib/tax-filing-board";
import { getSettlementProgress } from "@/lib/settlement-progress";
import { ListSkeleton } from "@/components/crm/list-skeleton";


/**
 * 정산 단계 줄(오너 승인 2026-12-28, 시안 1번) — 「계산서」 두 단계와 「입금·지급」 두 단계를 한 줄로 이어
 * 왼쪽에서 오른쪽으로 읽게 한다. 단계마다 **짧은 이름 한 줄 + 날짜 한 줄**이 전부다.
 *
 * ## 폭과 높이가 이 칸의 계약이다
 * 오너가 시안에서 지적한 것은 둘이다 — 단계가 세 줄로 쌓이는 것, 긴 이름 때문에 가로 스크롤이 생기는 것.
 * - 글자 줄은 두 개뿐이고 둘 다 줄바꿈하지 않는다. 진행 표시는 글자 줄이 아니라 위쪽 3px 막대가 진다.
 * - 이름은 종전 배지의 「상대 2자 + 행위 2자」(오너 확정 2026-10-22, `resolveSlotBadgeText`)를 그대로 쓴다.
 *   ⛔ 「공급사 계산서 수취」 같은 전체 이름을 보이는 글자로 되돌리지 말 것 — 폭이 두 배가 된다.
 *   전체 이름은 `title` 과 화면리더 글자가 진다.
 * - 두 열의 폭 합(128+128)은 종전과 같아 표 최소폭(994)이 늘지 않는다.
 *
 * ## 왜 열을 하나로 합치지 않았나
 * 계산서만, 또는 지급만 세로로 훑는 종전의 쓰임을 지키고, 「공급 수취」가 계산서라는 뜻을 머리글이 계속
 * 말하게 하려고 `<th>` 는 둘로 두고 막대만 이어 보이게 한다. 모든 채널이 계산서 두 칸을 가지므로
 * (`resolveCampaignInvoiceSlots`) 같은 단계가 행마다 같은 자리에 온다.
 *
 * ⚠️ 두 열이 **다른 낱말**을 쓰는 것이 방향 혼동(접근성 검토 2026-08-26)의 해법이다 — 계산서는 「발행·수취」,
 * 돈은 「입금·지급」. ⛔ 두 열을 같은 화살표·기호 어휘로 압축하지 말 것.
 *
 * ⚠️ 낱말이 방향을 지고 색은 **진행 여부**만 진다: 초록 = 완료, 청록 = 다음 할 단계(오너 결정 2026-07-30 · 승인 시안 2026-12-28). `money-direction.ts` 위반이 아니다 —
 * 방향 토큰으로 옮기는 안은 대비 미달(3.93)로 기각됐다.
 *
 * ⛔ **이름을 여기서 조립하지 말 것** — `resolveSlotBadgeText`(tax-filing-board SSOT)가 축약 표를 소유한다.
 */

/** 「해당 없음」 단계의 날짜 자리 낱말. 상태 낱말은 붙여 쓴 한 낱말이다(P2 화면 문구 기준 ②). */
const INAPPLICABLE_WORD = "해당없음";

type StepTone = "done" | "next" | "todo" | "na";

const STEP_BAR_CLASS: Record<StepTone, string> = {
  done: "bg-status-success",
  next: "border border-primary bg-primary-tint",
  todo: "bg-slate-300",
  na: "border-t border-dashed border-slate-400",
};

const STEP_TEXT_CLASS: Record<StepTone, string> = {
  done: "text-slate-600",
  next: "font-semibold text-primary",
  todo: "text-slate-600",
  na: "text-slate-600",
};

/**
 * 단계 하나. 완료는 막대 색에 더해 체크 표시로, 다음 할 단계는 굵은 글자로, 미완료는 「예정」·「미완료」 낱말로
 * 갈린다 — 색만으로 전하지 않는다(SC 1.4.1).
 *
 * - **접근 가능한 이름은 `sr-only` 가 소유한다** — 보이는 축약은 `aria-hidden`. ⛔ `aria-label` 로 바꾸지 말 것:
 *   페이지 내 찾기에 안 걸려 "셀러 지급"으로 행을 찾던 조작이 사라진다.
 * - `title` 은 `aria-hidden` 안쪽이 진다 — 바깥에 두면 같은 이름이 두 번 낭독된다.
 * - ⛔ 이 컴포넌트 안에 지연·심각도 색을 넣지 말 것(아래 표 본문의 지연 경고 주석).
 */
function SettlementStep({
  text,
  label,
  tone,
  statusSuffix,
  date,
  dateText,
}: {
  text: string;
  label: string;
  tone: StepTone;
  statusSuffix: string;
  /** 전체 날짜(연도 포함) — 화면에는 월·일만 보이고 이 값은 title·화면리더가 쓴다. */
  date: string | null;
  dateText: string;
}) {
  const fullText = [label, statusSuffix].filter(Boolean).join(" ");
  return (
    <li className="min-w-0" aria-current={tone === "next" ? "step" : undefined}>
      <span aria-hidden="true" className={cn("mb-1 block h-[3px] rounded-full", STEP_BAR_CLASS[tone])} />
      <span
        aria-hidden="true"
        title={[fullText, date].filter(Boolean).join(" · ")}
        className={cn("block whitespace-nowrap text-[11px] leading-4 tracking-tight", STEP_TEXT_CLASS[tone])}
      >
        <span className="flex items-center gap-0.5">
          {tone === "done" ? <Check className="size-2.5 shrink-0 text-status-success" strokeWidth={3} /> : null}
          {text}
        </span>
        <span className="block tabular-nums">{dateText}</span>
      </span>
      <span className="sr-only">{fullText}</span>
      {date ? <span className="sr-only">{date}</span> : null}
    </li>
  );
}

interface SettlementTableProps {
  campaigns: CampaignRow[];
  /** 옆 정보 칸이 열려 있는가 — 칸에 있는 브랜드·거래처·수수료매출 열을 접는다. */
  docked?: boolean;
  /** 옆 정보 칸에 열려 있는 캠페인. */
  currentId?: string;
  onSelectCampaign: (campaign: CampaignRow) => void;
  onRefresh?: () => Promise<void>;
  loading: boolean;
  /**
   * 선택 상태는 **페이지가 소유한다**(진행·완료 두 표가 하나의 하단 액션 바를 공유하기
   * 위해서다 — 표마다 자기 바를 띄우면 `position: fixed` 라 서로 겹친다).
   */
  selectedIds: string[];
  onToggleRow: (campaignId: string, checked: boolean) => void;
  onToggleAll: (campaignIds: string[], checked: boolean) => void;
}

const formatCurrency = (value: number | null | undefined) => {
  if (value == null) return "-";
  return Math.round(Number(value)).toLocaleString();
};

const datePart = (value: string | null | undefined) => {
  const day = value?.slice(0, 10) ?? "";
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
};

/** 「12.26」 — 좁은 칸이라 연도는 뺀다. 연도까지는 title·화면리더 글자가 말한다. */
const formatMonthDay = (day: string) => day.slice(5).replace("-", ".");

/** 판매 기간 「12.07 ~ 12.23」. 날짜 해석은 종전과 같은 `formatDate`(YY-MM-DD)에 맡기고 연도만 뗀다. */
export const periodText = (campaign: Pick<CampaignRow, "startDate" | "endDate">) =>
  [campaign.startDate, campaign.endDate].map((value) => formatDate(value).replace(/^\d{2}-(\d{2})-(\d{2})$/, "$1.$2")).join(" ~ ");

export function SettlementTable({
  campaigns,
  docked = false,
  currentId,
  onSelectCampaign,
  loading,
  selectedIds,
  onToggleRow,
  onToggleAll,
}: SettlementTableProps) {
  const handleSelectAll = (checked: boolean) => {
    onToggleAll(campaigns.map((campaign) => campaign.id), checked);
  };

  // ⛔ 개수 비교(`selectedIds.length === campaigns.length`)로 되돌리지 말 것 — 2026-08-24
  // 실렌더에서 잡힌 결함이다. `selectedIds` 는 이제 **페이지 전역**(진행 중 + 완료 합산)이라
  // 모집단이 이 표와 다르다: 완료 표에서 2건만 골라도 개수가 맞아떨어져 이 표의 헤더가
  // **거짓 체크**되고, 그 상태에서 헤더를 누르면 해제(`false`)가 나가 "전체 선택"이 한 번은
  // 아무것도 선택하지 않는다. 판정은 반드시 **이 표의 행이 전부 들어 있는가**로 한다
  // (완료 표와 같은 형태 — `settlement-selection-bar-single.contract.test.ts` 가 고정한다).
  const isAllSelected =
    campaigns.length > 0 && campaigns.every((campaign) => selectedIds.includes(campaign.id));


  return (
    <div className="relative flex min-h-[120px] flex-col">

      {loading ? (
        <ListSkeleton
          label="정산 목록 불러오는 중"
          rows={4}
          rowClassName="h-10"
          className="p-4"
        />
      ) : campaigns.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-16">
          <DataEmpty icon={FileSpreadsheet} title="정산중 캠페인 없음" bordered={false} />
        </div>
      ) : (
        <div >
          <div className="overflow-x-auto">
            {/* 폭 규약의 정본은 `settlement-table-layout.ts` 다(완료 표와 공유) — 최소폭·체크박스
                고정폭·유동폭 계산이 모두 거기 있다. 아래 `<col>` 의 숫자는 **최소폭(994px)에서의
                실측 필요폭**이고, 표가 그보다 넓어지면 같은 비율로 함께 벌어진다.
                🪤 종전 `max-w-[1060px]` 상한은 **제거됐다**(오너 요청 2026-08-28) — 상한은 흡수 열
                하나에 죽은 여백이 쌓이는 것을 막았지만 대신 카드 우측에 빈 띠를 남겼고, 유동폭이
                그 여백을 전 열에 흩어 둘 다 없앤다. ⛔ 상한을 되살리지 말 것. */}
            <table
              className="w-full table-fixed border-collapse text-left text-xs"
              style={settlementTableStyle(docked)}
            >
              <colgroup>
                <col style={settlementCheckboxCol} />
                {/* ⛔ **캠페인명에 폭을 지정하지 말 것 — 흡수 열이다.** `table-fixed w-full` 은
                    지정폭 합이 컨테이너보다 작으면 남는 폭을 **전 열에 비례 배분**하고, 그러면
                    48px 체크박스 열이 함께 부풀어 완료 표(폭 미지정 흡수 열을 둔다)와 캠페인명
                    시작 좌표가 어긋난다 — 2026-08-25 오너 신고 결함이다.
                    🪤 **종전에는 이 표가 넘쳐서(1293 > 997) 선언폭이 유지돼 우연히 안전했다.**
                    2026-08-26 아이콘화로 총폭이 994 로 줄자 그 우연이 사라져 결함이 되살아났고,
                    1280px 실측은 여유가 3px 뿐이라 **0.1px 로 나와 회귀를 비껴갔다**(1600px 에서
                    체크박스 48→63.59px · 좌표차 15.59px 로 재현). 폭 합이 컨테이너보다 작아지는
                    변경을 할 때는 **넓은 뷰포트에서 다시 잰다.** */}
                <col />
                {/* 폭 예산(합 994)은 **한 벌**이다 — 한 열만 바꾸지 말 것. 계산서·입금·지급 128 = 여백(8+2) +
                    단계 57 × 2 + 사이 4 이고 여유가 3px 뿐이다 — 단계 이름이나 날짜에 글자를 더하지 말 것.
                    옆 정보 칸이 열리면 칸에 있는 브랜드·거래처·수수료매출만 접는다. */}
                {docked ? null : (
                  <>
                    <col style={settlementFluidCol(86)} />
                    <col style={settlementFluidCol(86)} />
                  </>
                )}
                <col style={settlementFluidCol(128, docked)} />
                <col style={settlementFluidCol(128, docked)} />
                <col style={settlementFluidCol(82, docked)} />
                {docked ? null : <col style={settlementFluidCol(76)} />}
                <col style={settlementFluidCol(76, docked)} />
                <col style={settlementFluidCol(82, docked)} />
              </colgroup>
              <thead>
                <tr className="border-b border-border text-muted-foreground [&>th]:font-medium">
                  <th className="px-4 py-3 text-center">
                    <input
                      type="checkbox"
                      checked={isAllSelected}
                      onChange={(event) => handleSelectAll(event.target.checked)}
                      className="size-4 cursor-pointer rounded border-slate-300 text-primary focus:ring-focus-ring"
                      aria-label="모든 정산 항목 선택"
                    />
                  </th>
                  <th className="px-4 py-3">캠페인명</th>
                  {docked ? null : (
                    <>
                      <th className="px-4 py-3">브랜드</th>
                      <th className="px-4 py-3">거래처</th>
                    </>
                  )}
                  {/* 읽는 순서 = 일하는 순서: 계산서가 항상 돈보다 먼저다(`settlement-progress.ts`). */}
                  <th className="py-3 pl-2 pr-0.5">계산서</th>
                  <th className="py-3 pl-0.5 pr-2">입금·지급</th>
                  <th className="px-2 py-3 text-right">총거래액</th>
                  {docked ? null : <th className="px-2 py-3 text-right">수수료매출</th>}
                  <th className="px-2 py-3 text-right">셀러지급액</th>
                  <th className="pl-2 pr-4 py-3 text-right">영업이익</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {campaigns.map((campaign) => {
                  const isSelected = selectedIds.includes(campaign.id);
                  const profitTone = resolveProfitTone(campaign.operatingProfit);
                  const invoiceSlots = resolveCampaignInvoiceSlots(campaign);
                  // 입금·지급 칸도 계산서 칸과 같은 방식으로 채널 슬롯에서 파생한다 —
                  // 자사몰은 지급(공급사)+지급(셀러) 두 줄이고 입금 줄이 없다(#452,
                  // 정산 카드와 같은 SSOT). 여기서 입금/지급을 하드코딩하면 카드와 갈린다.
                  const moneySlots = resolveCampaignMoneySlots(campaign.salesChannel);
                  // 「다음 할 단계」 판정은 캠페인 상세의 「정산처리」 목록과 같은 규칙이다 — 여기서 다시 세지 않는다.
                  const nextStepKey = getSettlementProgress(campaign).next?.key ?? null;

                  return (
                    <tr
                      key={campaign.id}
                      aria-current={currentId === campaign.id || undefined}
                      className={`transition-colors ${
                        currentId === campaign.id ? CURRENT_ROW_CLASS : isSelected ? "bg-primary/5 hover:bg-primary/5" : "hover:bg-slate-50/50"
                      }`}
                    >
                      <td className="px-4 py-3 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={(event) => onToggleRow(campaign.id, event.target.checked)}
                          className="size-4 cursor-pointer rounded border-slate-300 text-primary focus:ring-focus-ring"
                          aria-label={`${campaign.campaignName ?? "캠페인"} 선택`}
                        />
                      </td>
                      <td className="min-w-0 py-2 pl-4 pr-1">
                        {/* 이름 한 줄 + 「셀러 (N차) · 기간」 한 줄, 합쳐 두 줄까지(오너 지적 2026-12-28 — 종전에는 긴
                            이름이 두 줄로 감겨 세 줄이 됐다). 회차·기간은 줄어들지 않고 셀러 이름만 말줄임되므로
                            같은 판매 조건의 회차끼리 구별이 사라지지 않는다. */}
                        <button
                          type="button"
                          onClick={() => onSelectCampaign(campaign)}
                          className="group flex w-full min-w-0 items-center gap-2.5 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                          title={`${campaign.dealName} - ${campaign.sellerName}${campaign.roundNumber ? ` (${campaign.roundNumber}차)` : ""} · ${formatDate(campaign.startDate)} ~ ${formatDate(campaign.endDate)}`}
                        >
                          <Photo src={campaign.productImageUrl} name={campaign.dealName} className="size-7.5 rounded-lg text-xs" />
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="block w-full truncate text-[13px] font-medium text-foreground group-hover:underline">
                            {campaign.dealName}
                          </span>
                          <span className="flex w-full min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
                            <span className="truncate">{campaign.sellerName}</span>
                            {campaign.roundNumber ? (
                              <span className="shrink-0">({campaign.roundNumber}차)</span>
                            ) : null}
                            {docked ? null : (
                              <>
                                <span aria-hidden="true" className="shrink-0">·</span>
                                <span className="shrink-0 whitespace-nowrap tabular-nums">{periodText(campaign)}</span>
                              </>
                            )}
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
                      <td className="py-3 pl-2 pr-0.5 text-xs text-slate-600">
                        {/* ⛔ 채널 분기·한글 매핑·완료 판정을 여기서 새로 쓰지 말 것 — 전부
                            `resolveCampaignInvoiceSlots` 와 타임스탬프에서 파생한다. 이 레포는
                            같은 도메인을 세 번 잘못 짚었고(정산 카드가 두 칸을 양쪽 다 「발행」으로
                            하드코딩해 우리몰에서 라벨이 거짓말을 했다) 사본이 네 번째 사고를 만든다.
                            색은 완료 여부 하나만 탄다 — 미완료는 정상 진행 상태이지 경고가 아니다.
                            **이 표는 심각도 축을 싣지 않는다**(정산 지연은 대시보드 아젠다가 소유한다). */}
                        <ol className="grid grid-cols-2 gap-x-1" aria-label="계산서 단계">
                          {invoiceSlots.map((slot) => {
                            const issuedAt = datePart(campaign[slot.field]);
                            const tone: StepTone = !slot.applicable
                              ? "na"
                              : campaign[slot.field]
                                ? "done"
                                : slot.field === nextStepKey
                                  ? "next"
                                  : "todo";
                            return (
                              <SettlementStep
                                key={slot.field}
                                text={resolveSlotBadgeText(slot)}
                                // ⛔ 「해당 없음」만 단독으로 쓰지 말 것 — 어느 쪽이 해당 없는지 알 수 없다.
                                label={slot.applicable ? slot.title : `${slot.title} ${INAPPLICABLE_WORD}`}
                                tone={tone}
                                statusSuffix={
                                  tone === "na"
                                    ? (slot.inapplicableReason ?? "")
                                    : tone === "done"
                                      ? "완료"
                                      : "미완료"
                                }
                                date={issuedAt}
                                // ⛔ 의무가 없어도 값이 있으면 날짜를 지우지 않는다(2026-08-07 설계 §4-2) —
                                // 기록이 화면에서 사라지면 오너가 해제할 경로도 없어진다. 그런 레거시 행이 실재한다.
                                dateText={
                                  issuedAt
                                    ? formatMonthDay(issuedAt)
                                    : tone === "na"
                                      ? INAPPLICABLE_WORD
                                      : tone === "done"
                                        ? "-"
                                        : "미완료"
                                }
                              />
                            );
                          })}
                        </ol>
                      </td>
                      <td className="py-3 pl-0.5 pr-2 text-xs text-slate-600">
                        {/* 줄 구성은 moneySlots(채널 파생)가 정한다 — 자사몰은 「공급사 지급 / 셀러 지급」(입금
                            없음), 그 외는 입금 + 지급이다. 상대를 이름에 넣는 이유: 자사몰의 두 단계가 같은
                            「지급」이라 상대 없이는 구분이 안 된다. 입금·지급은 **대칭으로** 그린다
                            (`money-direction.ts` — 한쪽만 칠하면 "지급 = 나쁜 것"으로 오독된다). */}
                        <ol className="grid grid-cols-2 gap-x-1" aria-label="입금·지급 단계">
                          {moneySlots.map((slot) => {
                            const completed = Boolean(campaign[slot.flagField]);
                            // 끝난 단계는 실제 완료일, 남은 단계는 예정일 — 체크 옆 날짜가 예정일이면 거짓말이 된다.
                            const day = datePart(
                              completed
                                ? campaign[slot.completedAtField] || campaign[slot.expectedField]
                                : campaign[slot.expectedField] || campaign[slot.completedAtField],
                            );
                            const tone: StepTone = completed ? "done" : slot.key === nextStepKey ? "next" : "todo";
                            return (
                              <SettlementStep
                                key={slot.flagField}
                                text={resolveSlotBadgeText(slot)}
                                label={`${slot.counterpartLabel} ${slot.verb}`}
                                tone={tone}
                                statusSuffix={completed ? "완료" : "미완료"}
                                date={day}
                                dateText={
                                  day ? `${formatMonthDay(day)}${completed ? "" : " 예정"}` : completed ? "-" : "미완료"
                                }
                              />
                            );
                          })}
                          {/* ⛔ 지연 경고를 이 칸에 되살리지 말 것 (2026-08-25 오너 결정).
                              구 판정은 `endDate < 오늘-14 && (입금 || 지급 미완)` 이었고 세 가지가
                              동시에 깨져 있었다.
                              ① **변별력이 없다** — 이 표의 모집단은 리포트 API 가 `endDate` 로 월/연을
                                 자르고(`SettlementService.getSettlementReport`) 상태를
                                 SETTLEMENT_IN_PROGRESS 로 좁힌 결과라, 판정식과 축이 같다. 그래서
                                 과거 달을 열면 **전 행이** 켜지고 이번 달·미래 달은 거의 안 뜬다 —
                                 배지가 말한 것은 "이 건이 늦었다"가 아니라 "지난 달을 보고 있다"였다.
                                 「다음 업무」 열을 걷어낸 것과 같은 붕괴다.
                              ② **재는 대상이 틀렸다** — 약속 날짜는 바로 위가 렌더하는 입금·지급
                                 예정일인데 판정은 그걸 안 보고 종료일+14 라는 대리 지표를 썼다. 그래서
                                 예정일이 아직 미래여도 켜지고(오탐 — 데모 시드 실렌더로 재현했다),
                                 반대로 예정일을 넘겼어도 종료 14일 전이면 안 켜졌다. 한 칸이 자기가
                                 렌더하는 값과 다른 기준으로 경고한 셈이다.
                              ③ **SSOT 사본** — 정산 지연의 정본은 `buildOverdueSettlementItems`
                                 (`src/lib/agenda-settlements.ts`, 대시보드 아젠다)다. 정산 단계 상태 +
                                 예정일 경과 + 그룹 SoT 로 판정한다. 여기 손수 만든 두 번째 규칙이 같은
                                 도메인을 다른 기준으로 말하고 있었다.
                              다시 필요하면 이 칸에서 새로 쓰지 말고 그 SSOT 를 끌어와 소비한다.
                              (남은 공백은 별건 — 예정일이 비어 있으면 SSOT 도 항목을 만들지 않는다.)

                              ⚠️ **2026-08-27 에 생긴 「정산 미착수」(T-062)를 이것의 부활로 읽지 말 것.**
                                 겉보기에는 같은 「종료일 + 14일」 이지만 **모집단이 정반대**라 위 ① 의
                                 붕괴가 구조적으로 없다: 그쪽은 상태가 `ACTIVE`·`CLOSED`, 즉 **아직 정산
                                 단계가 아닌** 캠페인만 본다(`settlement-stage.PRE_SETTLEMENT_SALE_STATUSES`).
                                 이 표의 모집단은 `SETTLEMENT_IN_PROGRESS`·`COMPLETED` 이므로 **두 집합은
                                 정의상 겹치지 않는다** — 이 표에는 한 건도 뜨지 않는다. ② 도 걸리지 않는다:
                                 그쪽이 재는 것은 이 칸이 렌더하는 입금·지급 예정일이 아니라 **「정산을
                                 시작했는가」라는 다른 사실**이고, 액션도 다르다(입금 확인이 아니라 캠페인을
                                 정산 단계로 넘기기). 노출 자리도 이 표가 아니라 「데이터 점검」·「리스크
                                 신호」 카드다(오너 확정 2026-08-27).
                              ⛔ 그러니 **이 주석을 근거로 그 신호를 지우지도, 그 신호를 근거로 여기에
                                 지연 경고를 되살리지도 말 것.** 위 ①②③ 은 여전히 이 칸에 그대로 유효하다. */}
                        </ol>
                      </td>
                      <td className="px-2 py-3 text-right font-medium tabular-nums text-foreground">
                        {formatCurrency(campaign.actualSales)}
                      </td>
                      {docked ? null : (
                        <td className="px-2 py-3 text-right tabular-nums text-slate-600">
                          {formatCurrency(campaign.settlementSales)}
                        </td>
                      )}
                      {/* 셀러지급액 — 이 화면에서 빨간 글자는 처리할 돈(지급대기)에만 쓴다. 나가는 돈인지는 머리글이 말한다. */}
                      <td className="px-2 py-3 text-right font-medium tabular-nums text-foreground">
                        {formatCurrency(campaign.sellerExpense)}
                      </td>
                      {/* 영업이익은 부호를 따른다 — 이전엔 무조건 emerald-600 이라 적자 캠페인도
                          초록으로 떴다. 규칙은 profit-tone SSOT 소유(여기서 삼항을 새로 쓰지 않는다). */}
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
