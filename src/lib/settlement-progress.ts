import type { CampaignRow } from "./crm-types";
import { resolveCampaignInvoiceSlots, resolveCampaignMoneySlots } from "./tax-filing-board";

/**
 * 정산진행 단계의 「정산 진행」 자동 판정 SSOT — 판매 관리 카드의 다음 할 일·진행 막대와 상세 패널의
 * 「정산 처리」 목록이 같이 읽는다.
 *
 * ## 왜 체크리스트 대신 이것인가 (오너 요청 2026-12-09 — #351 A안을 정산 단계까지)
 *
 * 실행 단계 체크리스트를 「빠진 것」으로 바꿀 때(#351, `campaign-gaps.ts`) 정산진행 단계만 수동 체크를
 * 남겼다. 그런데 그 체크가 기록하던 사실(계산서 수취·발행일, 입금·지급 완료)은 정산 구역의 날짜 칸이
 * 이미 캠페인에 직접 쓰고 있어, 체크는 같은 사실의 두 번째 입력이었다. 그래서 단계는 **이미 기록된
 * 데이터로만** 판정한다 — 체크할 필요가 없다.
 *
 * ⛔ **채널 분기를 여기서 새로 쓰지 말 것.** 어느 계산서를 누구와 주고받고 어느 대금이 오가는지는
 * `resolveCampaignInvoiceSlots`·`resolveCampaignMoneySlots`(판정표) 가 정한다. 완료 판정도 정산 구역
 * (`settlement-section.tsx`)과 같다 — 계산서는 발행·수취일, 대금은 완료 표시(`flagField`).
 *
 * ⚠️ 서버의 체크리스트 행·라벨(`campaign-checklist.ts`)은 지우지 않는다 — 세무 처리 보드·수취 메일 대조·
 * 백필 스크립트가 그 라벨을 앵커로 쓴다. 화면에서만 걷어냈다.
 */

export type SettlementProgressStep = {
  /** 안정 키 — 화면 key·테스트용. */
  key: string;
  /** 업무 이름(「공급사 계산서 수취」·「셀러 지급」). */
  label: string;
  done: boolean;
};

export type SettlementProgress = {
  steps: SettlementProgressStep[];
  doneCount: number;
  totalCount: number;
  /** 첫 미완료 단계 — 없으면 null(다 끝남). */
  next: SettlementProgressStep | null;
};

export type SettlementProgressInput = Pick<
  CampaignRow,
  | "salesChannel"
  | "sellerTaxType"
  | "sellerCompanyBusinessNumber"
  | "supplierInvoiceIssuedAt"
  | "sellerInvoiceIssuedAt"
  | "isDepositReceived"
  | "isPayoutCompleted"
  | "isSupplierPayoutCompleted"
>;

/**
 * 순서 = 계산서 → 대금(계산서는 항상 지급보다 먼저 — `CampaignMoneySlot.amountBasis` doc).
 * 개인 셀러처럼 계산서가 해당 없는 칸은 단계에서 뺀다(그 셀러는 원천징수 신고가 증빙이고, 신고 상태는
 * 정산 구역이 따로 보인다). 대금 칸은 개인 셀러도 그대로 남는다(계산서는 없어도 지급은 받는다).
 */
export function getSettlementProgress(campaign: SettlementProgressInput): SettlementProgress {
  const invoiceSteps: SettlementProgressStep[] = resolveCampaignInvoiceSlots(campaign)
    .filter((slot) => slot.applicable)
    .map((slot) => ({
      key: slot.field,
      label: slot.title,
      done: Boolean(campaign[slot.field]),
    }));

  const moneySteps: SettlementProgressStep[] = resolveCampaignMoneySlots(campaign.salesChannel).map((slot) => ({
    key: slot.key,
    label: `${slot.counterpartLabel} ${slot.verb}`,
    done: Boolean(campaign[slot.flagField]),
  }));

  const steps = [...invoiceSteps, ...moneySteps];
  const doneCount = steps.filter((step) => step.done).length;
  return {
    steps,
    doneCount,
    totalCount: steps.length,
    next: steps.find((step) => !step.done) ?? null,
  };
}
