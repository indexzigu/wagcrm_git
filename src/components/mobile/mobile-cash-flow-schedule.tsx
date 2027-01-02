"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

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
import { smoothLine } from "@/components/crm/cash-flow-graph";
import { dayLabel, kindText, shortDay, weekday, won } from "@/components/crm/cash-flow-parts";
import { Button } from "@/components/ui/button";
import type { CashFlowPageData } from "@/lib/cash-flow-data";
import {
  addDays,
  buildPhoneGroups,
  daysBetween,
  incomeSoon,
  isMarkable,
  type CashFlowAccount,
  type CashFlowFilter,
  type CashFlowPlan,
  type CashFlowRow,
} from "@/lib/cash-flow-plan";
import { patchCampaignSettlementStatus } from "@/lib/campaign-patch";
import { MONEY_DIRECTION_TEXT } from "@/lib/money-direction";
import { SELECTED_TOGGLE } from "@/lib/selection-tone";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

const FILTERS = [
  ["all", "전체"],
  ["out", "지급"],
  ["in", "입금"],
  ["unknown", "미정"],
] as const satisfies readonly (readonly [CashFlowFilter, string])[];

const verb = (row: CashFlowRow) => (row.direction === "in" ? "입금" : "지급");

export function MobileCashFlowSchedule({ data, query }: { data: CashFlowPageData; query: string }) {
  const { plan, today, isOperator } = data;
  const [filter, setFilter] = useState<CashFlowFilter>("all");
  const [picked, setPicked] = useState<{ row: CashFlowRow; open: boolean } | null>(null);
  const groups = buildPhoneGroups(plan, today, filter, query);
  // 저장한 뒤 새로 읽은 값으로 보여 준다. 목록에서 사라졌으면 누를 때의 값이다.
  const row = plan.rows.find((item) => item.key === picked?.row.key) ?? picked?.row;

  return (
    <>
      <div className={SUMMARY_CLASS}>{isOperator ? <SoonSummary plan={plan} today={today} /> : <BalanceSummary plan={plan} today={today} />}</div>
      <PhoneChips label="일정 보기" items={FILTERS} value={filter} onChange={setFilter} />
      {groups.length === 0 && (
        <PhoneEmpty>{query.trim() ? "찾는 거래처가 없습니다" : filter === "unknown" ? "채울 날짜나 금액이 없습니다" : "오갈 돈이 없습니다"}</PhoneEmpty>
      )}
      {groups.map((group) => (
        <section key={group.key} aria-label={group.label} className="px-5">
          <GroupHead>
            <span>
              <strong className={cn("text-base font-bold tracking-tight text-foreground", group.key === "due" && "text-status-urgent-text", group.key === "none" && "text-status-caution-text")}>
                {group.label}
              </strong>
              {group.range && <span className="ml-1.5">{`${shortDay(group.range.from)} ~ ${shortDay(group.range.to)}`}</span>}
            </span>
            {group.balance != null && (
              <span className={cn(group.balance < 0 && "font-semibold text-status-urgent-text")}>주말 잔액 {won(group.balance)}</span>
            )}
          </GroupHead>
          <div className={CARD_LIST}>
            {group.rows.map((item) => (
              <Row key={item.key} row={item} onOpen={() => setPicked({ row: item, open: true })} />
            ))}
          </div>
        </section>
      ))}
      {row && (
        <PaySheet
          key={row.key}
          row={row}
          today={today}
          isOperator={isOperator}
          open={picked!.open}
          // 저장이 늦게 끝나도 그사이 연 다른 줄의 상세는 닫지 않는다.
          onClose={() => setPicked((now) => (now?.row.key === row.key ? { ...now, open: false } : now))}
        />
      )}
    </>
  );
}

function BalanceSummary({ plan, today }: { plan: CashFlowPlan; today: string }) {
  const { balance, lowest } = plan;
  if (balance == null) {
    return (
      <>
        <span className="text-xs text-slate-600">통장 잔액</span>
        <p className="mt-1 break-keep text-sm font-semibold text-status-caution-text">PC에서 잔액을 적거나 통장 내역을 넣어 주세요</p>
      </>
    );
  }
  const short = lowest != null && lowest.balance < 0;
  return (
    <>
      <div className="flex items-end justify-between gap-3">
        <div>
          <span className="block text-xs text-slate-600">통장 잔액</span>
          <strong className={cn("block text-[22px] font-bold leading-7 tracking-tight", balance < 0 && "text-status-urgent-text")}>{won(balance)}</strong>
        </div>
        {lowest && (
          <div className={cn("text-right", short && "text-status-urgent-text")}>
            <span className={cn("block text-xs", !short && "text-slate-600")}>
              {short ? "모자라는 날" : "가장 적은 날"} · {lowest.date === today ? "오늘" : dayLabel(lowest.date)}
            </span>
            <strong className="block text-[15px] font-semibold leading-6">{won(lowest.balance)}</strong>
          </div>
        )}
      </div>
      <BalanceLine plan={plan} today={today} />
    </>
  );
}

