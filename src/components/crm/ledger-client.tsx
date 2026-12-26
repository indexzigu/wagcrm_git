"use client";

import { Fragment, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRightIcon, DownloadIcon, InfoIcon, PlusIcon } from "lucide-react";

import { CrmShell } from "./crm-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { DataEmpty } from "@/components/ui/empty";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatCurrency } from "@/lib/format";
import {
  LEDGER_CATEGORIES,
  LEDGER_CATEGORY_KEYS,
  LEDGER_EVIDENCES,
  LEDGER_EVIDENCE_KEYS,
  groupUnconfirmed,
  needsEvidence,
  summarizeBook,
  toBookLines,
  type LedgerCategory,
  type LedgerEvidence,
  type LedgerGroup,
  type LedgerRow,
} from "@/lib/ledger-book";
import { FIRST_LEDGER_YEAR } from "@/lib/ledger-year";
import { MONEY_DIRECTION_ICON, MONEY_DIRECTION_TEXT } from "@/lib/money-direction";
import { WITHHOLDING_RATE } from "@/lib/seller-tax-utils";
import { SELECTED_TOGGLE, UNSELECTED_TOGGLE } from "@/lib/selection-tone";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

const TOGGLE_CLASS =
  "inline-flex h-8 items-center rounded-lg px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring";

const CATEGORY_GROUPS = [
  { kind: "expense", label: "비용" },
  { kind: "income", label: "수입" },
  { kind: "excluded", label: "장부에서 빼기" },
] as const;

async function classify(ids: string[], category: LedgerCategory | null, evidence: LedgerEvidence | null) {
  const response = await fetch("/api/ledger", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids, category, evidence }),
  }).catch(() => null);
  if (!response?.ok) toast.error("저장하지 못했습니다. 다시 시도해주세요.");
  return Boolean(response?.ok);
}

const EVIDENCE_HINT = `세금계산서·사업용카드·현금영수증은 부가세를 돌려받아요. 해외 결제·면세 계산서·간이영수증은 돌려받지 못해요. 원천징수는 ${WITHHOLDING_RATE.label}를 떼고 보낸 돈이고, 플랫폼 정산은 수수료를 떼고 들어온 돈이에요. 「장부에서 빼기」의 분류는 합계에 들어가지 않아요.`;
const SUGGESTED_HINT = { history: "이 거래처에 지난번 고른 분류예요", name: "거래처 이름으로 짐작했어요" } as const;

