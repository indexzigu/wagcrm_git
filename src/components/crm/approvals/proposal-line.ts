import { displayLabel, UNKNOWN_NAME } from "@/lib/display-label";
import { ACTION_LABELS } from "@/lib/agent/action-labels";
import { dealStatusLabels, partnerTypeLabels } from "@/lib/crm-types";
import { formatBusinessNumber } from "@/lib/format";
import { formatSettlementAmountKrw, SETTLEMENT_AMOUNT_FIELD_LABELS } from "@/lib/settlement-amount-fields";
import { formatRecordValue, recordFieldLabel } from "@/lib/record-update-labels";
import { readCalendarInboundRef } from "@/lib/calendar-inbound/ref";
import { cardHeading, type ApprovalInboxItem } from "./approval-cards";
import { asRecord, asRecordList, asText, periodText, readRecordArgs, readSettlementAmountArgs } from "./proposal-payload-preview";

/**
 * 대기 기안을 **한 줄**로 줄인 값 — 결재함 대기 탭의 묶음 목록이 쓴다.
 *
 * 한 줄에 다 담기지 않는 기안(가격·옵션 줄, 여러 칸 수정, 확인할 점이 있는 것)은 `opensByDefault` 로 처음부터
 * 펼쳐 둔다. 감춘 값에 틀린 금액이 있으면 승인 화면이 있는 이유가 사라진다(`proposal-payload-preview.tsx` 머리 주석).
 */
export type ProposalLine = {
  name: string;
  /** 바꿀 칸 이름과 지금 값. */
  before: string | null;
  /** 바꿀 값. `before` 가 없으면 내용 그대로. */
  after: string | null;
  irreversible: boolean;
};

const PRICE_ACTIONS = new Set([
  "create_deal",
  "upsert_product_mappings",
  "add_campaign_items",
  "update_campaign_items",
  "create_order_campaign",
  "create_sales_campaign_round",
  "create_sales_campaign_group_round",
  "apply_statement_payment",
]);

/** 묶음 순서 — 돈이 걸린 것부터, 가벼운 것은 아래. 표에 없는 액션은 맨 뒤. */
const ACTION_ORDER = [
  "confirm_settlement",
  "update_settlement_amount",
  "apply_statement_payment",
  "create_campaign_round",
  "create_sales_campaign_round",
  "create_sales_campaign_group_round",
  "create_order_campaign",
  "update_record",
  "update_campaign_items",
  "add_campaign_items",
  "upsert_product_mappings",
  "create_deal",
  "create_partner",
  "change_deal_status",
  "add_entity_memo",
];

/** 돈이 오가거나 금액이 바뀌는 액션 — 한 건씩만 승인한다. */
const ONE_BY_ONE_ACTIONS = new Set([
  "confirm_settlement",
  "update_settlement_amount",
  "apply_statement_payment",
  // 이미 도는 캠페인의 매출·부가 항목이 바뀐다.
  "update_campaign_items",
  "add_campaign_items",
  // 이미 저장된 상품 가격을 덮어쓸 수 있다.
  "upsert_product_mappings",
]);

/** 기록 수정 중 묶어서 승인해도 되는 캠페인 칸. 입금·지급 완료나 금액 칸은 한 건씩 본다. */
const LIGHT_CAMPAIGN_FIELDS = new Set([
  "startDate",
  "endDate",
  "campaignName",
  "baseNaverLink",
  "invoiceInfo",
  "notesFromImport",
  "expectedDepositDate",
  "expectedPayoutDate",
  "expectedSupplierPayoutDate",
]);

export function proposalActionLabel(item: ApprovalInboxItem): string {
  return displayLabel(ACTION_LABELS, item.payload?.action, UNKNOWN_NAME);
}

/** 「N건 모두 승인」에 넣어도 되는가. 모르는 액션과 금액이 바뀌는 기안은 넣지 않는다. */
export function canApproveInGroup(item: ApprovalInboxItem): boolean {
  const action = item.payload?.action;
  if (!action || !Object.hasOwn(ACTION_LABELS, action) || ONE_BY_ONE_ACTIONS.has(action)) return false;
  if (action !== "update_record") return true;
  const read = readRecordArgs(item.payload?.args ?? {});
  if (!read) return false;
  if (read.entityType === "CAMPAIGN") return read.fields.every((field) => LIGHT_CAMPAIGN_FIELDS.has(field));
  return read.fields.every((field) => typeof read.changes[field] !== "number" && typeof read.expected[field] !== "number");
}

export type ProposalGroup = { key: string; label: string; items: ApprovalInboxItem[] };

