/**
 * 원천징수(사업소득 3.3%) 신고 리포트 — 홈택스 수기 입력 가이드용 집계.
 *
 * 목적: 개인(비사업자) 셀러에게 지급한 판매대행비의 원천세를 **지급한 달 기준**으로
 * 집계해, 오너가 홈택스/위택스에 직접 입력할 숫자(인원·총지급액·소득세·지방소득세)와
 * 소득자별 명단(실명·주민등록번호·지급액·세액)을 만든다. 파일 업로드 서식은 만들지
 * 않는다(오너 환경상 수기 입력 전제, 2026-07-23).
 *
 * 금액 SSOT: 캠페인별 지급·원천세는 정산 명세서와 같은 함수
 * (`computeIndividualWithholding` + `getStatementDeals`)로 계산한다 — 셀러에게 발송된
 * 명세서에 찍힌 원천세와 신고 금액이 1원도 어긋나면 안 되기 때문이다.
 *
 * 셀러 지급 **부가 항목**(광고비 등, 대상=셀러)분도 같은 원칙이다 — 명세서는 그 항목의 3.3% 를
 * 떼서 지급하므로 신고에도 실려야 한다. 항목 집합은 `sumCampaignSellerItemPayout`, 세액 식은
 * `calcSellerItemsWithholding`(둘 다 명세서와 공용)이다. 수수료분은 딜별 반올림이라 캠페인을
 * 더해도 되지만 **항목분은 합계에 한 번 반올림**하므로 합산 단위가 계약이다: 이 리포트는
 * 「셀러 × 지급월」 한 행의 항목 합계에 한 번 반올림한다(명세서가 묶음 전체의 항목 합계에 한 번
 * 반올림하는 것과 같은 규칙). 명세서를 월 묶음과 다르게 끊어 보냈다면(캠페인 단위 등) 항목분이
 * 소액인 경우 1원 안팎의 단수 차이가 날 수 있다 — 홈택스 자동계산과 같은 부류의 단수이고,
 * 실제 뗀 금액의 정본은 발송된 명세서다.
 *
 * 세액 분리: 명세서는 3.3% 를 한 번에 반올림해 떼므로, 신고 서식의 소득세(3%)·
 * 지방소득세(0.3%) 분리값과 1원 차이가 날 수 있다. 여기서는 소득세 = floor(지급액×3%),
 * 지방소득세 = (실제 원천징수액 − 소득세) 로 분리해 **합계가 실제 뗀 금액과 항상
 * 일치**하도록 한다. 홈택스 자동계산과 1원 단위가 다르면 홈택스 값을 따르면 된다
 * (실무상 무시 가능한 단수 차이 — 가이드에 명시).
 */
import type { CampaignRow } from "./crm-types";
import { getStatementDeals, sumCampaignSellerItemPayout } from "./settlement-statement";
import { calcSellerItemsWithholding } from "./settlement-items";
import { computeIndividualWithholding, isIndividualSeller, WITHHOLDING_RATE } from "./seller-tax-utils";

export type WithholdingCampaignLine = {
  campaignId: string;
  /** 자동 조합 캠페인명(딜명 - 셀러명 N차) — 없으면 딜명 폴백 */
  label: string;
  payoutDate: string;
  /** 수수료분 세전 지급액(부가 항목 제외 — 항목분은 `itemPayout` 이 따로 든다) */
  preTaxPayout: number;
  /** 수수료분 원천세(부가 항목분은 항목 합계에 한 번 반올림하므로 행 단위 `itemWithholdingTotal` 에 든다) */
  withholdingTax: number;
  /** 대상=셀러 부가 항목의 세전 합(없으면 0). 음수면 셀러에게 청구한 항목이다. */
  itemPayout: number;
};

export type WithholdingSellerRow = {
  sellerId: string;
  /**
   * 신고 표기용 실명(`Seller.realName`). **null 이면 신고 불가 — 행 경고 대상이다.**
   * ⛔ 활동명으로 폴백하지 않는다: 홈택스 소득자 성명은 법적 실명이어야 하는데
   * `Seller.name` 에는 실무상 SNS 활동명이 들어가 있어, 폴백하면 잘못된 이름이
   * 신고서에 그대로 실린다(2026-08-04 오너 지적).
   */
  sellerRealName: string | null;
  /** 화면 식별용 표기명(별칭 우선). 실명과 같으면 null — 실명이 비어 있으면 항상 채워진다. */
  sellerAlias: string | null;
  /** 복호화된 주민등록번호. null 이면 신고 불가 — 행 경고 대상. */
  residentNumber: string | null;
  lines: WithholdingCampaignLine[];
  /** 총 지급액(세전) = 수수료분 + 부가 항목분 — 간이지급명세서의 지급액이다 */
  preTaxTotal: number;
  /** 그중 부가 항목분 세전 합(`lines[].itemPayout` 의 합) */
  itemPayoutTotal: number;
  /** 부가 항목분 원천세 — `calcSellerItemsWithholding(itemPayoutTotal)` 한 번 반올림(명세서와 같은 식) */
  itemWithholdingTotal: number;
  /** 실제 원천징수한 금액 = 수수료분(딜별 3.3% 합) + 부가 항목분(`itemWithholdingTotal`) */
  withholdingTotal: number;
  /** 소득세(3%) — floor(preTaxTotal × 0.03) */
  incomeTax: number;
  /** 지방소득세(0.3%) — withholdingTotal − incomeTax (합계 보존 분리) */
  localIncomeTax: number;
  postTaxTotal: number;
};

