import type { CampaignRow } from "./crm-types";
import {
  SETUP_WINDOW_DAYS,
  isInSetupWindow,
  needsChannelAssignment,
  needsOrderRegistration,
} from "./campaign-setup";

/**
 * 캠페인의 「빠진 것」 판정 SSOT — 판매 관리 카드 배지와 상세 패널 「빠진 것」 목록이 같이 읽는다.
 *
 * ## 왜 체크리스트 대신 이것인가 (오너 확정 2026-12-06, A안)
 *
 * 단계별 체크리스트(`campaign-checklist.ts` 의 실행 단계 템플릿)는 사람이 따라가는 목록이었고,
 * 체크해도 상태가 바뀌지 않아 운영상 거의 체크되지 않았다. 그래서 실행 단계(제안~정산대기)의 화면에서
 * 체크리스트를 걷어내고, **이미 기록된 데이터로 자동 판정되는 신호만** 여기 모은다. 빠진 것이 없는 캠페인은 아무것도 표시하지 않는다.
 *
 * ⛔ **판정 규칙을 여기서 새로 만들지 말 것.** 각 신호의 정본은 원래 파일이다
 * (`campaign-setup.ts` 세팅 창·채널·주문관리 등록). 이 파일은 모으고 순서를 정할 뿐이다.
 *
 * ⛔ **판매 링크 칸(`baseNaverLink`·`generatedTrackingLink`)을 신호로 넣지 말 것** — 오너가 이미
 * 기각했다(대부분 비어 있거나 스토어 맨 도메인이라 오탐; 근거는 `campaign-setup.ts` doc).
 * 「정산 착수 지연」은 대시보드 데이터 점검(`data-integrity.ts`)이 이미 보여 주므로 여기 중복하지 않는다.
 *
 * ⚠️ 정산진행(SETTLEMENT_IN_PROGRESS) 단계는 이 목록이 아니라 `settlement-progress.ts` 가 맡는다 — 그 단계의
 * 수동 체크리스트도 2026-12-09 오너 요청으로 걷어내고 기록된 계산서·대금 데이터로 자동 판정한다.
 */

export type CampaignGapKey = "CHANNEL_UNSET" | "ORDER_UNREGISTERED" | "SALES_MISSING";

/** 화면 톤 — 세팅 할 일은 caution, 매출 미입력은 info(기존 카드 배지 색 그대로). */
export type CampaignGapTone = "caution" | "info";

export type CampaignGap = {
  key: CampaignGapKey;
  /** 배지 낱말 — 붙여 쓴 상태 명사(화면 문구 기준 ②). */
  label: string;
  /** 왜 빠졌다고 보는지 + 어디서 채우는지(오너 업무 말). */
  hint: string;
  tone: CampaignGapTone;
};

const GAP_COPY: Record<CampaignGapKey, Omit<CampaignGap, "key">> = {
  CHANNEL_UNSET: {
    label: "채널미지정",
    hint: `판매 시작이 ${SETUP_WINDOW_DAYS}일 이내인데 판매 채널이 아직 정해지지 않았습니다. 「캠페인 정보」의 판매 채널에서 고릅니다.`,
    tone: "caution",
  },
  ORDER_UNREGISTERED: {
    label: "주문관리미등록",
    hint: `자사 스토어 캠페인은 판매 시작 전에 주문 관리에 등록해야 합니다. 판매 시작이 ${SETUP_WINDOW_DAYS}일 이내인데 아직 등록되지 않았습니다.`,
    tone: "caution",
  },
  SALES_MISSING: {
    label: "총거래액미입력",
    hint: "판매가 시작됐는데 총거래액이 아직 입력되지 않았습니다. 주문 동기화로 채워지지 않으면 직접 입력합니다.",
    tone: "info",
  },
};

/**
 * 상세 패널에서 「오픈 준비」 구역(`launch-readiness.ts`)이 이미 같은 일을 말하는 항목 — 패널은 이 둘을
 * 「빠진 것」에서 빼고 그 구역에 맡긴다(같은 일이 두 이름으로 두 번 보이지 않게). 카드에는 오픈 준비가
 * 없으므로 카드 배지는 그대로 보인다.
 */
export const GAPS_OWNED_BY_LAUNCH_READINESS: ReadonlySet<CampaignGapKey> = new Set([
  "CHANNEL_UNSET",
  "ORDER_UNREGISTERED",
]);

type GapInput = Pick<
  CampaignRow,
  "status" | "startDate" | "salesChannel" | "isOrderRegistered" | "actualSales" | "periodUnset"
>;

/**
 * 「총거래액미입력」 판정 SSOT — 판매중·판매마감 단계에서 실매출이 비었는가(오너 확정 2026-12-06).
 * 판매 관리의 카드 배지·패널 「빠진 것」·보드 빠른 필터·파이프라인 저장 필터가 모두 이 술어를 읽는다.
 * 정산 단계(정산대기 이후)는 일부러 넣지 않는다 — 거기서 실매출이 비면 정산서 발행 검증
 * (`settlement-statement.ts` 총 거래액 누락 오류)이 막고, 대시보드 데이터 점검
 * (`data-integrity.ts` MISSING_SALES, 종료일 기준·단계 무관)이 계속 띄운다. 그 점검은 이 술어로 바꾸지 않는다.
 */
export function isSalesMissing(campaign: Pick<CampaignRow, "status" | "actualSales">): boolean {
  return (campaign.status === "ACTIVE" || campaign.status === "CLOSED") && campaign.actualSales == null;
}

/** 빠진 것 목록 — 순서가 곧 화면 순서다(세팅 선행 할 일 → 매출). 없으면 빈 배열. */
export function getCampaignGaps(campaign: GapInput, now: Date = new Date()): CampaignGap[] {
  const keys: CampaignGapKey[] = [];

  // 세팅 창(D-10) 밖은 아직 할 때가 아니라 묻지 않는다. 채널이 없으면 등록 필요 여부도
  // 판정할 수 없으므로 채널이 선행하고 둘은 상호배타다(`campaign-setup.ts`).
  if (campaign.status === "PREPARATION" && isInSetupWindow(campaign, now)) {
    if (needsChannelAssignment(campaign)) keys.push("CHANNEL_UNSET");
    else if (needsOrderRegistration(campaign)) keys.push("ORDER_UNREGISTERED");
  }

  // 「정체 N일」은 빠진 것이 아니라 시간 신호라 이 목록에 넣지 않는다(카드만 보인다).
  if (isSalesMissing(campaign)) keys.push("SALES_MISSING");

  return keys.map((key) => ({ key, ...GAP_COPY[key] }));
}