const WIDTH = 350;
const TOP = 6;
const FLOOR = 48;

/** 오늘부터의 잔액 선. 날짜별 값은 목록이 말하므로 누르는 기능은 없다. */
function BalanceLine({ plan, today }: { plan: CashFlowPlan; today: string }) {
  const id = useId();
  const count = daysBetween(today, plan.range.to) + 1;
  const days = Array.from({ length: count }, (_, i) => addDays(today, i));
  const values = days.map((day) => plan.balances[day] ?? 0);
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const xOf = (index: number) => 6 + (index / (count - 1)) * (WIDTH - 12);
  const yOf = (value: number) => TOP + ((max - value) / (max - min)) * (FLOOR - TOP);
  const points = values.map((value, i): [number, number] => [xOf(i), yOf(value)]);
  const zero = yOf(0);
  const line = smoothLine(points);
  const area = `${line} L${xOf(count - 1)} ${zero} L${xOf(0)} ${zero} Z`;
  return (
    <svg
      role="img"
      aria-label={`${dayLabel(today)}부터 ${dayLabel(plan.range.to)}까지의 잔액`}
      viewBox={`0 0 ${WIDTH} 68`}
      className="mt-1 block h-[68px] w-full"
    >
      {[
        { key: "above", y: 0, height: zero, tone: "text-foreground" },
        { key: "below", y: zero, height: 68 - zero, tone: "text-status-urgent" },
      ].map(({ key, y, height, tone }) => (
        <g key={key} className={tone} clipPath={`url(#${id}-${key})`}>
          <clipPath id={`${id}-${key}`}>
            <rect x={0} width={WIDTH} y={y} height={height} />
          </clipPath>
          <path d={area} fill="currentColor" fillOpacity={0.09} />
          <path d={line} fill="none" stroke="currentColor" strokeWidth={2} />
        </g>
      ))}
      <line x1={0} x2={WIDTH} y1={zero} y2={zero} className="stroke-slate-200" />
      <circle cx={points[0][0]} cy={points[0][1]} r={4} strokeWidth={2.5} className={cn("fill-white", values[0] < 0 ? "stroke-status-urgent" : "stroke-foreground")} />
      {days.map((day, i) =>
        i === 0 || (weekday(day) === "월" && i > 2 && i < count - 1) ? (
          <text
            key={day}
            x={i === 0 ? 0 : xOf(i)}
            y={64}
            textAnchor={i === 0 ? "start" : "middle"}
            className={cn("text-[14px]", i === 0 ? "fill-foreground font-semibold" : "fill-slate-500")}
          >
            {i === 0 ? "오늘" : shortDay(day)}
          </text>
        ) : null,
      )}
    </svg>
  );
}

/** operator 에게는 잔액 대신 이번 7일의 돈을 보여 준다. */
function SoonSummary({ plan, today }: { plan: CashFlowPlan; today: string }) {
  const income = incomeSoon(plan, today);
  const line = (label: string, { amount, unknown }: { amount: number; unknown: number }, tone?: string) => (
    <div className="flex h-14 items-center justify-between gap-3 border-b border-slate-100 last:border-b-0">
      <span className="text-sm text-slate-600">
        {label}
        {unknown > 0 && <span className="font-semibold text-status-caution-text"> + 미정 {unknown}건</span>}
      </span>
      <strong className={cn("text-xl font-bold", tone)}>{won(amount)}</strong>
    </div>
  );
  return (
    <>
      {line("7일 안에 보낼 돈", plan.soon)}
      {line("7일 안에 받을 돈", income, MONEY_DIRECTION_TEXT.in)}
    </>
  );
}