export type WithholdingReport = {
  /** 지급 귀속 월 (YYYY-MM) */
  month: string;
  rows: WithholdingSellerRow[];
  totals: {
    sellerCount: number;
    preTaxTotal: number;
    withholdingTotal: number;
    incomeTax: number;
    localIncomeTax: number;
  };
  warnings: string[];
};

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * 실제 원천징수액(3.3%)을 신고 서식의 소득세(3%)·지방소득세(0.3%)로 가르는 **SSOT**.
 *
 * `withholdingTotal` 은 캠페인(딜)별 3.3% 반올림의 합이라, 합산 지급액에 한 번만 3% 를
 * 적용한 값보다 작아질 수 있다(딜별 반올림이 0 으로 떨어지는 극소액 다건). 그래서 소득세를
 * **실제 원천징수액 이하로 클램프**해 지방소득세 비음수와 합계 보존을 동시에 지킨다
 * (code-reviewer MEDIUM, 2026-07-23).
 *
 * ⛔ 이 두 줄을 호출부에 복사하지 말 것. 월별 리포트와 캠페인 단위 도우미가 각자 계산하면
 * 한쪽만 바뀌었을 때 화면과 신고서가 조용히 갈린다 — 이 기능이 여섯 번 정정된 원인이
 * 전부 "같은 사실을 두 곳에서 계산"이었다(설계 문서 「빌더 정정 설계」 참조).
 */
export function splitWithholdingTax(
  preTaxAmount: number,
  withholdingAmount: number,
): { incomeTax: number; localIncomeTax: number } {
  const incomeTax = Math.min(Math.floor(preTaxAmount * WITHHOLDING_RATE.incomeTax), withholdingAmount);
  return { incomeTax, localIncomeTax: withholdingAmount - incomeTax };
}

export function isValidReportMonth(month: string): boolean {
  return MONTH_RE.test(month);
}

/**
 * 캠페인 1건의 원천징수 구성요소 — 수수료분(명세서와 같은 `computeIndividualWithholding`)과
 * 부가 항목 세전 합(명세서와 같은 `sumCampaignSellerItemPayout`). 신고 리포트와 홈택스 도우미가
 * 같은 입구를 쓰게 하려는 함수다 — 항목분을 한쪽만 빼면 두 화면과 명세서가 갈린다.
 * 항목분 세액은 합산 단위에 따라 달라지므로 여기서 정하지 않는다(호출부가 단위를 정한다).
 */
export function computeCampaignWithholdingParts(campaign: CampaignRow): {
  preTaxPayout: number;
  withholdingTax: number;
  itemPayout: number;
} {
  const { preTaxPayout, withholdingTax } = computeIndividualWithholding({
    deals: getStatementDeals(campaign),
    campaignSellerMarginRate: campaign.sellerMarginRate,
    savedSellerExpense: campaign.sellerExpense != null ? Number(campaign.sellerExpense) : null,
  });
  return { preTaxPayout, withholdingTax, itemPayout: sumCampaignSellerItemPayout(campaign) };
}

/**
 * 지급완료일(`payoutCompletedAt`, 그룹 지급일 폴백은 `toCampaignRow` 가 이미 접었다)이
 * 해당 월인 개인 셀러 캠페인만 집계한다. 지급액 0 인 라인은 신고 대상이 아니므로
 * 제외한다.
 */
