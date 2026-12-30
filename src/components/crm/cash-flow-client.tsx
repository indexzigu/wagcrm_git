"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDownLeftIcon,
  ArrowUpRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleHelpIcon,
  CreditCardIcon,
  PencilIcon,
  SearchIcon,
  TrendingDownIcon,
  WalletIcon,
  type LucideIcon,
} from "lucide-react";

import { BankImportDialog } from "./bank-import-dialog";
import { FOCUS_RING, WonInput, cashFlowUrl, dayLabel, monthAround, ledgerTotals, won, type CashFlowTab } from "./cash-flow-parts";
import { CashFlowSchedule } from "./cash-flow-schedule";
import { CashFlowTransactions, type TransactionFilter } from "./cash-flow-transactions";
import { CrmShell } from "./crm-shell";
import { MonthPicker } from "./month-picker";
import { MONEY_STRIP_CLASS } from "./money-summary-strip";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { CashFlowPageData } from "@/lib/cash-flow-data";
import { firstShownDay, weekStart, type CashFlowFilter } from "@/lib/cash-flow-plan";
import { isReadyForBook, lacksSpender } from "@/lib/ledger-book";
import { FIRST_LEDGER_YEAR } from "@/lib/ledger-year";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

const TAB_CLASS =
  "h-9 rounded-none border-0 border-b-2 border-transparent bg-transparent px-3 text-xs text-muted-foreground shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:font-bold data-[state=active]:text-foreground data-[state=active]:shadow-none!";

/**
 * 자금 일정 — 「언제까지 얼마가 필요하고, 지금 얼마가 있는가」와 통장 거래 분류.
 * 판정은 `cash-flow-plan.ts`(일정·잔액)와 `ledger-book.ts`(분류·장부)가 한다.
 */
export function CashFlowClient({ data, initialTab }: { data: CashFlowPageData; initialTab: CashFlowTab }) {
  const router = useRouter();
  const [loadingMonth, startMonth] = useTransition();
  const { today, ledger, isOperator } = data;
  const [tab, setTab] = useState<CashFlowTab>(initialTab);
  const [filter, setFilter] = useState<CashFlowFilter>("all");
  const [query, setQuery] = useState("");
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set([firstShownDay(today)]));
  const [day, setDay] = useState<string | null>(null);
  const [moveFilter, setMoveFilter] = useState<TransactionFilter>("all");
  const [moveQuery, setMoveQuery] = useState("");

  const urlOf = (nextTab: CashFlowTab, month: string) => cashFlowUrl(nextTab, month, today);
  function openTab(next: CashFlowTab) {
    setTab(next);
    window.history.replaceState(null, "", urlOf(next, ledger.month));
  }
  function openMonth(month: string) {
    setMoveFilter("all");
    startMonth(() => router.replace(urlOf("transactions", month), { scroll: false }));
  }
  function showOthers(month: string) {
    setTab("transactions");
    setMoveQuery("");
    if (month === ledger.month) window.history.replaceState(null, "", urlOf("transactions", month));
    else openMonth(month);
    setMoveFilter("others");
  }
  function goToDay(next: string | null) {
    setDay(next);
    if (!next) return;
    setFilter("all");
    setQuery("");
    setFolded((current) => new Set([...current].filter((week) => week !== weekStart(next))));
  }
  function showSchedule(next: CashFlowFilter) {
    setFilter(next);
    setQuery("");
  }

  return (
    <CrmShell>
      <div className="flex w-full flex-col px-5 pb-5 pt-5 md:px-8">
        <div role="group" aria-label="금액 요약" className={cn(MONEY_STRIP_CLASS, "mb-4")}>
          {!isOperator && <Balance data={data} />}
          {tab === "schedule" ? (
            <ScheduleStats data={data} onDay={goToDay} onFilter={showSchedule} />
          ) : (
            <TransactionStats data={data} onFilter={setMoveFilter} />
          )}
        </div>
        <Tabs
          value={tab}
          onValueChange={(next) => openTab(next as CashFlowTab)}
          className="gap-0 rounded-2xl border border-transparent bg-card shadow-ambient"
        >
          <div className="flex min-h-12 flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
            <TabsList className="h-9 bg-transparent p-0 shadow-none">
              <TabsTrigger value="schedule" className={TAB_CLASS}>
                지급일정
              </TabsTrigger>
              <TabsTrigger value="transactions" className={TAB_CLASS}>
                거래내역
              </TabsTrigger>
            </TabsList>
            <div className="flex flex-wrap items-center gap-2">
              {tab === "transactions" && <MonthNav month={ledger.month} today={today} disabled={loadingMonth} onChange={openMonth} />}
              {tab === "schedule" ? (
                <Search value={query} onChange={setQuery} />
              ) : (
                <Search value={moveQuery} onChange={setMoveQuery} />
              )}
              {tab === "transactions" && !isOperator && (
                <>
                  <BankImportDialog month={ledger.month} />
                  <BookDownload data={data} />
                </>
              )}
            </div>
          </div>
          <TabsContent value="schedule" className="px-5 pb-5 pt-4">
            <CashFlowSchedule
              data={data}
              filter={filter}
              onFilter={setFilter}
              query={query}
              folded={folded}
              onFold={(week) =>
                setFolded((current) => {
                  const next = new Set(current);
                  if (!next.delete(week)) next.add(week);
                  return next;
                })
              }
              day={day}
              onDay={goToDay}
              onShowOthers={showOthers}
            />
          </TabsContent>
          <TabsContent value="transactions" className={cn("px-5 pb-5 pt-4", loadingMonth && "opacity-60")}>
            <CashFlowTransactions
              items={ledger.items}
              options={ledger.options}
              isOperator={isOperator}
              filter={moveFilter}
              onFilter={setMoveFilter}
              query={moveQuery}
            />
          </TabsContent>
        </Tabs>
      </div>
    </CrmShell>
  );
}