/** 비용 장부 — 통장 거래를 거래처별로 묶어 분류하고, 확인한 것만 장부로 내려받는다. 규칙은 `ledger-book.ts`. */
export function LedgerClient({ year, thisYear, rows }: { year: number; thisYear: number; rows: LedgerRow[] }) {
  const [view, setView] = useState<"todo" | "done">("todo");
  const groups = useMemo(() => groupUnconfirmed(rows), [rows]);
  const lines = useMemo(() => toBookLines(rows), [rows]);
  const totals = summarizeBook(lines);
  const waiting = rows.length - lines.length;
  const years = Array.from({ length: thisYear - FIRST_LEDGER_YEAR + 1 }, (_, index) => FIRST_LEDGER_YEAR + index);

  return (
    <CrmShell>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-4 md:p-6 md:px-8">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-ambient">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-border px-4 py-3 md:px-5">
            <nav aria-label="연도" className="flex gap-1">
              {years.map((item) => (
                <Link
                  key={item}
                  href={`/ledger?year=${item}`}
                  aria-current={item === year ? "page" : undefined}
                  className={cn(TOGGLE_CLASS, item === year ? SELECTED_TOGGLE : UNSELECTED_TOGGLE)}
                >
                  {item}년
                </Link>
              ))}
            </nav>
            <dl className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
              <Total
                label="수입"
                value={totals.income}
                hint="확인한 거래만 더한 금액이고 부가세는 뺐어요. 스마트스토어와 카카오는 수수료를 떼고 들어온 돈이라, 신고 전에 판매 총액으로 바꿔야 해요."
              />
              <Total label="비용" value={totals.expense} hint="확인한 거래만 더한 금액이에요. 공제받는 부가세는 뺐어요." />
            </dl>
            <div className="ml-auto flex gap-2">
              <Tooltip>
                <TooltipTrigger asChild>
                  {lines.length === 0 ? (
                    <span tabIndex={0} className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                      <Button type="button" variant="outline" disabled>
                        <DownloadIcon data-icon="inline-start" />
                        장부 내려받기
                      </Button>
                    </span>
                  ) : (
                    <Button asChild variant="outline">
                      <a href={`/api/ledger/export?year=${year}`} download>
                        <DownloadIcon data-icon="inline-start" />
                        장부 내려받기
                      </a>
                    </Button>
                  )}
                </TooltipTrigger>
                <TooltipContent>
                  {lines.length === 0
                    ? "확인한 거래가 없어요"
                    : waiting > 0 ? `확인하지 않은 ${waiting}건은 빠진 채로 내려받아요` : "확인한 거래를 엑셀로 내려받아요"}
                </TooltipContent>
              </Tooltip>
              <ImportDialog year={year} />
            </div>
          </div>

          <div className="flex gap-1 px-4 pt-3 md:px-5" role="group" aria-label="보기">
            {(
              [
                ["todo", "확인할 거래", waiting],
                ["done", "확인한 거래", lines.length],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                aria-pressed={view === key}
                onClick={() => setView(key)}
                className={cn(TOGGLE_CLASS, view === key ? SELECTED_TOGGLE : UNSELECTED_TOGGLE)}
              >
                {label}
                <span className="ml-1 tabular-nums">{count}</span>
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 [scrollbar-gutter:stable] md:px-5">
            {rows.length === 0 ? (
              <DataEmpty title={`${year}년 통장 내역이 없습니다`} />
            ) : view === "todo" ? (
              groups.length === 0 ? <DataEmpty title="확인할 거래가 없습니다" /> : <TodoTable groups={groups} />
            ) : lines.length === 0 ? (
              <DataEmpty title="확인한 거래가 없습니다" />
            ) : (
              <DoneTable rows={lines.map((line) => line.row).reverse()} />
            )}
          </div>
        </div>
      </div>
    </CrmShell>
  );
}

function Total({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex items-center gap-1 font-semibold tabular-nums text-foreground">
        {formatCurrency(value)}원
        <Hint label={label}>{hint}</Hint>
      </dd>
    </div>
  );
}

function Hint({ label, children }: { label: string; children: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`${label} 설명`}
          className="rounded-full p-1 text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <InfoIcon className="size-3.5" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent>{children}</TooltipContent>
    </Tooltip>
  );
}

function Amount({ value }: { value: number }) {
  const direction = value >= 0 ? "in" : "out";
  const Icon = MONEY_DIRECTION_ICON[direction];
  return (
    <span className="flex items-center justify-end gap-1.5 tabular-nums">
      <Icon className={cn("size-4 shrink-0", MONEY_DIRECTION_TEXT[direction])} aria-label={value >= 0 ? "입금" : "출금"} />
      {formatCurrency(Math.abs(value))}
    </span>
  );
}

function TodoTable({ groups }: { groups: LedgerGroup[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>거래처</TableHead>
          <TableHead className="w-28">날짜</TableHead>
          <TableHead className="w-36 text-right">금액</TableHead>
          <TableHead className="w-[26rem]">
            <span className="inline-flex items-center gap-1">
              분류 · 증빙
              <Hint label="분류와 증빙">{EVIDENCE_HINT}</Hint>
            </span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {groups.map((group) => {
          const { key, rows, counterparty } = group;
          const expanded = open === key && rows.length > 1;
          return (
            <Fragment key={key}>
              <TableRow>
                <TableCell className="max-w-0 truncate" title={counterparty}>
                  {rows.length > 1 ? (
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => setOpen(expanded ? null : key)}
                      className="-ml-1 inline-flex max-w-full items-center gap-1 rounded-sm px-1 font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <ChevronRightIcon className={cn("size-4 shrink-0 text-muted-foreground", expanded && "rotate-90")} aria-hidden />
                      <span className="truncate">{counterparty}</span>
                      <span className="shrink-0 font-normal tabular-nums text-muted-foreground">{rows.length}건</span>
                    </button>
                  ) : (
                    <span className="pl-5 font-medium text-foreground">{counterparty}</span>
                  )}
                </TableCell>
                <TableCell className="tabular-nums text-muted-foreground">{dateRange(rows)}</TableCell>
                <TableCell>
                  <Amount value={group.total} />
                </TableCell>
                <TableCell>
                  <Classifier
                    // 묶음의 거래가 바뀌면 추천값부터 다시 고른다.
                    key={`${group.category}:${group.evidence}:${rows.length}`}
                    name={counterparty}
                    ids={rows.map((row) => row.id)}
                    category={group.category}
                    evidence={group.evidence}
                    deposit={group.deposit}
                    suggestedBy={group.suggestedBy}
                  />
                </TableCell>
              </TableRow>
              {expanded &&
                rows.map((row) => (
                  <TableRow key={row.id} className="bg-muted/30">
                    <TableCell className="pl-8 text-muted-foreground">{row.method}</TableCell>
                    <TableCell className="tabular-nums text-muted-foreground">{shortDate(row.date)}</TableCell>
                    <TableCell>
                      <Amount value={row.amount} />
                    </TableCell>
                    <TableCell>
                      <Classifier
                        key={`${group.category}:${group.evidence}`}
                        deposit={group.deposit}
                        name={`${counterparty} ${shortDate(row.date)}`}
                        ids={[row.id]}
                        category={group.category}
                        evidence={group.evidence}
                      />
                    </TableCell>
                  </TableRow>
                ))}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
}

const shortDate = (ymd: string) => ymd.slice(5).replace("-", ".");
function dateRange(rows: LedgerRow[]) {
  const first = shortDate(rows[0].date);
  const last = shortDate(rows[rows.length - 1].date);
  return first === last ? first : `${first}~${last}`;
}

function Classifier({
  name,
  ids,
  category: initialCategory,
  evidence: initialEvidence,
  deposit,
  suggestedBy = null,
}: {
  name: string;
  ids: string[];
  category: LedgerCategory | null;
  evidence: LedgerEvidence | null;
  deposit: boolean;
  suggestedBy?: LedgerGroup["suggestedBy"];
}) {
  const router = useRouter();
  const [category, setCategory] = useState(initialCategory);
  const [evidence, setEvidence] = useState(initialEvidence);
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = saving || refreshing;
  const evidenceNeeded = category == null || needsEvidence(category);
  const ready = category != null && (!evidenceNeeded || evidence != null);

  async function save() {
    setSaving(true);
    const ok = await classify(ids, category, evidenceNeeded ? evidence : null);
    setSaving(false);
    if (!ok) return;
    startRefresh(() => router.refresh());
    toast.success(`${name} ${ids.length}건을 확인했습니다.`, {
      action: {
        label: "되돌리기",
        onClick: async () => {
          if (await classify(ids, null, null)) router.refresh();
        },
      },
    });
  }
  const sections = deposit ? [...CATEGORY_GROUPS].sort((a, b) => Number(b.kind === "income") - Number(a.kind === "income")) : CATEGORY_GROUPS;

  return (
    <div className="flex items-center gap-2">
      <Select value={category ?? ""} onValueChange={(value) => setCategory(value as LedgerCategory)} disabled={busy}>
        <SelectTrigger className="w-40" aria-label={`${name} 분류`}>
          <SelectValue placeholder="분류 고르기" />
        </SelectTrigger>
        <SelectContent>
          {sections.map((section) => (
            <SelectGroup key={section.kind}>
              <SelectLabel>{section.label}</SelectLabel>
              {LEDGER_CATEGORY_KEYS.filter((key) => LEDGER_CATEGORIES[key].kind === section.kind).map((key) => (
                <SelectItem key={key} value={key}>
                  {LEDGER_CATEGORIES[key].label}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={evidenceNeeded ? (evidence ?? "") : ""}
        onValueChange={(value) => setEvidence(value as LedgerEvidence)}
        disabled={busy || !evidenceNeeded}
      >
        <SelectTrigger className="w-32" aria-label={`${name} 증빙`}>
          <SelectValue placeholder={evidenceNeeded ? "증빙 고르기" : "—"} />
        </SelectTrigger>
        <SelectContent>
          {LEDGER_EVIDENCE_KEYS.map((key) => (
            <SelectItem key={key} value={key}>
              {LEDGER_EVIDENCES[key].label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button type="button" variant="outline" disabled={busy || !ready} onClick={save} aria-label={`${name} 확인`}>
        확인
      </Button>
      {suggestedBy && category === initialCategory && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge variant="outline" tabIndex={0}>
              추천
            </Badge>
          </TooltipTrigger>
          <TooltipContent>{SUGGESTED_HINT[suggestedBy]}</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}

function DoneTable({ rows }: { rows: LedgerRow[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-28">날짜</TableHead>
          <TableHead>거래처</TableHead>
          <TableHead className="w-44">분류</TableHead>
          <TableHead className="w-32">증빙</TableHead>
          <TableHead className="w-36 text-right">금액</TableHead>
          <TableHead className="w-24" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.id}>
            <TableCell className="tabular-nums text-muted-foreground">{shortDate(row.date)}</TableCell>
            <TableCell className="max-w-0 truncate font-medium text-foreground" title={row.counterparty}>
              {row.counterparty}
            </TableCell>
            <TableCell>{row.category && LEDGER_CATEGORIES[row.category].label}</TableCell>
            <TableCell className="text-muted-foreground">{row.evidence ? LEDGER_EVIDENCES[row.evidence].label : "—"}</TableCell>
            <TableCell>
              <Amount value={row.amount} />
            </TableCell>
            <TableCell className="text-right">
              <UndoButton row={row} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function UndoButton({ row }: { row: LedgerRow }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={saving || refreshing}
      aria-label={`${row.counterparty} ${shortDate(row.date)} 다시 고르기`}
      onClick={async () => {
        setSaving(true);
        const ok = await classify([row.id], null, null);
        setSaving(false);
        if (ok) startRefresh(() => router.refresh());
      }}
    >
      다시 고르기
    </Button>
  );
}

function ImportDialog({ year }: { year: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    const response = await fetch("/api/ledger/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }).catch(() => null);
    const result = await response?.json().catch(() => null);
    setSaving(false);
    if (!response?.ok || !result) {
      toast.error(result?.error ?? "넣지 못했습니다. 다시 시도해주세요.");
      return;
    }
    const otherYears = result.years.filter((item: number) => item !== year);
    const summary = [
      `새 거래 ${result.added}건을 넣었습니다. 이미 있는 ${result.skipped}건은 건너뛰었습니다.`,
      result.tooOld > 0 && `${FIRST_LEDGER_YEAR}년 전 거래 ${result.tooOld}건은 넣지 않았습니다.`,
      otherYears.length > 0 && `${otherYears.join("·")}년 거래는 그 연도에서 볼 수 있습니다.`,
    ]
      .filter(Boolean)
      .join(" ");
    router.refresh();
    if (result.unreadable.length > 0) {
      // 읽지 못한 줄은 남겨 둔다 — 개수만 알리고 닫으면 어느 거래가 빠졌는지 알 수 없다.
      toast.error(`${summary} 읽지 못한 ${result.unreadable.length}줄은 창에 남겼습니다.`);
      setText(result.unreadable.join("\n"));
      return;
    }
    toast.success(summary);
    setText("");
    setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <PlusIcon data-icon="inline-start" />
          통장 내역 넣기
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>통장 내역 넣기</DialogTitle>
          <DialogDescription>은행DB 탭의 내용을 복사해 붙여 넣으세요. 이미 넣은 거래는 건너뜁니다.</DialogDescription>
        </DialogHeader>
        <Textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-label="은행DB 내용"
          className="h-56 resize-none overflow-auto font-mono text-xs whitespace-pre [field-sizing:fixed]"
        />
        <DialogFooter>
          <Button type="button" disabled={saving || text.trim() === ""} onClick={save}>
            넣기
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
