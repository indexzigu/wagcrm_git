"use client";

import { useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon, type LucideIcon } from "lucide-react";

import { CARD_LIST, Photo } from "./mobile-campaign-parts";
import {
  DetailLine,
  DetailSheet,
  GroupHead,
  PHONE_FOCUS,
  PRESS,
  PhoneAmount,
  PhoneChips,
  PhoneEmpty,
  SUMMARY_CLASS,
} from "./mobile-cash-flow-parts";
import { dayLabel, ledgerTotals, monthAround, shortDay, weekday, won } from "@/components/crm/cash-flow-parts";
import { MonthPicker } from "@/components/crm/month-picker";
import { useSpender } from "@/hooks/use-spender";
import type { CashFlowPageData, LedgerItem } from "@/lib/cash-flow-data";
import { LEDGER_CATEGORIES, LEDGER_EVIDENCES, SPENDERS, SPENDER_KEYS, hasSpender, lacksSpender } from "@/lib/ledger-book";
import { MONEY_DIRECTION_TEXT } from "@/lib/money-direction";
import { cn } from "@/lib/utils";

const FILTERS = [
  ["all", "전체"],
  ["in", "들어온 돈"],
  ["out", "나간 돈"],
  ["staff", "직원 카드"],
  ["noSpender", "사용자 미정"],
] as const;
type Filter = (typeof FILTERS)[number][0];

const MATCHES: Record<Filter, (item: LedgerItem) => boolean> = {
  all: () => true,
  in: (item) => item.amount > 0,
  out: (item) => item.amount < 0,
  staff: (item) => item.spentBy === "STAFF",
  noSpender: lacksSpender,
};

const categoryName = (item: LedgerItem) => (item.category ? LEDGER_CATEGORIES[item.category].label : "분류 전");

