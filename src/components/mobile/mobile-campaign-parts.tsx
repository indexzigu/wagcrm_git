"use client";

import { useState, type ReactNode } from "react";
import { SearchIcon, XIcon } from "lucide-react";

import { PHONE_FOCUS, PRESS } from "./mobile-cash-flow-parts";
import { HEADER_BUTTON, HEADER_INPUT, MobileTopBar } from "./mobile-top-bar";
import { Badge } from "@/components/ui/badge";
import { formatCampaignActionDate, getCampaignAction } from "@/lib/campaign-actions";
import { GAPS_OWNED_BY_LAUNCH_READINESS, getCampaignGaps } from "@/lib/campaign-gaps";
import type { CampaignRow } from "@/lib/crm-types";
import { cn } from "@/lib/utils";

/** 캠페인 현황·정산이 함께 쓰는 휴대폰 부품. 숫자는 크게, 단위는 작게 적는다. */

/** 금액을 숫자와 단위로 나눈다. 1만원 미만은 원 단위 그대로, 그 위는 만원까지 반올림한다. */
export function splitManwon(amount: number): [digits: string, unit: string][] {
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  if (abs < 10_000) return [[`${sign}${Math.round(abs).toLocaleString("ko-KR")}`, "원"]];
  const man = Math.round(abs / 10_000);
  const eok = Math.floor(man / 10_000);
  const rest = man % 10_000;
  if (eok === 0) return [[`${sign}${man.toLocaleString("ko-KR")}`, "만원"]];
  if (rest === 0) return [[`${sign}${eok.toLocaleString("ko-KR")}`, "억원"]];
  return [
    [`${sign}${eok.toLocaleString("ko-KR")}`, "억"],
    [rest.toLocaleString("ko-KR"), "만원"],
  ];
}

export const manwonText = (amount: number) => splitManwon(amount).map((part) => part.join("")).join(" ");

export function Manwon({ amount, className }: { amount: number; className?: string }) {
  return (
    <span className={cn("whitespace-nowrap font-bold tabular-nums tracking-tight", className)}>
      {splitManwon(amount).map(([digits, unit], index) => (
        <span key={unit}>
          {index > 0 && " "}
          {digits}
          <span className="text-[0.56em] font-semibold">{unit}</span>
        </span>
      ))}
    </span>
  );
}

/** 검색이 달린 머리. 돋보기를 누르면 검색칸이 열리고, 닫으면 검색이 풀린다. */
export function SearchHeader({
  title,
  left,
  action,
  query,
  onQueryChange,
  searchLabel,
  placeholder = "캠페인, 셀러",
  children,
}: {
  title: string;
  left?: ReactNode;
  action?: ReactNode;
  query: string;
  onQueryChange: (value: string) => void;
  searchLabel: string;
  placeholder?: string;
  children?: ReactNode;
}) {
  const [searching, setSearching] = useState(query !== "");
  const toggle = () => {
    if (searching) onQueryChange("");
    setSearching(!searching);
  };
  return (
    <MobileTopBar
      title={title}
      left={left}
      right={
        <>
          {action}
          <button type="button" onClick={toggle} aria-label={searching ? "검색 닫기" : searchLabel} aria-expanded={searching} className={HEADER_BUTTON}>
            {searching ? <XIcon aria-hidden className="size-5" /> : <SearchIcon aria-hidden className="size-5" />}
          </button>
        </>
      }
    >
      {searching && (
        <div className="px-6 pb-2">
          <input
            autoFocus
            type="search"
            enterKeyHint="search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            aria-label={searchLabel}
            placeholder={placeholder}
            className={HEADER_INPUT}
          />
        </div>
      )}
      {children}
    </MobileTopBar>
  );
}

/** 셀러 이름과 회차. 같은 셀러가 여러 번 나와도 어느 회차인지 갈린다. */
export const sellerWithRound = (row: Pick<CampaignRow, "sellerName" | "roundNumber">) =>
  row.roundNumber ? `${row.sellerName} ${row.roundNumber}차` : row.sellerName;

/** 캠페인·셀러·거래처 이름으로 찾는다. */
export function matchesQuery(row: Pick<CampaignRow, "dealName" | "sellerName" | "partnerName">, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return needle === "" || [row.dealName, row.sellerName, row.partnerName].some((text) => text?.toLowerCase().includes(needle));
}

/**
 * 걸러진 캠페인에 같은 조합의 나머지 멤버를 되돌린다. 멤버 하나의 이름으로 찾았을 때 그 멤버 몫만
 * 더하면 일부 금액이 조합 전체 금액처럼 보인다.
 */
export function withGroupMates<T extends Pick<CampaignRow, "id" | "groupId">>(all: T[], matched: T[]): T[] {
  const ids = new Set(matched.map((row) => row.id));
  const groups = new Set(matched.map((row) => row.groupId).filter((id) => id != null));
  return all.filter((row) => ids.has(row.id) || (row.groupId != null && groups.has(row.groupId)));
}

/** 손볼 것이 있을 때만 나오는 꼬리표. 정상인 캠페인에는 아무것도 없다. 판정은 PC 카드와 같은 함수를 쓴다. */
export function CampaignTags({ campaign, isGroup = false }: { campaign: CampaignRow; isGroup?: boolean }) {
  const action = getCampaignAction(campaign);
  const gaps = getCampaignGaps(campaign);
  const setupGap = gaps.find((gap) => GAPS_OWNED_BY_LAUNCH_READINESS.has(gap.key));
  const tags: { text: string; variant: "status-urgent" | "status-caution" }[] = [];
  if (action.tone === "overdue" && action.dueDate) {
    tags.push({ text: `${action.label} ${formatCampaignActionDate(action.dueDate)} 지남`, variant: "status-urgent" });
  }
  if (setupGap) tags.push({ text: setupGap.label, variant: "status-caution" });
  else if (action.isStagnant) tags.push({ text: `정체 ${action.stagnantDays}일`, variant: "status-caution" });
  if (campaign.hasPriceViolation) tags.push({ text: "최저가위반", variant: "status-urgent" });
  // 묶음의 마진은 첫 멤버 값이라 적자를 말할 수 없다.
  if (!isGroup && campaign.netMarginRate < 0) tags.push({ text: "적자", variant: "status-urgent" });
  if (tags.length === 0) return null;
  return (
    <span className="mt-1.5 flex flex-wrap gap-1">
      {tags.map((tag) => (
        <Badge key={tag.text} variant={tag.variant} className="h-5 rounded-md px-1.5 text-[11px]">
          {tag.text}
        </Badge>
      ))}
    </span>
  );
}

/** 이름과 셀러가 왼쪽, 숫자가 오른쪽인 목록 줄. 누르면 상세가 열린다. */
export function CampaignLine({
  name,
  seller,
  lead,
  right,
  tags,
  below,
  onOpen,
}: {
  name: string;
  seller: string;
  lead?: ReactNode;
  right: ReactNode;
  tags?: ReactNode;
  below?: ReactNode;
  onOpen: () => void;
}) {
  return (
    <li className="border-b border-slate-100">
      <button type="button" onClick={onOpen} className={cn("block w-full px-6 py-3 text-left", PRESS, PHONE_FOCUS)}>
        <span className="flex items-start gap-3">
          {lead}
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 break-keep [overflow-wrap:anywhere] text-[15px] font-semibold text-foreground">{name}</span>
            <span className="block truncate text-[13px] text-slate-600">{seller}</span>
            {tags}
          </span>
          <span className="shrink-0 text-right">{right}</span>
        </span>
        {below}
      </button>
    </li>
  );
}
