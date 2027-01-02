"use client";

import { Manwon, manwonText, sellerWithRound } from "./mobile-campaign-parts";
import { PHONE_FOCUS, PRESS, PhoneEmpty } from "./mobile-cash-flow-parts";
import { buildSettlementPending, buildSettlementUnits, type SettlementUnit } from "./mobile-settlement-pending-sheet";
import type { CampaignRow } from "@/lib/crm-types";
import type { MoneySlotAmountDisplay } from "@/lib/tax-filing-board";
import { MONEY_TERMS } from "@/lib/ui-glossary";
import { cn } from "@/lib/utils";

/**
 * 정산: 캠페인마다 받을 돈과 보낼 돈을 차례로 놓고, 끝난 것부터 채운다(오너가 고른 시안 E, 2027-01-02).
 * 답하는 질문은 「누구에게 얼마를 언제 보내고, 받을 돈은 들어왔나」다.
 */

type Step = { key: string; label: string; done: boolean; dueYmd: string | null; display: MoneySlotAmountDisplay };

const shortDate = (ymd: string) => `${Number(ymd.slice(5, 7))}.${Number(ymd.slice(8, 10))}`;

export function settlementSteps(unit: SettlementUnit): Step[] {
  const steps: Step[] = unit.slots.map(({ slot, done, dueYmd, amountDisplay }) => {
    const who = slot.counterpart === "SELLER" ? "셀러에게" : slot.counterpart === "SUPPLIER" ? (slot.kind === "DEPOSIT" ? "공급사에서" : "공급사에") : "";
    return {
      key: slot.key,
      label: `${who} ${slot.kind === "DEPOSIT" ? "받기" : "보내기"}`.trim(),
      done,
      dueYmd,
      display: amountDisplay,
    };
  });
  // 셀러몰은 셀러가 제 몫을 뗀 나머지를 보낸다. 따로 보낼 돈이 없다는 것을 알려야 빠뜨린 줄로 보지 않는다.
  const kept = unit.slots.some(({ slot }) => slot.amountBasis === "SALES_MINUS_COMMISSION")
    ? unit.members.filter((member) => member.salesChannel === "SELLER_MALL").map((member) => member.sellerExpense)
    : [];
  if (kept.some((value) => value != null)) {
    steps.unshift({
      key: "seller-kept",
      label: "셀러가 먼저 뗌",
      done: true,
      dueYmd: null,
      // 한 멤버라도 모르면 합계도 모른다.
      display: kept.some((value) => value == null)
        ? { kind: "UNKNOWN" }
        : { kind: "AMOUNT", amount: kept.reduce<number>((sum, value) => sum + (value ?? 0), 0) },
    });
  }
  return steps;
}

/** 다음에 오갈 날이 가까운 순서. 날짜가 없으면 그 뒤, 모두 끝난 것은 맨 뒤. */
export function sortSettlementUnits(units: SettlementUnit[]): SettlementUnit[] {
  const order = (unit: SettlementUnit) => {
    const left = unit.slots.filter((slot) => !slot.done);
    if (left.length === 0) return "9999-99-99";
    return left.reduce((min, slot) => (slot.dueYmd && slot.dueYmd < min ? slot.dueYmd : min), "9999-12-31");
  };
  return [...units].sort((a, b) => order(a).localeCompare(order(b)));
}

/** 매출총이익 = 수수료매출 − 셀러지급액. 한 멤버라도 모르면 묶음 전체가 모름이다. */
function grossProfit(unit: SettlementUnit): number | null {
  let sum = 0;
  for (const { settlementSales, sellerExpense } of unit.members) {
    if (settlementSales == null || sellerExpense == null) return null;
    sum += settlementSales - sellerExpense;
  }
  return sum;
}