export function buildWithholdingReport(campaigns: CampaignRow[], month: string): WithholdingReport {
  const bySeller = new Map<string, WithholdingSellerRow>();
  const warnings: string[] = [];

  for (const campaign of campaigns) {
    if (!campaign.payoutCompletedAt?.startsWith(month)) continue;
    if (!isIndividualSeller(campaign)) continue;

    const { preTaxPayout, withholdingTax, itemPayout } = computeCampaignWithholdingParts(campaign);
    // 수수료분이 없고 항목도 0 이면 신고 대상이 아니다. 수수료 0 인 캠페인에 셀러 지급 항목만 있는
    // 경우(양수든 음수든)도 명세서는 그 항목에서 3.3% 를 더하거나 덜어 내므로 같은 값을 내려면
    // 신고에 들어와야 한다 — 음수 항목으로 행 합계가 0 이하가 되면 아래 경고가 알린다.
    if (preTaxPayout <= 0 && itemPayout === 0) continue;

    let row = bySeller.get(campaign.sellerId);
    if (!row) {
      const realName = campaign.sellerRealName ?? null;
      row = {
        sellerId: campaign.sellerId,
        sellerRealName: realName,
        sellerAlias: campaign.sellerName !== realName ? campaign.sellerName : null,
        residentNumber: campaign.sellerResidentNumber ?? null,
        lines: [],
        preTaxTotal: 0,
        itemPayoutTotal: 0,
        itemWithholdingTotal: 0,
        withholdingTotal: 0,
        incomeTax: 0,
        localIncomeTax: 0,
        postTaxTotal: 0,
      };
      bySeller.set(campaign.sellerId, row);
    }

    row.lines.push({
      campaignId: campaign.id,
      label: campaign.campaignName ?? campaign.dealName,
      payoutDate: campaign.payoutCompletedAt,
      preTaxPayout,
      withholdingTax,
      itemPayout,
    });
    row.preTaxTotal += preTaxPayout + itemPayout;
    row.itemPayoutTotal += itemPayout;
    row.withholdingTotal += withholdingTax;
  }

  const rows = [...bySeller.values()]
    .map((row) => {
      // 항목분 세액은 행(셀러 × 지급월)의 항목 합계에 **한 번** 반올림한다 — 명세서와 같은 식.
      const itemWithholdingTotal = calcSellerItemsWithholding(row.itemPayoutTotal, true);
      const withholdingTotal = row.withholdingTotal + itemWithholdingTotal;
      const { incomeTax, localIncomeTax } = splitWithholdingTax(row.preTaxTotal, withholdingTotal);
      return {
        ...row,
        lines: [...row.lines].sort((a, b) => a.payoutDate.localeCompare(b.payoutDate)),
        itemWithholdingTotal,
        withholdingTotal,
        incomeTax,
        localIncomeTax,
        postTaxTotal: row.preTaxTotal - withholdingTotal,
      };
    })
    // 실명 미입력 행은 정렬 키가 없으므로 표기명으로 대신 정렬한다(표시는 여전히 빈칸).
    .sort((a, b) =>
      (a.sellerRealName ?? a.sellerAlias ?? "").localeCompare(b.sellerRealName ?? b.sellerAlias ?? "", "ko"),
    );

  const nonPositive = rows.filter((row) => row.preTaxTotal <= 0);
  if (nonPositive.length > 0) {
    warnings.push(
      `총 지급액(세전)이 0 이하인 셀러 ${nonPositive.length}명: 셀러에게 청구한 부가 항목이 수수료 정산분보다 ` +
        `커서 생긴 행입니다. 정산 명세서와 같은 값으로 집계했으니, 신고서에 그대로 옮기기 전에 ` +
        `해당 셀러의 부가 항목을 확인하세요.`,
    );
  }

  const missingRealName = rows.filter((row) => !row.sellerRealName);
  if (missingRealName.length > 0) {
    warnings.push(
      `실명 미등록 셀러 ${missingRealName.length}명: 홈택스 소득자 성명은 활동명이 아닌 법적 실명이어야 합니다. ` +
        `셀러 상세 > 정산 정보 에서 실명을 입력한 뒤 다시 조회하세요.`,
    );
  }

  const missing = rows.filter((row) => !row.residentNumber);
  if (missing.length > 0) {
    warnings.push(
      `주민등록번호 미등록 셀러 ${missing.length}명: 홈택스 소득자 입력이 불가합니다. ` +
        `셀러 상세 > 정산 정보 에서 주민등록번호를 입력한 뒤 다시 조회하세요.`,
    );
  }

  const totals = rows.reduce(
    (acc, row) => {
      acc.preTaxTotal += row.preTaxTotal;
      acc.withholdingTotal += row.withholdingTotal;
      acc.incomeTax += row.incomeTax;
      acc.localIncomeTax += row.localIncomeTax;
      return acc;
    },
    { sellerCount: rows.length, preTaxTotal: 0, withholdingTotal: 0, incomeTax: 0, localIncomeTax: 0 },
  );

  return { month, rows, totals, warnings };
}

/** `900101-1234567` → `900101-1******`. 형식이 어긋나면 앞 6자리만 남기고 가린다. */
export function maskResidentNumber(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length === 13) return `${digits.slice(0, 6)}-${digits.slice(6, 7)}******`;
  if (digits.length > 6) return `${digits.slice(0, 6)}-${"*".repeat(digits.length - 6)}`;
  return value.length > 2 ? `${value.slice(0, 2)}${"*".repeat(value.length - 2)}` : "**";
}

/** 신고월(지급월) 기준 원천세 신고·납부 기한 = 다음 달 10일. */
export function withholdingDueDate(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return `${next}-10`;
}

/** 간이지급명세서(거주자 사업소득) 제출 기한 = 지급월 다음 달 말일. */
export function simplifiedStatementDueDate(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 };
  // Date(y, m, 0) 은 m월(1-기반)의 마지막 날 — 0-기반 Date 에서 m 이 곧 "다음 달의 0일"이다.
  const nextLastDay = new Date(next.y, next.m, 0).getDate();
  return `${next.y}-${String(next.m).padStart(2, "0")}-${String(nextLastDay).padStart(2, "0")}`;
}
