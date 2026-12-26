"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { CrmShell } from "./crm-shell";
import { InlineDateField } from "./inline-date-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataEmpty } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { CashBalance, CashFlowPageData } from "@/lib/cash-flow-data";
import { HORIZON_DAYS, buildAmountPatch, parseWon, type CashFlowRow } from "@/lib/cash-flow-plan";
import { buildFinancialExpectation } from "@/lib/campaign-financial-guard";
import { patchCampaign } from "@/lib/campaign-patch";
import { formatCurrency, formatDateWithWeekday, formatNumber } from "@/lib/format";
import { MONEY_DIRECTION_ICON, MONEY_DIRECTION_TEXT } from "@/lib/money-direction";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

const FIELD_CLASS =
  "h-8 rounded-lg border border-border bg-background px-2 text-sm tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50";

function formatAsOf(iso: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Seoul",
  }).format(new Date(iso));
}

/**
 * 자금 일정 — 「언제까지 얼마가 필요하고, 지금 얼마가 있는가」. 판정은 전부 `cash-flow-plan.ts` 가 한다.
 * 모르는 금액은 계산에서 빼고, 빠졌다는 사실을 잔액 옆에 늘 함께 적는다.
 */
export function CashFlowClient({ data }: { data: CashFlowPageData }) {
  const { plan, balance, today } = data;
  const isEmpty = plan.days.length === 0 && plan.toFill.length === 0 && plan.lateDeposits.length === 0;

  return (
    <CrmShell>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-4 md:p-6 md:px-8">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-ambient">
          <div className="flex flex-1 flex-col gap-6 overflow-y-auto p-4 md:p-5">
            <div className="grid gap-3 md:grid-cols-3">
              <BalanceTile balance={balance} />
              <Tile
                label={`${HORIZON_DAYS}일 안에 나갈 돈`}
                value={formatCurrency(plan.outgoing)}
                note={
                  plan.unknownPayouts > 0
                    ? `날짜나 금액을 모르는 지급 ${plan.unknownPayouts}건은 빠져 있어요`
                    : plan.noChannel > 0
                      ? `판매 채널이 없는 캠페인 ${plan.noChannel}건은 빠져 있어요`
                      : "판매가 끝난 캠페인의 지급은 모두 들어 있어요"
                }
              />
              <Tile
                label="잔액이 가장 적은 날"
                value={plan.lowest ? formatCurrency(plan.lowest.balance) : "—"}
                urgent={plan.lowest != null && plan.lowest.balance < 0}
                note={
                  plan.lowest
                    ? `${plan.lowest.date === today ? "오늘" : formatDateWithWeekday(plan.lowest.date)}${plan.unknownPayouts > 0 ? " · 모르는 지급은 빼고 계산" : ""}`
                    : "통장 잔액을 적으면 계산돼요"
                }
              />
            </div>

            {isEmpty && <DataEmpty title="앞으로 오갈 돈이 없습니다" />}

            {plan.toFill.length > 0 && (
              <Section title="날짜나 금액을 채워 주세요" count={plan.toFill.length}>
                <RowTable rows={plan.toFill} />
              </Section>
            )}

            {plan.days.length > 0 && (
              <Section
                title="날짜별 일정"
                note={
                  plan.days.some((day) => day.rows.some((row) => row.overdue))
                    ? "날짜가 지난 지급은 오늘 나가는 것으로 계산했어요"
                    : undefined
                }
              >
                <Table>
                  <RowHead balance />
                  <TableBody>
                    {plan.days.map((day) =>
                      day.rows.map((row, index) => (
                        <MoneyRow
                          key={row.key}
                          row={row}
                          balance={index === day.rows.length - 1 ? day.balance : undefined}
                        />
                      )),
                    )}
                  </TableBody>
                </Table>
              </Section>
            )}

            {plan.lateDeposits.length > 0 && (
              <Section
                title="받을 날이 지난 입금"
                count={plan.lateDeposits.length}
                note="언제 들어올지 몰라 잔액 계산에는 넣지 않았어요"
              >
                <RowTable rows={plan.lateDeposits} />
              </Section>
            )}

            {(plan.stillSelling > 0 || plan.noChannel > 0) && (
              <p className="text-xs text-muted-foreground">
                {[
                  plan.stillSelling > 0 && `아직 판매 기간이라 날짜나 금액이 없는 ${plan.stillSelling}건`,
                  plan.noChannel > 0 && `판매 채널이 비어 있는 캠페인 ${plan.noChannel}건`,
                ]
                  .filter(Boolean)
                  .join(", ")}
                은 여기에 넣지 않았어요.
              </p>
            )}
          </div>
        </div>
      </div>
    </CrmShell>
  );
}

