"use client";

import { useMemo, useOptimistic, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { DayText, FOCUS_RING, FilterChips, TOP_AREA_HEIGHT, won } from "./cash-flow-parts";
import { Button } from "@/components/ui/button";
import { DataEmpty } from "@/components/ui/empty";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { CampaignOption, LedgerItem } from "@/lib/cash-flow-data";
import { sameAmount } from "@/lib/cash-flow-plan";
import { patchCampaignSettlementStatus } from "@/lib/campaign-patch";
import {
  LEDGER_CATEGORIES,
  LEDGER_CATEGORY_KEYS,
  LEDGER_EVIDENCES,
  LEDGER_EVIDENCE_KEYS,
  SPENDERS,
  SPENDER_KEYS,
  hasSpender,
  spenderOf,
  needsEvidence,
  usualEvidence,
  type LedgerCategory,
  type LedgerEvidence,
  type Spender,
} from "@/lib/ledger-book";
import { WITHHOLDING_RATE } from "@/lib/seller-tax-utils";
import { SELECTED_TOGGLE, UNSELECTED_TOGGLE } from "@/lib/selection-tone";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

const GRID = "grid grid-cols-[88px_minmax(0,1fr)_136px_104px_88px_128px_repeat(3,100px)] items-center gap-2.5";
/** 잔액 칸이 없는 표 — operator 에게는 잔액 자리 자체를 두지 않는다. */
const GRID_NO_BALANCE = "grid grid-cols-[88px_minmax(0,1fr)_136px_104px_88px_128px_repeat(2,100px)] items-center gap-2.5 pr-2";
const TODO = "분류 전";
const TOP_CATEGORIES = 9;

const FILTERS = [
  ["all", "전체"],
  ["in", "들어온 돈"],
  ["out", "나간 돈"],
  ["others", "캠페인 외"],
  ["todo", TODO],
  ["auto", "자동 분류"],
  ["staff", "직원 카드"],
  ["noSpender", "사용자 미정"],
] as const;

/** 위의 것이거나, 막대에서 고른 분류(`cat:` + 이름)다. */
export type TransactionFilter = (typeof FILTERS)[number][0] | `cat:${string}`;

const CATEGORY_GROUPS = [
  { kind: "expense", label: "비용" },
  { kind: "income", label: "수입" },
  { kind: "excluded", label: "장부에서 빼기" },
] as const;

const EVIDENCE_HINT = `세금계산서·사업용카드·현금영수증은 부가세를 돌려받아요. 해외 결제·면세 계산서·간이영수증은 돌려받지 못해요. 원천징수는 ${WITHHOLDING_RATE.label}를 떼고 보낸 돈이고, 플랫폼 정산은 수수료를 떼고 들어온 돈이에요.`;

/** 자동으로 넣고 아직 확인하지 않은 분류인가. */
const isAuto = (item: LedgerItem) => item.category != null && !item.confirmed;

/** 카드 거래인데 누가 썼는지 아직 모르는가. */
export const lacksSpender = (item: LedgerItem) => hasSpender(item) && !item.spentBy;

const categoryName = (item: LedgerItem) => (item.category ? LEDGER_CATEGORIES[item.category].label : TODO);

/** 저장한 결과를 돌려준다. 실패하면 알리고 null 이다. */
async function patchJson(url: string, body: unknown): Promise<{ updated: number; followed?: number } | null> {
  const response = await fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (response?.ok) return response.json();
  toast.error("저장하지 못했습니다. 다시 시도해주세요.");
  return null;
}

const confirmItems = (items: LedgerItem[]) =>
  patchJson("/api/ledger/confirm", { items: items.map(({ id, category, evidence }) => ({ id, category, evidence })) });

type Bar = { name: string; amount: number; members: string[] };

/** 나간 돈을 분류별로 더한다. 열 가지가 넘으면 나머지를 한 줄로 묶어 합계가 나간 돈과 같게 둔다. */
function categoryBars(items: LedgerItem[]): Bar[] {
  const totals = new Map<string, number>();
  for (const item of items) {
    if (item.amount < 0) totals.set(categoryName(item), (totals.get(categoryName(item)) ?? 0) - item.amount);
  }
  const bars = [...totals].sort((a, b) => b[1] - a[1]).map(([name, amount]): Bar => ({ name, amount, members: [name] }));
  if (bars.length <= TOP_CATEGORIES + 1) return bars;
  const rest = bars.slice(TOP_CATEGORIES);
  return [
    ...bars.slice(0, TOP_CATEGORIES),
    { name: `그 외 ${rest.length}가지`, amount: rest.reduce((sum, bar) => sum + bar.amount, 0), members: rest.map((bar) => bar.name) },
  ];
}

export function CashFlowTransactions({
  items,
  options,
  isOperator,
  filter,
  onFilter,
  query,
}: {
  items: LedgerItem[];
  options: CampaignOption[];
  isOperator: boolean;
  filter: TransactionFilter;
  onFilter: (next: TransactionFilter) => void;
  query: string;
}) {
  const bars = useMemo(() => categoryBars(items), [items]);
  const largest = Math.max(1, ...bars.map((bar) => bar.amount));
  const word = query.trim().toLowerCase();
  const picked = filter.startsWith("cat:") ? bars.find((bar) => `cat:${bar.name}` === filter) : undefined;
  // 방금 고른 줄이 보던 목록에서 바로 빠지면 아래 줄이 올라와 엉뚱한 거래를 누르게 된다 — 보기를 바꿀 때까지 남긴다.
  const [touched, setTouched] = useState<{ filter: TransactionFilter; ids: ReadonlySet<string> }>({ filter, ids: new Set() });
  if (touched.filter !== filter) setTouched({ filter, ids: new Set() });
  const keep = (id: string) => setTouched(({ ids }) => ({ filter, ids: new Set(ids).add(id) }));
  const shown = items.filter((item) => {
    if (word && !`${item.counterparty} ${item.linkedTitle ?? ""}`.toLowerCase().includes(word)) return false;
    if (filter === "in") return item.amount > 0;
    if (filter === "out") return item.amount < 0;
    if (filter === "others") return !item.linked;
    if (filter === "todo") return !item.category;
    if (filter === "auto") return isAuto(item);
    if (filter === "staff") return item.spentBy === "STAFF" || touched.ids.has(item.id);
    if (filter === "noSpender") return lacksSpender(item) || touched.ids.has(item.id);
    return !picked || (item.amount < 0 && picked.members.includes(categoryName(item)));
  });

  if (items.length === 0) return <DataEmpty title="이 달의 통장 거래가 없습니다" />;

  return (
    <>
      {bars.length === 0 ? (
        <div className={TOP_AREA_HEIGHT} />
      ) : (
        <div role="group" aria-label="분류별 나간 돈" className={cn(TOP_AREA_HEIGHT, "-mx-2 grid grid-flow-col grid-cols-2 grid-rows-5 gap-x-8")}>
          {bars.map((bar) => {
            const value = `cat:${bar.name}` as const;
            const active = filter === value;
            const todo = bar.name === TODO;
            return (
              <button
                key={bar.name}
                type="button"
                aria-pressed={active}
                onClick={() => onFilter(active ? "all" : value)}
                className={cn(
                  "grid grid-cols-[128px_minmax(0,1fr)_92px] items-center gap-3 rounded-lg px-2 text-left",
                  FOCUS_RING,
                  active ? "bg-primary/10" : "hover:bg-muted",
                )}
              >
                <span
                  className={cn(
                    "truncate text-xs",
                    todo ? "font-bold text-status-caution-text" : active ? "font-bold text-primary" : "font-medium text-slate-700",
                  )}
                >
                  {bar.name}
                </span>
                <span aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <span
                    className={cn("block h-full rounded-full", todo ? "bg-status-pending" : "bg-primary")}
                    style={{ width: `${(bar.amount / largest) * 100}%` }}
                  />
                </span>
                <span className="text-right text-[13px] font-semibold tabular-nums text-foreground">{won(bar.amount)}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="mt-5 flex items-end justify-between gap-3">
        <FilterChips label="거래 보기" items={FILTERS} value={filter} onChange={onFilter} />
        {!isOperator && <ConfirmAuto items={shown.filter(isAuto)} />}
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-[1080px] text-[13px]">
          <div className={cn(isOperator ? GRID_NO_BALANCE : GRID, "mt-2 h-8 border-b border-border text-xs text-muted-foreground")}>
            <span className="pl-2">날짜</span>
            <span>거래처</span>
            <span>분류</span>
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0} className={cn("w-fit cursor-help rounded-sm underline decoration-dotted underline-offset-4", FOCUS_RING)}>
                  증빙
                </span>
              </TooltipTrigger>
              <TooltipContent>{EVIDENCE_HINT}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0} className={cn("w-fit cursor-help rounded-sm underline decoration-dotted underline-offset-4", FOCUS_RING)}>
                  카드 사용자
                </span>
              </TooltipTrigger>
              <TooltipContent>온라인·자동 결제는 「대표」로 미리 골라 둬요.</TooltipContent>
            </Tooltip>
            <span>캠페인</span>
            <span className="text-right">나간 돈</span>
            <span className="text-right">들어온 돈</span>
            {!isOperator && <span className="pr-2 text-right">잔액</span>}
          </div>
          {shown.length === 0 && <DataEmpty title="찾는 거래가 없습니다" />}
          {shown.map((item) => (
            <TransactionRow key={item.id} item={item} options={options} isOperator={isOperator} onSpender={() => keep(item.id)} />
          ))}
        </div>
      </div>
    </>
  );
}

/** 보이는 자동 분류를 한 번에 확인한다. */
function ConfirmAuto({ items }: { items: LedgerItem[] }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  if (items.length === 0) return null;

  async function confirm() {
    setSaving(true);
    const saved = await confirmItems(items);
    if (saved) {
      toast.success(`자동 분류 ${saved.updated}건을 확인했습니다.`);
      router.refresh();
    }
    setSaving(false);
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="outline" className="h-8 text-xs" disabled={saving} onClick={confirm}>
          자동 분류 {items.length}건 확인
        </Button>
      </TooltipTrigger>
      <TooltipContent>지금 보이는 자동 분류를 맞다고 확인해요. 확인한 거래만 장부에 들어가고, 다음 거래가 그 분류를 따라가요.</TooltipContent>
    </Tooltip>
  );
}

// 표 안의 고르기 칸은 글자처럼 보이다가 올리면 테두리와 화살표가 생긴다.
const SELECT_CLASS =
  "-ml-1.5 h-7 w-[calc(100%+6px)] border-transparent px-1.5 py-0 text-xs hover:border-border hover:bg-card data-[state=open]:border-border data-[state=open]:bg-card [&>svg]:size-3.5 [&>svg]:opacity-0 hover:[&>svg]:opacity-100 focus-visible:[&>svg]:opacity-100 data-[state=open]:[&>svg]:opacity-100";
const NONE = "none";
const CONFIRM = "confirm";

function TransactionRow({
  item,
  options,
  isOperator,
  onSpender,
}: {
  item: LedgerItem;
  options: CampaignOption[];
  isOperator: boolean;
  onSpender: () => void;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = saving || refreshing;
  const deposit = item.amount > 0;

  async function run(work: () => Promise<boolean>) {
    setSaving(true);
    await work();
    setSaving(false);
    startRefresh(() => router.refresh());
  }
  const classify = (ids: string[], category: LedgerCategory | null, evidence: LedgerEvidence | null) =>
    patchJson("/api/ledger", { ids, category, evidence });

  const pickCategory = (value: string) =>
    run(async () => {
      if (value === CONFIRM) return Boolean(await confirmItems([item]));
      const category = value === NONE ? null : (value as LedgerCategory);
      const evidence =
        category && needsEvidence(category)
          ? ((item.hint?.category === category ? item.hint.evidence : null) ?? item.evidence ?? usualEvidence(item))
          : null;
      const saved = await classify([item.id], category, evidence);
      if (saved?.followed) toast.success(`${item.counterparty}의 확인 전 거래 ${saved.followed}건도 같은 분류로 바꿨습니다.`);
      return saved != null;
    });

  const link = (value: string) => {
    const [campaignId, slot] = value === NONE ? [null, null] : value.split("|");
    return patchJson("/api/ledger/link", { id: item.id, campaignId, slot: slot || null });
  };
  async function mark({ campaignId, flagField }: CampaignOption, done: boolean): Promise<boolean> {
    const result = await patchCampaignSettlementStatus(
      campaignId,
      { [flagField!]: done },
      { fallbackError: "처리하지 못했습니다. 다시 시도해주세요." },
    );
    if (!result.ok) toast.error(result.error);
    return result.ok;
  }

  const pickCampaign = (value: string) =>
    run(async () => {
      const option = options.find((candidate) => candidate.value === value);
      const previous = options.find((candidate) => candidate.value === item.linked);
      if (!(await link(value))) return false;

      if (option?.flagField && !option.done) {
        if (!(await mark(option, true))) {
          // 이어진 채로 두면 같은 캠페인을 다시 골라 처리할 수 없다.
          await link(item.linked ?? NONE);
          return false;
        }
        const gap = option.amount == null || sameAmount(Math.abs(item.amount), option.amount) ? 0 : Math.abs(item.amount) - option.amount;
        toast.success(
          `${option.title} ${option.kindLabel}을 완료로 표시했습니다.${gap !== 0 ? ` 적힌 금액보다 ${won(Math.abs(gap))}원 ${gap > 0 ? "많습니다" : "적습니다"}.` : ""}`,
          {
            action: {
              label: "되돌리기",
              onClick: async () => {
                if (await mark(option, false)) await link(item.linked ?? NONE);
                router.refresh();
              },
            },
          },
        );
      }
      if (previous?.flagField && previous.done) {
        toast.info(`${previous.title} ${previous.kindLabel}은 아직 완료로 남아 있습니다.`, {
          action: {
            label: "완료 되돌리기",
            onClick: async () => {
              await mark(previous, false);
              router.refresh();
            },
          },
        });
      }
      return true;
    });

  return (
    <div className={cn(isOperator ? GRID_NO_BALANCE : GRID, "min-h-10 border-b border-border tabular-nums hover:bg-muted/50", busy && "opacity-60")}>
      <span className="pl-2">
        <DayText date={item.date} />
      </span>
      <span className="truncate font-semibold" title={item.counterparty}>
        {item.counterparty}
      </span>
      {isOperator ? (
        <>
          <span className={cn("text-xs", item.category ? "text-slate-700" : "font-bold text-status-caution-text")}>{categoryName(item)}</span>
          <span className="text-xs text-slate-700">{item.evidence && LEDGER_EVIDENCES[item.evidence].label}</span>
          <span className="text-xs text-slate-700">{item.spentBy && SPENDERS[item.spentBy]}</span>
          <span className="truncate text-xs text-slate-700" title={item.linkedTitle ?? undefined}>
            {item.linkedShortTitle}
          </span>
        </>
      ) : (
        <>
          <CategorySelect item={item} deposit={deposit} disabled={busy} onPick={pickCategory} />
          <EvidenceSelect
            item={item}
            disabled={busy}
            onPick={(evidence) => run(async () => (await classify([item.id], item.category, evidence)) != null)}
          />
          <SpenderToggle item={item} onPick={onSpender} />
          <CampaignSelect
            item={item}
            options={options.filter((option) => (option.direction === "in") === deposit)}
            disabled={busy}
            onPick={pickCampaign}
          />
        </>
      )}
      <span className="text-right font-semibold">{!deposit && won(-item.amount)}</span>
      <span className="text-right font-semibold">{deposit && won(item.amount)}</span>
      {!isOperator && (
        <span className="pr-2 text-right font-semibold text-muted-foreground">{item.balance == null ? "—" : won(item.balance)}</span>
      )}
    </div>
  );
}

function CategorySelect({ item, deposit, disabled, onPick }: { item: LedgerItem; deposit: boolean; disabled: boolean; onPick: (value: string) => void }) {
  const { hint } = item;
  const groups = deposit ? [...CATEGORY_GROUPS].sort((a, b) => Number(b.kind === "income") - Number(a.kind === "income")) : CATEGORY_GROUPS;
  return (
    <Select value={item.category ?? ""} onValueChange={onPick} disabled={disabled}>
      <SelectTrigger
        aria-label={`${item.counterparty} 분류`}
        className={cn(SELECT_CLASS, item.category ? "text-slate-700" : "font-bold data-placeholder:text-status-caution-text")}
      >
        <span className="flex min-w-0 items-baseline gap-1.5">
          <SelectValue placeholder={TODO} />
          {isAuto(item) && <span className="text-[11px] text-muted-foreground">자동</span>}
        </span>
      </SelectTrigger>
      <SelectContent position="popper">
        {isAuto(item) && (
          <SelectGroup>
            <SelectItem value={CONFIRM}>이 분류로 확인</SelectItem>
          </SelectGroup>
        )}
        {hint && (
          <SelectGroup>
            <SelectLabel>추천</SelectLabel>
            <SelectItem value={hint.category}>{LEDGER_CATEGORIES[hint.category].label}</SelectItem>
          </SelectGroup>
        )}
        {groups.map((group) => (
          <SelectGroup key={group.kind}>
            <SelectLabel>{group.label}</SelectLabel>
            {LEDGER_CATEGORY_KEYS.filter((key) => LEDGER_CATEGORIES[key].kind === group.kind && key !== hint?.category).map((key) => (
              <SelectItem key={key} value={key}>
                {LEDGER_CATEGORIES[key].label}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
        {item.category && <SelectItem value={NONE}>분류 지우기</SelectItem>}
      </SelectContent>
    </Select>
  );
}

function EvidenceSelect({ item, disabled, onPick }: { item: LedgerItem; disabled: boolean; onPick: (evidence: LedgerEvidence) => void }) {
  if (!item.category) return <span className="text-xs text-slate-700">{item.evidence && LEDGER_EVIDENCES[item.evidence].label}</span>;
  if (!needsEvidence(item.category)) return <span />;
  return (
    <Select value={item.evidence ?? ""} onValueChange={(value) => onPick(value as LedgerEvidence)} disabled={disabled}>
      <SelectTrigger aria-label={`${item.counterparty} 증빙`} className={cn(SELECT_CLASS, "text-slate-700 data-placeholder:font-bold data-placeholder:text-status-caution-text")}>
        <SelectValue placeholder="고르기" />
      </SelectTrigger>
      <SelectContent position="popper">
        {LEDGER_EVIDENCE_KEYS.map((key) => (
          <SelectItem key={key} value={key}>
            {LEDGER_EVIDENCES[key].label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** 한 번 눌러 고르고, 고른 것을 다시 누르면 지운다. 여러 줄을 이어서 누르므로 다른 줄은 저장을 기다리지 않는다. */
function SpenderToggle({ item, onPick }: { item: LedgerItem; onPick: () => void }) {
  const router = useRouter();
  const [saving, startSave] = useTransition();
  const [spentBy, showSpender] = useOptimistic(item.spentBy);
  if (!hasSpender(item)) return <span />;

  const pick = (next: Spender | null) => {
    onPick();
    startSave(async () => {
      showSpender(next ?? spenderOf({ ...item, spentBy: null }));
      await patchJson("/api/ledger/spender", { id: item.id, spentBy: next });
      startSave(() => router.refresh());
    });
  };
  return (
    <span role="group" aria-label={`${item.counterparty} 카드 사용자`} className="-ml-1.5 flex gap-0.5">
      {SPENDER_KEYS.map((key) => (
        <button
          key={key}
          type="button"
          aria-pressed={spentBy === key}
          disabled={saving}
          onClick={() => pick(spentBy === key ? null : key)}
          className={cn("h-7 rounded-md px-2 text-xs", FOCUS_RING, spentBy === key ? SELECTED_TOGGLE : cn(UNSELECTED_TOGGLE, "hover:bg-muted"))}
        >
          {SPENDERS[key]}
        </button>
      ))}
    </span>
  );
}

function CampaignSelect({
  item,
  options,
  disabled,
  onPick,
}: {
  item: LedgerItem;
  options: CampaignOption[];
  disabled: boolean;
  onPick: (value: string) => void;
}) {
  const guess = item.linked ? undefined : options.find((option) => option.value === item.guess);
  const line = (option: CampaignOption) => (
    <SelectItem key={option.value} value={option.value}>
      {option.title} · {option.kindLabel}
    </SelectItem>
  );
  return (
    <Select value={item.linked ?? ""} onValueChange={onPick} disabled={disabled}>
      <SelectTrigger
        aria-label={`${item.counterparty} 캠페인`}
        title={item.linkedTitle ?? undefined}
        className={cn(SELECT_CLASS, "text-slate-700", guess && "data-placeholder:text-status-caution-text")}
      >
        <SelectValue placeholder={guess && `${guess.shortTitle}?`}>{item.linkedShortTitle}</SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" className="max-w-sm">
        {guess && (
          <SelectGroup>
            <SelectLabel>이름과 금액이 같은 캠페인</SelectLabel>
            {line(guess)}
          </SelectGroup>
        )}
        {options.length > (guess ? 1 : 0) && (
          <SelectGroup>
            <SelectLabel>캠페인</SelectLabel>
            {options.filter((option) => option !== guess).map(line)}
          </SelectGroup>
        )}
        {options.length === 0 && !item.linked && <p className="px-2 py-1.5 text-xs text-muted-foreground">이을 캠페인이 없습니다</p>}
        {item.linked && <SelectItem value={NONE}>연결 지우기</SelectItem>}
      </SelectContent>
    </Select>
  );
}