const STAT_CLASS = "flex shrink-0 items-center gap-1.5";

/** 요약띠 한 칸. 누르면 아래 표가 그 내용으로 바뀐다. */
function Stat({
  icon: Icon,
  label,
  tone,
  hint,
  onClick,
  children,
}: {
  icon: LucideIcon;
  label: string;
  tone?: "urgent" | "caution";
  hint?: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  const body = (
    <>
      <Icon aria-hidden className="size-3.5 text-muted-foreground" />
      <span className="font-medium">{label}:</span>
      <span
        className={cn(
          "font-semibold tabular-nums text-foreground",
          tone === "urgent" && "text-status-urgent-text",
          tone === "caution" && "text-status-caution-text",
          onClick && "group-hover:underline group-hover:underline-offset-4",
        )}
      >
        {children}
      </span>
    </>
  );
  const content = onClick ? (
    <button type="button" onClick={onClick} className={cn(STAT_CLASS, "group rounded-sm", FOCUS_RING)}>
      {body}
    </button>
  ) : (
    <div className={STAT_CLASS} tabIndex={hint ? 0 : undefined}>
      {body}
    </div>
  );
  if (!hint) return content;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{content}</TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
}

function StatGroup({ children }: { children: ReactNode }) {
  // 잔액 칸이 앞에 없으면(operator) 이 묶음이 첫 칸이라 구분선이 필요 없다.
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-l border-border pl-6 first:border-l-0 first:pl-0">
      {children}
    </div>
  );
}

function asOfText({ asOf, source }: NonNullable<CashFlowPageData["balanceFrom"]>): string {
  const at = new Intl.DateTimeFormat("ko-KR", {
    month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Seoul",
  }).format(new Date(asOf));
  return `${at}에 ${source === "bank" ? "통장 거래에 찍힌" : "적은"} 잔액에서, 그 뒤에 처리한 돈을 더하고 뺐어요. 누르면 고칠 수 있어요`;
}

function Balance({ data }: { data: CashFlowPageData }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const { plan, balanceFrom } = data;

  async function save(amount: number) {
    const response = await fetch("/api/cash-balance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount }),
    }).catch(() => null);
    if (!response?.ok) toast.error("잔액을 저장하지 못했습니다. 다시 시도해주세요.");
    router.refresh();
  }

  if (editing) {
    return (
      <div className={STAT_CLASS}>
        <WalletIcon aria-hidden className="size-3.5" />
        <span className="font-medium">통장 잔액:</span>
        <WonInput
          value={plan.balance}
          label="통장 잔액"
          allowNegative
          onSave={save}
          onClose={() => setEditing(false)}
          className="-my-1 h-6 w-28 text-xs font-semibold"
        />
      </div>
    );
  }
  return (
    <Stat
      icon={WalletIcon}
      label="통장 잔액"
      tone={plan.balance == null ? "caution" : plan.balance < 0 ? "urgent" : undefined}
      hint={balanceFrom ? asOfText(balanceFrom) : "은행 앱에서 본 잔액을 적으면 날마다 얼마가 남는지 계산돼요"}
      onClick={() => setEditing(true)}
    >
      <span className="inline-flex items-center gap-1.5">
        {plan.balance == null ? "적어 주세요" : `${won(plan.balance)}원`}
        <PencilIcon aria-hidden className="size-3 text-muted-foreground" />
      </span>
    </Stat>
  );
}