function BalanceTile({ balance }: { balance: CashBalance | null }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const amount = parseWon(value);
    if (amount == null) {
      toast.error("잔액을 숫자로 적어 주세요.");
      return;
    }
    setSaving(true);
    const response = await fetch("/api/cash-balance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount }),
    }).catch(() => null);
    setSaving(false);
    if (!response?.ok) {
      toast.error("잔액을 저장하지 못했습니다. 다시 시도해주세요.");
      return;
    }
    setValue("");
    router.refresh();
  }

  return (
    <Tile
      label="통장 잔액"
      value={balance ? formatCurrency(balance.amount) : "—"}
      note={
        balance
          ? `${formatAsOf(balance.asOf)}에 적은 금액이에요. 그 뒤에 오간 돈은 반영되지 않아요`
          : "은행 앱에서 본 잔액을 적어 주세요"
      }
    >
      <form onSubmit={save} className="mt-3 flex gap-2">
        <input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          inputMode="numeric"
          placeholder="지금 잔액"
          aria-label="지금 통장 잔액"
          className={cn(FIELD_CLASS, "min-w-0 flex-1 text-right")}
        />
        <Button type="submit" disabled={saving || value.trim() === ""}>
          잔액 저장
        </Button>
      </form>
    </Tile>
  );
}

function Tile({
  label,
  value,
  note,
  urgent = false,
  children,
}: {
  label: string;
  value: string;
  note: string;
  urgent?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-soft-sm">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-2xl font-semibold tabular-nums", urgent ? "text-status-urgent-text" : "text-foreground")}>
        {value}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">{note}</p>
      {children}
    </div>
  );
}

function Section({
  title,
  count,
  note,
  children,
}: {
  title: string;
  count?: number;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h2 className="text-sm font-semibold text-foreground">
          {title}
          {count != null && <span className="ml-1 tabular-nums text-muted-foreground">{count}</span>}
        </h2>
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
      </div>
      <div className="overflow-hidden rounded-xl border border-border bg-card">{children}</div>
    </section>
  );
}

function RowHead({ balance = false }: { balance?: boolean }) {
  return (
    <TableHeader>
      <TableRow>
        <TableHead className="w-44">날짜</TableHead>
        <TableHead className="w-32">종류</TableHead>
        <TableHead>캠페인</TableHead>
        <TableHead className="w-80 text-right">금액</TableHead>
        {balance && <TableHead className="w-36 text-right">남는 잔액</TableHead>}
      </TableRow>
    </TableHeader>
  );
}

function RowTable({ rows }: { rows: CashFlowRow[] }) {
  return (
    <Table>
      <RowHead />
      <TableBody>
        {rows.map((row) => (
          <MoneyRow key={row.key} row={row} />
        ))}
      </TableBody>
    </Table>
  );
}