function Row({ row, onOpen }: { row: CashFlowRow; onOpen: () => void }) {
  const status = row.done
    ? `${verb(row)}완료`
    : row.seenInBank
      ? `${shortDay(row.seenInBank)} 통장에 ${row.direction === "in" ? "들어온" : "나간"} 기록`
      : kindText(row);
  return (
    <button type="button" onClick={onOpen} className={cn("phone-card flex w-full items-center gap-3 py-2.5 pl-3 pr-4 text-left", PRESS, PHONE_FOCUS)}>
      <Photo name={row.counterparty} className="size-10 rounded-full text-[15px]" />
      <span className="min-w-0 flex-1">
        <PhoneAmount amount={row.amount} income={row.direction === "in"} done={row.done} className="block text-left text-base leading-5" />
        <span className={cn("mt-0.5 block truncate text-[13px] leading-[18px]", row.done ? "text-muted-foreground" : "text-slate-700")}>{row.counterparty}</span>
        <span className="block truncate text-xs leading-4 text-slate-600">{[status, row.title].filter(Boolean).join(" · ")}</span>
      </span>
      <span className="shrink-0 text-right leading-[18px] tabular-nums">
        {row.date ? (
          <>
            <strong className={cn("block text-sm font-semibold", row.overdue ? "text-status-urgent-text" : row.done ? "text-muted-foreground" : "text-foreground")}>
              {shortDay(row.date)}
            </strong>
            <span className="text-xs text-slate-600">{weekday(row.date)}</span>
          </>
        ) : (
          <strong className="text-sm font-semibold text-status-caution-text">미정</strong>
        )}
      </span>
    </button>
  );
}

function PaySheet({ row, today, isOperator, open, onClose }: { row: CashFlowRow; today: string; isOperator: boolean; open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [saving, startSave] = useTransition();
  const { campaignId, flagField } = row;
  const undo = row.undoable;

  const mark = async (done: boolean) => {
    const result = await patchCampaignSettlementStatus(
      campaignId!,
      { [flagField!]: done },
      { fallbackError: "처리하지 못했습니다. 다시 시도해주세요." },
    );
    if (!result.ok) toast.error(result.error);
    return result.ok;
  };
  const submit = () =>
    startSave(async () => {
      if (await mark(!undo)) {
        onClose();
        if (undo) toast.success(`${row.counterparty} ${verb(row)} 처리를 되돌렸습니다.`);
        else {
          toast.success(`${row.counterparty} ${verb(row)}완료로 표시했습니다.`, {
            action: {
              label: "되돌리기",
              onClick: async () => {
                await mark(false);
                router.refresh();
              },
            },
          });
        }
      }
      startSave(() => router.refresh());
    });

  return (
    <DetailSheet
      open={open}
      onClose={onClose}
      title={row.counterparty}
      sub={row.done ? `${verb(row)}완료` : kindText(row)}
      amount={<PhoneAmount amount={row.amount} income={row.direction === "in"} done={row.done} className="text-[22px] font-bold" />}
      action={
        (undo || isMarkable(row, today)) && (
          <Button type="button" variant={undo ? "outline" : "default"} disabled={saving} onClick={submit} className="h-12 flex-1 rounded-xl text-base font-bold">
            {undo ? `${verb(row)}완료 되돌리기` : `${verb(row)} 처리`}
          </Button>
        )
      }
    >
      {row.accounts.map((account) => (
        <AccountLine key={account.text} account={account} />
      ))}
      {!isOperator && !row.done && campaignId && row.direction === "out" && row.accounts.length === 0 && (
        <DetailLine label="계좌">
          <span className="text-status-caution-text">미등록</span>
        </DetailLine>
      )}
      <DetailLine label={row.done ? `${verb(row)}한 날` : `${verb(row)} 예정일`}>{row.date ? dayLabel(row.date) : "미정"}</DetailLine>
      {row.partial && (
        <>
          <DetailLine label="전체 금액">{won(row.partial.total)}</DetailLine>
          <DetailLine label={`이미 ${row.direction === "in" ? "받은" : "보낸"} 돈`}>{won(row.partial.paid)}</DetailLine>
        </>
      )}
      {row.seenInBank && <DetailLine label="통장 기록">{dayLabel(row.seenInBank)}</DetailLine>}
      {row.title && <DetailLine label="캠페인">{row.title}</DetailLine>}
    </DetailSheet>
  );
}

function AccountLine({ account }: { account: CashFlowAccount }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(account.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("복사하지 못했습니다.");
    }
  }
  return (
    <div className="flex min-h-[60px] items-center justify-between gap-3 border-b border-slate-100 py-2">
      <div className="min-w-0 leading-5">
        <span className="block text-xs text-slate-600">예금주 {account.holder}</span>
        <strong className="block break-words text-base font-semibold tabular-nums">{account.text}</strong>
      </div>
      <Button type="button" variant="ghost" onClick={copy} className={cn("h-11 shrink-0 rounded-xl px-3.5 text-sm", SELECTED_TOGGLE)}>
        <span aria-live="polite">{copied ? "복사했어요" : "계좌 복사"}</span>
      </Button>
    </div>
  );
}
