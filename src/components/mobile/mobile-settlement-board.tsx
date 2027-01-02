"use client";

import { CARD_LIST, CampaignPhoto, CardName, Manwon, manwonText, sellerWithRound } from "./mobile-campaign-parts";
import { PHONE_FOCUS, PRESS, PhoneEmpty } from "./mobile-cash-flow-parts";
import { buildSettlementPending, buildSettlementUnits, type SettlementUnit } from "./mobile-settlement-pending-sheet";
import { HERO_LABEL } from "./mobile-top-bar";
import type { CampaignRow } from "@/lib/crm-types";
import { toKstYmd } from "@/lib/date-utils";
import type { MoneySlotAmountDisplay } from "@/lib/tax-filing-board";
import { MONEY_TERMS } from "@/lib/ui-glossary";
import { cn } from "@/lib/utils";

/**
 * 정산: 캠페인마다 받을 돈과 보낼 돈을 차례로 놓고, 끝난 것부터 채운다(오너가 고른 시안, 2027-01-02).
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

/** 목록 위의 두 합계. PC 정산 관리의 대기 금액과 같은 계산이다. */
export function SettlementTotals({ campaigns, searching }: { campaigns: CampaignRow[] | null; searching: boolean }) {
  const pending = campaigns && buildSettlementPending(campaigns, "");
  const unknown = pending ? [...pending.payout.rows, ...pending.deposit.rows].filter((row) => row.amount == null).length : 0;
  return (
    <div className="phone-card px-5 py-3.5">
      <dl className="grid grid-cols-2 gap-4">
        {(
          [
            ["보낼 돈", pending?.payout],
            ["받을 돈", pending?.deposit],
          ] as const
        ).map(([label, section]) => (
          <div key={label}>
            <dt className={HERO_LABEL}>{searching ? `찾은 캠페인 · ${label}` : label}</dt>
            <dd className="text-[22px] leading-8 text-foreground">{section ? <Manwon amount={section.total} /> : <span className="font-bold">-</span>}</dd>
          </div>
        ))}
      </dl>
      {unknown > 0 && <p className="mt-1 text-[13px] text-slate-600">금액미확정 {unknown}건은 빠져 있습니다.</p>}
    </div>
  );
}

export function SettlementList({ campaigns, searching, onOpen }: { campaigns: CampaignRow[]; searching: boolean; onOpen: (campaign: CampaignRow) => void }) {
  const units = sortSettlementUnits(buildSettlementUnits(campaigns));
  const today = toKstYmd(new Date());
  const isLate = (step: Step) => !step.done && step.dueYmd != null && step.dueYmd < today;
  const byId = new Map(campaigns.map((campaign) => [campaign.id, campaign]));
  if (units.length === 0) return <PhoneEmpty>{searching ? "찾는 캠페인이 없습니다." : "정산할 캠페인이 없습니다."}</PhoneEmpty>;
  return (
    <ul className={CARD_LIST}>
      {units.map((unit) => {
        const profit = grossProfit(unit);
        const steps = settlementSteps(unit);
        const extra = unit.members.length - 1;
        // 조합 이름은 먼저 시작한 멤버를 따른다 — 캠페인 탭·상세와 같은 이름이어야 한다.
        const first = [...unit.members].sort(
          (a, b) => a.startDate.localeCompare(b.startDate) || a.dealName.localeCompare(b.dealName, "ko"),
        )[0];
        return (
          <li key={unit.campaign.id}>
            <button type="button" onClick={() => onOpen(byId.get(unit.campaign.id)!)} className={cn("phone-card block w-full py-2.5 pl-2.5 pr-4 text-left", PRESS, PHONE_FOCUS)}>
              <span className="flex items-center gap-3.5">
                <CampaignPhoto row={byId.get(first.id) ?? first} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-1.5 text-base leading-5">
                    {profit == null ? <Unknown /> : <Manwon amount={profit} className={profit < 0 ? "text-status-urgent-text" : "text-foreground"} />}
                    <span className="text-xs text-slate-600">{MONEY_TERMS.grossProfit.label}</span>
                  </span>
                  <CardName name={first.dealName} extra={extra} className="mt-0.5 text-[13px] leading-[18px] text-slate-700" />
                  <span className="block truncate text-xs leading-[18px] text-slate-600">{sellerWithRound(first)}</span>
                </span>
              </span>
              <span role="list" className="mt-2.5 flex pl-1.5">
                {steps.map((step, index) => (
                  <span role="listitem" key={step.key} className="relative min-w-0 flex-1 pr-2 pt-[18px]">
                    {index < steps.length - 1 && (
                      <span aria-hidden className={cn("absolute left-3 right-0 top-[7px] h-0.5", step.done ? "bg-foreground" : "bg-slate-200")} />
                    )}
                    <span
                      aria-hidden
                      className={cn("absolute left-0 top-0.5 size-3 rounded-full border-2", step.done ? "border-foreground bg-foreground" : "border-slate-400 bg-white")}
                    />
                    <span className="block text-xs leading-4 text-slate-600">{step.label}</span>
                    <span className="block whitespace-nowrap text-sm font-semibold leading-5 tabular-nums text-slate-800">
                      {step.display.kind === "AMOUNT" ? manwonText(step.display.amount) : step.display.kind === "STATE" ? step.display.text : <Unknown />}
                    </span>
                    <span className={cn("block text-xs leading-4 tabular-nums", isLate(step) ? "font-semibold text-status-urgent-text" : "text-slate-600")}>
                      {step.done ? "완료" : step.dueYmd ? `${shortDate(step.dueYmd)}${isLate(step) ? " 지남" : ""}` : "날짜 미정"}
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