/** 같은 액션끼리 묶는다. 묶음 안의 순서는 받은 순서(최신순) 그대로다. */
export function groupProposals(items: readonly ApprovalInboxItem[]): ProposalGroup[] {
  const groups = new Map<string, ProposalGroup>();
  for (const item of items) {
    const action = item.payload?.action ?? "";
    const key = Object.hasOwn(ACTION_LABELS, action) ? action : "";
    const group = groups.get(key) ?? { key, label: proposalActionLabel(item), items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  const rank = (key: string) => {
    const index = ACTION_ORDER.indexOf(key);
    return index === -1 ? ACTION_ORDER.length : index;
  };
  return [...groups.values()].sort((a, b) => rank(a.key) - rank(b.key) || a.label.localeCompare(b.label, "ko"));
}

export function opensByDefault(item: ApprovalInboxItem): boolean {
  const { action, args } = item.payload ?? {};
  if (!action || !Object.hasOwn(ACTION_LABELS, action) || PRICE_ACTIONS.has(action)) return true;
  if ((readCalendarInboundRef(item.sourceRef)?.warnings.length ?? 0) > 0) return true;
  if (action === "update_settlement_amount" || action === "update_record") {
    const read = action === "update_record" ? readRecordArgs(args ?? {}) : null;
    return asText(args?.memo) !== null || (read !== null && read.fields.length > 1);
  }
  return false;
}

/** 새로 만드는 기안은 대상이 아직 없다 — 만들어질 이름을 내용에서 읽는다. */
function newRecordName(item: ApprovalInboxItem): string | null {
  const args = item.payload?.args ?? {};
  switch (item.payload?.action) {
    case "create_campaign_round": {
      const parts = [item.argLabels?.deal, item.argLabels?.seller].filter(Boolean);
      return parts.length > 0 ? parts.join(" · ") : null;
    }
    case "create_sales_campaign_round":
      return asText(args.expectedCampaignName);
    case "create_order_campaign":
      return asText(args.name);
    case "create_partner":
      return asText(asRecord(args.partner)?.name);
    case "create_deal":
      return asText(asRecord(args.mainDeal)?.dealName);
    default:
      return null;
  }
}

function lineChange(item: ApprovalInboxItem): { before: string | null; after: string | null } | null {
  const args = item.payload?.args ?? {};
  switch (item.payload?.action) {
    case "confirm_settlement": {
      const settlement = item.argLabels?.settlement;
      if (!settlement) return null;
      const amount = settlement.amountKrw === null ? "금액 미정" : formatSettlementAmountKrw(settlement.amountKrw);
      const extra = [
        settlement.memberCount > 1 ? `캠페인 ${settlement.memberCount}개 합계` : null,
        asText(args.completedOn),
      ].filter(Boolean);
      return { before: null, after: [`${settlement.slotLabel} ${amount}`, ...extra].join(" · ") };
    }
    case "update_settlement_amount": {
      const read = readSettlementAmountArgs(args);
      return read && {
        before: `${SETTLEMENT_AMOUNT_FIELD_LABELS[read.field]} ${formatSettlementAmountKrw(read.expected)}`,
        after: formatSettlementAmountKrw(read.next),
      };
    }
    case "update_record": {
      const read = readRecordArgs(args);
      if (!read) return null;
      const [field] = read.fields;
      const rest = read.fields.length - 1;
      return {
        before: `${recordFieldLabel(read.entityType, field)} ${formatRecordValue(read.entityType, field, read.expected[field])}`,
        after: `${formatRecordValue(read.entityType, field, read.changes[field])}${rest > 0 ? ` 외 ${rest}칸` : ""}`,
      };
    }
    case "change_deal_status": {
      const next = asText(args.newStatus);
      if (!next) return null;
      const current = item.argLabels?.dealStatus;
      return { before: current ? displayLabel(dealStatusLabels, current) : null, after: displayLabel(dealStatusLabels, next) };
    }
    case "create_campaign_round":
    case "create_sales_campaign_round":
    case "create_sales_campaign_group_round":
      return { before: null, after: periodText(asText(args.startDate), asText(args.endDate)) };
    case "create_partner": {
      const partner = asRecord(args.partner);
      const type = asText(partner?.type);
      const number = asText(partner?.businessNumber);
      const parts = [
        type ? displayLabel(partnerTypeLabels, type) : null,
        number ? formatBusinessNumber(number) : null,
        asText(partner?.ceoName),
      ].filter(Boolean);
      return { before: null, after: parts.join(" · ") || null };
    }
    case "create_deal": {
      const options = asRecordList(args.optionDeals).length;
      return { before: null, after: options > 0 ? `옵션 ${options}건` : null };
    }
    case "add_entity_memo":
      return { before: null, after: asText(args.content) };
    default:
      return null;
  }
}

export function proposalLine(item: ApprovalInboxItem): ProposalLine {
  const change = lineChange(item);
  const heading = cardHeading(item);
  const name = item.targetEntityName?.trim() || newRecordName(item);
  return {
    name: name ?? heading.task,
    before: change?.before ?? null,
    // 값을 한 줄로 못 읽은 기안은 제목이 유일한 내용이다. 이름 칸이 이미 제목이면 되풀이하지 않는다.
    after: change?.after ?? (name && PRICE_ACTIONS.has(item.payload?.action ?? "") === false ? heading.task : null),
    irreversible: item.payload?.action === "confirm_settlement",
  };
}