/** 머리에 들어가는 두 합계. PC 정산 관리의 대기 금액과 같은 계산이다. */
export function SettlementTotals({ campaigns }: { campaigns: CampaignRow[] | null }) {
  const pending = campaigns && buildSettlementPending(campaigns, "");
  const unknown = pending ? [...pending.payout.rows, ...pending.deposit.rows].filter((row) => row.amount == null).length : 0;
  return (
    <div className="px-6 pb-5 pt-4">
      <dl className="grid grid-cols-2 gap-4">
        {(
          [
            ["보낼 돈", pending?.payout],
            ["받을 돈", pending?.deposit],
          ] as const
        ).map(([label, section]) => (
          <div key={label}>
            <dt className="text-sm text-white/75">{label}</dt>
            <dd>{section ? <Manwon amount={section.total} className="text-[26px] leading-9" /> : <span className="text-[26px] font-bold leading-9">-</span>}</dd>
          </div>
        ))}
      </dl>
      {unknown > 0 && <p className="mt-1 text-[13px] text-white/75">금액미확정 {unknown}건은 빠져 있습니다.</p>}
    </div>
  );
}

export function SettlementList({ campaigns, onOpen }: { campaigns: CampaignRow[]; onOpen: (campaign: CampaignRow) => void }) {
  const units = sortSettlementUnits(buildSettlementUnits(campaigns));
  const byId = new Map(campaigns.map((campaign) => [campaign.id, campaign]));
  if (units.length === 0) return <PhoneEmpty>정산할 캠페인이 없습니다.</PhoneEmpty>;
  return (
    <ul className="bg-white">
      {units.map((unit) => {
        const profit = grossProfit(unit);
        const steps = settlementSteps(unit);
        const extra = unit.members.length - 1;
        // 조합 이름은 먼저 시작한 멤버를 따른다 — 캠페인 탭·상세와 같은 이름이어야 한다.
        const first = [...unit.members].sort(
          (a, b) => a.startDate.localeCompare(b.startDate) || a.dealName.localeCompare(b.dealName, "ko"),
        )[0];
        return (
          <li key={unit.campaign.id} className="border-b border-slate-100">
            <button type="button" onClick={() => onOpen(byId.get(unit.campaign.id)!)} className={cn("block w-full px-6 py-4 text-left", PRESS, PHONE_FOCUS)}>
              <span className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="line-clamp-2 break-keep [overflow-wrap:anywhere] text-[15px] font-semibold text-foreground">
                    {first.dealName}
                    {extra > 0 && ` 외 ${extra}`}
                  </span>
                  <span className="block truncate text-[13px] text-slate-600">{sellerWithRound(first)}</span>
                </span>
                <span className="shrink-0 text-right">
                  {profit == null ? <Unknown /> : <Manwon amount={profit} className={cn("block text-lg leading-6", profit < 0 ? "text-status-urgent-text" : "text-foreground")} />}
                  <span className="block text-[13px] text-slate-600">{MONEY_TERMS.grossProfit.label}</span>
                </span>
              </span>
              <span role="list" className="mt-3 flex">
                {steps.map((step, index) => (
                  <span role="listitem" key={step.key} className="relative min-w-0 flex-1 pr-2 pt-5">
                    {index < steps.length - 1 && (
                      <span aria-hidden className={cn("absolute left-3 right-0 top-[7px] h-0.5", step.done ? "bg-primary" : "bg-slate-200")} />
                    )}
                    <span
                      aria-hidden
                      className={cn("absolute left-0 top-0.5 size-3 rounded-full border-2 border-primary", step.done ? "bg-primary" : "bg-white")}
                    />
                    <span className="block text-xs text-slate-600">{step.label}</span>
                    <span className="block whitespace-nowrap text-[15px] font-semibold tabular-nums text-slate-800">
                      {step.display.kind === "AMOUNT" ? manwonText(step.display.amount) : step.display.kind === "STATE" ? step.display.text : <Unknown />}
                    </span>
                    <span className="block text-xs tabular-nums text-slate-600">
                      {step.done ? "완료" : step.dueYmd ? shortDate(step.dueYmd) : "날짜 미정"}
                    </span>
                  </span>
                ))}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const Unknown = () => <span className="text-[13px] font-semibold text-status-caution-text">금액미확정</span>;