function ScheduleStats({
  data: { plan, today },
  onDay,
  onFilter,
}: {
  data: CashFlowPageData;
  onDay: (day: string) => void;
  onFilter: (filter: CashFlowFilter) => void;
}) {
  const { lowest, soon, unknown, stillSelling, noChannel } = plan;
  const short = lowest != null && lowest.balance < 0;
  const skipped = [
    stillSelling > 0 && `아직 판매 중이라 정해지지 않은 ${stillSelling}건`,
    noChannel > 0 && `판매 채널이 없는 캠페인 ${noChannel}건`,
  ].filter(Boolean);
  return (
    <StatGroup>
      {lowest && (
        <Stat
          icon={TrendingDownIcon}
          label={short ? `${dayLabel(lowest.date)} 모자라는 돈` : `가장 적은 날 ${lowest.date === today ? "오늘" : dayLabel(lowest.date)}`}
          tone={short ? "urgent" : undefined}
          hint={unknown > 0 ? "날짜나 금액을 모르는 돈은 빼고 계산했어요" : undefined}
          onClick={() => onDay(lowest.date)}
        >
          {won(Math.abs(lowest.balance))}원
        </Stat>
      )}
      <Stat icon={ArrowUpRightIcon} label="7일 안에 보낼 돈" onClick={() => onFilter("out")}>
        {won(soon.amount)}원{soon.unknown > 0 && <span className="font-medium text-status-caution-text"> + 미정 {soon.unknown}건</span>}
      </Stat>
      <Stat
        icon={CircleHelpIcon}
        label="날짜·금액 미정"
        hint={skipped.length > 0 ? `${skipped.join(", ")}은 여기에 없어요` : undefined}
        onClick={() => onFilter("unknown")}
      >
        {unknown}건
      </Stat>
    </StatGroup>
  );
}

function TransactionStats({ data: { ledger }, onFilter }: { data: CashFlowPageData; onFilter: (filter: TransactionFilter) => void }) {
  const month = `${Number(ledger.month.slice(5))}월`;
  const totals = ledgerTotals(ledger.items);
  const todo = ledger.items.filter((item) => !item.category).length;
  const noSpender = ledger.items.filter(lacksSpender).length;
  return (
    <StatGroup>
      <Stat icon={ArrowDownLeftIcon} label={`${month} 들어온 돈`} onClick={() => onFilter("in")}>
        {won(totals.in)}원
      </Stat>
      <Stat icon={ArrowUpRightIcon} label={`${month} 나간 돈`} onClick={() => onFilter("out")}>
        {won(totals.out)}원
      </Stat>
      <Stat icon={CircleHelpIcon} label="분류 전" onClick={() => onFilter("todo")}>
        {todo}건
      </Stat>
      <Stat
        icon={CreditCardIcon}
        label="직원 카드"
        hint={noSpender > 0 ? `카드 사용자를 고르지 않은 ${noSpender}건은 빠져 있어요` : undefined}
        onClick={() => onFilter("staff")}
      >
        {won(totals.staff)}원
      </Stat>
    </StatGroup>
  );
}

function MonthNav({
  month,
  today,
  disabled,
  onChange,
}: {
  month: string;
  today: string;
  disabled: boolean;
  onChange: (month: string) => void;
}) {
  const { previous, next } = monthAround(month, today);
  const step = (label: string, Icon: LucideIcon, target: string | null) => (
    <button
      type="button"
      aria-label={label}
      disabled={disabled || !target}
      onClick={() => target && onChange(target)}
      className={cn("grid size-7 place-items-center rounded-lg text-slate-700 hover:bg-muted disabled:pointer-events-none disabled:text-slate-300", FOCUS_RING)}
    >
      <Icon aria-hidden className="size-3.5" />
    </button>
  );
  return (
    <div role="group" aria-label="달 고르기" className="flex h-9 items-center rounded-lg border border-key-edge bg-card bg-(image:--face-key) px-1 shadow-key">
      {step("앞 달", ChevronLeftIcon, previous)}
      <MonthPicker
        month={month}
        today={today}
        disabled={disabled}
        onChange={onChange}
        className={cn("h-7 min-w-24 rounded-lg px-1.5 text-xs font-semibold hover:bg-muted data-[state=open]:bg-muted", FOCUS_RING)}
      />
      {step("다음 달", ChevronRightIcon, next)}
    </div>
  );
}

function Search({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <InputGroup className="h-9 rounded-lg border border-well-edge bg-well shadow-well sm:w-64">
      <InputGroupAddon>
        <SearchIcon aria-hidden className="size-4 text-muted-foreground" />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="거래처 찾기"
        aria-label="거래처 찾기"
        className="h-full text-xs md:text-xs"
      />
    </InputGroup>
  );
}

function BookDownload({ data: { ledger } }: { data: CashFlowPageData }) {
  const year = ledger.month.slice(0, 4);
  const waiting = ledger.items.filter((item) => !isReadyForBook(item)).length;
  if (Number(year) < FIRST_LEDGER_YEAR) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" variant="outline" aria-disabled className="h-9 text-xs aria-disabled:cursor-default aria-disabled:opacity-50">
            장부 내려받기
          </Button>
        </TooltipTrigger>
        <TooltipContent>장부는 {FIRST_LEDGER_YEAR}년부터 내려받을 수 있어요</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button asChild variant="outline" className="h-9 text-xs">
          <a href={`/api/ledger/export?year=${year}`} download>
            장부 내려받기
          </a>
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {year}년 거래를 엑셀로 내려받아요. 분류나 증빙을 고르지 않은 거래는 빠져요{waiting > 0 && `(이 달 ${waiting}건)`}
      </TooltipContent>
    </Tooltip>
  );
}