export function MobileCashFlowTransactions({
  data: { ledger, today, isOperator },
  query,
  loading,
  onMonth,
}: {
  data: CashFlowPageData;
  query: string;
  loading: boolean;
  onMonth: (month: string) => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  // 방금 고른 줄이 바로 빠지면 아래 줄이 올라와 엉뚱한 거래를 누르게 된다 — 보기를 바꿀 때까지 남긴다.
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<LedgerItem | null>(null);
  const [open, setOpen] = useState(false);
  const keep = (id: string) => setTouched((ids) => new Set(ids).add(id));
  const word = query.trim().toLowerCase();
  const shown = ledger.items.filter(
    (item) => (MATCHES[filter](item) || touched.has(item.id)) && (!word || `${item.counterparty} ${item.linkedTitle ?? ""}`.toLowerCase().includes(word)),
  );
  const days = new Map<string, LedgerItem[]>();
  for (const row of shown) days.set(row.date, [...(days.get(row.date) ?? []), row]);
  const totals = ledgerTotals(ledger.items);
  const item = ledger.items.find(({ id }) => id === picked?.id) ?? picked;

  const stat = (label: string, amount: number, className?: string) => (
    <div>
      <span className="block text-xs text-slate-600">{label}</span>
      <strong className={cn("block text-[15px] font-semibold", className)}>{won(amount)}</strong>
    </div>
  );

  return (
    <div className={cn(loading && "opacity-60")} aria-busy={loading}>
      <div className={SUMMARY_CLASS}>
        <MonthNav month={ledger.month} today={today} disabled={loading} onChange={onMonth} />
        <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 pt-3">
          {stat("들어온 돈", totals.in, MONEY_DIRECTION_TEXT.in)}
          {stat("나간 돈", totals.out)}
          {stat("직원 카드", totals.staff)}
        </div>
      </div>
      <PhoneChips
        label="거래 보기"
        items={FILTERS}
        value={filter}
        onChange={(next) => {
          setFilter(next);
          setTouched(new Set());
        }}
      />
      {shown.length === 0 && <PhoneEmpty>{ledger.items.length === 0 ? "이 달의 통장 거래가 없습니다" : "찾는 거래가 없습니다"}</PhoneEmpty>}
      {[...days].map(([date, items]) => (
        <section key={date} aria-label={dayLabel(date)} className="px-5">
          <GroupHead>
            <span>
              <strong className="text-base font-bold tracking-tight text-foreground">{shortDay(date)}</strong> {weekday(date)}
            </span>
          </GroupHead>
          <div className={CARD_LIST}>
            {items.map((row) => (
              <Row
                key={row.id}
                item={row}
                isOperator={isOperator}
                onSpender={() => keep(row.id)}
                onOpen={() => {
                  setPicked(row);
                  setOpen(true);
                }}
              />
            ))}
          </div>
        </section>
      ))}
      {item && <TransactionSheet key={item.id} item={item} isOperator={isOperator} open={open} onSpender={() => keep(item.id)} onClose={() => setOpen(false)} />}
    </div>
  );
}

function MonthNav({ month, today, disabled, onChange }: { month: string; today: string; disabled: boolean; onChange: (month: string) => void }) {
  const { previous, next } = monthAround(month, today);
  const step = (label: string, Icon: LucideIcon, target: string | null) => (
    <button
      type="button"
      aria-label={label}
      disabled={disabled || !target}
      onClick={() => target && onChange(target)}
      className={cn("grid size-11 place-items-center rounded-xl text-slate-700 disabled:text-slate-300", PRESS, PHONE_FOCUS)}
    >
      <Icon aria-hidden className="size-[18px]" />
    </button>
  );
  return (
    <div role="group" aria-label="달 고르기" className="-mx-3 -mt-1.5 flex h-11 items-center justify-between">
      {step("앞 달", ChevronLeftIcon, previous)}
      <MonthPicker
        month={month}
        today={today}
        disabled={disabled}
        onChange={onChange}
        size="phone"
        className={cn("h-11 rounded-xl px-3 text-[15px] font-bold", PRESS, PHONE_FOCUS)}
      />
      {step("다음 달", ChevronRightIcon, next)}
    </div>
  );
}

function Row({ item, isOperator, onSpender, onOpen }: { item: LedgerItem; isOperator: boolean; onSpender: () => void; onOpen: () => void }) {
  const { spentBy, saving, pick } = useSpender(item);
  const asks = !isOperator && hasSpender(item) && !spentBy;
  return (
    <div className="phone-card flex items-stretch overflow-hidden">
      <button type="button" onClick={onOpen} className={cn("flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-3 text-left", !asks && "pr-4", PRESS, PHONE_FOCUS)}>
        <Photo name={item.counterparty} className="size-10 rounded-full text-[15px]" />
        <span className="min-w-0 flex-1">
          <PhoneAmount amount={Math.abs(item.amount)} income={item.amount > 0} className="block text-left text-base leading-5" />
          <span className="mt-0.5 block truncate text-[13px] leading-[18px] text-slate-700">{item.counterparty}</span>
          <span className="block truncate text-xs leading-4 text-slate-600">
            {[categoryName(item), spentBy && SPENDERS[spentBy], item.linkedShortTitle].filter(Boolean).join(" · ")}
          </span>
        </span>
      </button>
      {asks && (
        <div className="flex shrink-0 items-center pr-3">
          <span role="group" aria-label={`${item.counterparty} 카드 사용자`} className="flex">
            {SPENDER_KEYS.map((key) => (
              <button
                key={key}
                type="button"
                disabled={saving}
                onClick={() => {
                  onSpender();
                  pick(key);
                }}
                className={cn("grid h-11 min-w-12 place-items-center rounded-xl", PRESS, PHONE_FOCUS)}
              >
                <span className="rounded-md bg-slate-100 px-2.5 py-1 text-[13px] font-semibold text-slate-700">{SPENDERS[key]}</span>
              </button>
            ))}
          </span>
        </div>
      )}
    </div>
  );
}

function TransactionSheet({
  item,
  isOperator,
  open,
  onSpender,
  onClose,
}: {
  item: LedgerItem;
  isOperator: boolean;
  open: boolean;
  onSpender: () => void;
  onClose: () => void;
}) {
  const { spentBy, saving, pick } = useSpender(item);
  return (
    <DetailSheet
      open={open}
      onClose={onClose}
      title={item.counterparty}
      sub={dayLabel(item.date)}
      amount={<PhoneAmount amount={Math.abs(item.amount)} income={item.amount > 0} className="text-[22px] font-bold" />}
    >
      <DetailLine label="분류">{categoryName(item)}</DetailLine>
      {item.evidence && <DetailLine label="증빙">{LEDGER_EVIDENCES[item.evidence].label}</DetailLine>}
      {item.linkedTitle && <DetailLine label="캠페인">{item.linkedTitle}</DetailLine>}
      {hasSpender(item) &&
        (isOperator ? (
          <DetailLine label="카드 사용자">{spentBy ? SPENDERS[spentBy] : "미정"}</DetailLine>
        ) : (
          <DetailLine label="카드 사용자">
            <span role="group" aria-label={`${item.counterparty} 카드 사용자 바꾸기`} className="flex gap-1.5">
              {SPENDER_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={spentBy === key}
                  disabled={saving}
                  onClick={() => {
                    onSpender();
                    pick(spentBy === key ? null : key);
                  }}
                  className={cn("h-11 w-[68px] rounded-xl", PHONE_FOCUS, spentBy === key ? "bg-foreground text-white" : cn("bg-slate-100 text-slate-700", PRESS))}
                >
                  {SPENDERS[key]}
                </button>
              ))}
            </span>
          </DetailLine>
        ))}
    </DetailSheet>
  );
}