/** `balance`: undefined = 잔액 칸 비움(같은 날 앞줄), null = 잔액을 안 적어 모름 */
function MoneyRow({ row, balance }: { row: CashFlowRow; balance?: number | null }) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [saving, setSaving] = useState(false);
  // 저장이 거절되면 날짜 칸을 다시 그려 저장된 값으로 되돌린다.
  const [failures, setFailures] = useState(0);
  const busy = saving || refreshing;
  const Icon = MONEY_DIRECTION_ICON[row.direction];

  async function save(patch: Record<string, unknown>) {
    if (!row.campaignId) return;
    setSaving(true);
    const result = await patchCampaign(
      row.campaignId,
      { ...patch, expectedFinancials: buildFinancialExpectation(row.baseline, patch) },
      { fallbackError: "저장하지 못했습니다. 다시 시도해주세요." },
    );
    setSaving(false);
    if (!result.ok) {
      toast.error(result.error);
      setFailures((count) => count + 1);
    }
    startRefresh(() => router.refresh());
  }

  return (
    <TableRow>
      <TableCell>
        {row.dateField ? (
          <InlineDateField
            key={failures}
            value={row.date ?? ""}
            onCommit={(next) => save({ [row.dateField!]: next || null })}
            disabled={busy}
            className={cn(FIELD_CLASS, "w-36")}
            aria-label={`${row.title} ${row.kindLabel} 날짜`}
          />
        ) : (
          <span className="pl-2 tabular-nums">{row.date && formatDateWithWeekday(row.date)}</span>
        )}
      </TableCell>
      <TableCell>
        <span className="flex items-center gap-1.5">
          <Icon className={cn("size-4 shrink-0", MONEY_DIRECTION_TEXT[row.direction])} aria-hidden />
          {row.kindLabel}
        </span>
      </TableCell>
      <TableCell className="whitespace-normal">
        {row.campaignId ? (
          <Link
            href={`/settlement?campaign=${encodeURIComponent(row.campaignId)}`}
            className="rounded-sm font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {row.title}
          </Link>
        ) : (
          <span className="font-medium text-foreground">{row.title}</span>
        )}
      </TableCell>
      <TableCell>
        <AmountCell key={`${row.amount}:${row.confirmed}`} row={row} busy={busy} onSave={save} />
      </TableCell>
      {balance !== undefined && (
        <TableCell
          className={cn("text-right tabular-nums", balance != null && balance < 0 && "font-semibold text-status-urgent-text")}
        >
          {balance == null ? "—" : formatCurrency(balance)}
        </TableCell>
      )}
    </TableRow>
  );
}

function AmountCell({
  row,
  busy,
  onSave,
}: {
  row: CashFlowRow;
  busy: boolean;
  onSave: (patch: Record<string, unknown>) => void;
}) {
  const initial = row.amount == null ? "" : formatNumber(row.amount);
  const [value, setValue] = useState(initial);
  const badge = row.amount != null && (
    <Badge variant={row.confirmed ? "secondary" : "outline"}>{row.confirmed ? "확정" : "예상"}</Badge>
  );

  if (!row.amountField) {
    return (
      <span className="flex items-center justify-end gap-2 tabular-nums">
        {badge}
        {row.amount != null ? (
          formatCurrency(row.amount)
        ) : (
          <Link
            href={`/settlement?campaign=${encodeURIComponent(row.campaignId ?? "")}`}
            className="text-primary underline-offset-4 hover:underline"
          >
            {row.needsSales ? "정산 관리에서 매출부터 적기" : "정산 관리에서 적기"}
          </Link>
        )}
      </span>
    );
  }

  const field = row.amountField;
  // 예상 금액은 그대로 두고 눌러도 「확정」이 된다. 확정 금액은 바꿨을 때만 저장한다.
  const canSave = value.trim() !== "" && (value !== initial || !row.confirmed);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const amount = parseWon(value);
        if (amount == null || amount < 0) {
          toast.error("금액을 숫자로 적어 주세요.");
          return;
        }
        onSave(buildAmountPatch(field, amount));
      }}
      className="flex items-center justify-end gap-2"
    >
      {badge}
      <input
        value={value}
        onChange={(event) => setValue(event.target.value)}
        inputMode="numeric"
        placeholder="금액"
        disabled={busy}
        aria-label={`${row.title} ${row.kindLabel} 금액`}
        className={cn(FIELD_CLASS, "w-32 text-right")}
      />
      <Button type="submit" variant="outline" disabled={busy || !canSave}>
        확정
      </Button>
    </form>
  );
}
