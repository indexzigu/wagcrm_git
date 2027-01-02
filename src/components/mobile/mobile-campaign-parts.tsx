"use client";

import { useState, type ReactNode } from "react";
import { SearchIcon, XIcon } from "lucide-react";

import { PHONE_FOCUS, PRESS } from "./mobile-cash-flow-parts";
import { HEADER_BUTTON, MobileTopBar, SEARCH_INPUT } from "./mobile-top-bar";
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
          <span className="text-[0.72em] font-semibold">{unit}</span>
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
}: {
  title: string;
  left?: ReactNode;
  action?: ReactNode;
  query: string;
  onQueryChange: (value: string) => void;
  searchLabel: string;
  placeholder?: string;
}) {
  const [searching, setSearching] = useState(query !== "");
  const toggle = () => {
    if (searching) onQueryChange("");
    setSearching(!searching);
  };
  return (
    <>
      <MobileTopBar
        title={title}
        left={left}
        right={
          <>
            {action}
            <button type="button" onClick={toggle} aria-label={searching ? "검색 닫기" : searchLabel} aria-expanded={searching} className={HEADER_BUTTON}>
              {searching ? <XIcon aria-hidden className="size-[22px]" /> : <SearchIcon aria-hidden className="size-[22px]" />}
            </button>
          </>
        }
      />
      {searching && (
        <div className="px-5 pb-3 pt-1">
          <input
            autoFocus
            type="search"
            enterKeyHint="search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            aria-label={searchLabel}
            placeholder={placeholder}
            className={SEARCH_INPUT}
          />
        </div>
      )}
    </>
  );
}

/** 셀러 이름과 그 오른쪽의 회차 배지. 같은 셀러가 여러 번 나와도 어느 회차인지 갈린다. */
export const sellerWithRound = (row: Pick<CampaignRow, "sellerName" | "roundNumber">) => (
  <>
    {row.sellerName}
    {row.roundNumber ? (
      <>
        {" "}
        <span className="rounded-md bg-slate-100 px-1 py-px text-[11px] font-medium text-slate-700">{row.roundNumber}차</span>
      </>
    ) : null}
  </>
);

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
  if (action.tone === "today") tags.push({ text: `${action.label} 오늘`, variant: "status-caution" });
  if (setupGap) tags.push({ text: setupGap.label, variant: "status-caution" });
  else if (action.isStagnant) tags.push({ text: `정체 ${action.stagnantDays}일`, variant: "status-caution" });
  if (campaign.hasPriceViolation) tags.push({ text: "최저가위반", variant: "status-urgent" });
  // 묶음의 마진은 첫 멤버 값이라 적자를 말할 수 없다.
  if (!isGroup && campaign.netMarginRate < 0) tags.push({ text: "적자", variant: "status-urgent" });
  if (tags.length === 0) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-1">
      {tags.map((tag) => (
        <Badge key={tag.text} variant={tag.variant} className="h-[18px] rounded-md px-1.5 text-[11px]">
          {tag.text}
        </Badge>
      ))}
    </span>
  );
}

/** 이름의 첫 글자. 「[1+1] 앰플」처럼 기호나 숫자로 시작하면 그 뒤의 첫 낱말에서 가져온다. */
const initialOf = (name: string) => name.match(/\p{L}/u)?.[0] ?? name.trim()[0] ?? "?";

/** 사진 한 장. 주소가 없거나 그림을 못 읽으면 첫 글자를 보인다. 이름은 바로 옆에 글자로 있어 읽어 주지 않는다. */
export function Photo({ src, name, className }: { src?: string | null; name: string; className?: string }) {
  // 실패한 주소를 기억한다. 다른 사진으로 바뀌면 다시 시도한다.
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span aria-hidden className={cn("grid shrink-0 place-items-center overflow-hidden bg-slate-100 font-bold text-slate-500", className)}>
      {src && failed !== src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" className="size-full object-cover" onError={() => setFailed(src)} />
      ) : (
        initialOf(name)
      )}
    </span>
  );
}

type Pictured = { dealName: string; sellerName: string; sellerImageUrl?: string | null; productImageUrl?: string | null };

/** 일정 항목의 사진. 묶음은 먼저 시작한 멤버의 것을 쓴다. */
export const itemPhoto = (item: { dealName: string; sellerName: string; members: Pictured[] }): Pictured => ({
  ...item.members[0],
  dealName: item.dealName,
  sellerName: item.sellerName,
});

/** 상품 사진 모서리에 셀러 얼굴을 얹는다. 등록된 얼굴이 없으면 상품만 보인다. */
export function CampaignPhoto({ row }: { row: Pictured }) {
  return (
    <span className="relative block size-14 shrink-0">
      <Photo src={row.productImageUrl} name={row.dealName} className="size-14 rounded-xl text-lg" />
      {row.sellerImageUrl && (
        <Photo src={row.sellerImageUrl} name={row.sellerName} className="absolute -bottom-1 -right-1 size-6 rounded-full text-[11px] ring-2 ring-white" />
      )}
    </span>
  );
}

/**
 * 공구 카드. 사진, 금액(없으면 이름), 이름, 셀러가 왼쪽에서 오른쪽으로 읽힌다. 누르면 상세가 열린다.
 * 카드마다 여백이 붙는 만큼 글자를 한 단계씩 줄여 한 화면에 보이는 수를 지킨다(오너 2027-01-02).
 */
export function CampaignCard({
  photo,
  value,
  name,
  extra = 0,
  seller,
  right,
  tags,
  below,
  onOpen,
}: {
  photo: ReactNode;
  /** 이 줄에서 가장 중요한 숫자. 없으면 이름이 그 자리에 온다. */
  value?: ReactNode;
  name: string;
  /** 묶음에 함께 든 나머지 캠페인 수 */
  extra?: number;
  seller: ReactNode;
  right?: ReactNode;
  tags?: ReactNode;
  below?: ReactNode;
  onOpen: () => void;
}) {
  return (
    <li>
      <button type="button" onClick={onOpen} className={cn("phone-card block w-full py-2.5 pl-2.5 pr-4 text-left", PRESS, PHONE_FOCUS)}>
        <span className="flex items-center gap-3.5">
          {photo}
          <span className="min-w-0 flex-1">
            {value ? (
              <>
                <span className="block text-base leading-5 text-foreground">{value}</span>
                <CardName name={name} extra={extra} className="mt-0.5 text-[13px] leading-[18px] text-slate-700" />
              </>
            ) : (
              <CardName name={name} extra={extra} className="text-[15px] font-semibold leading-5 text-foreground" />
            )}
            <span className="block truncate text-xs leading-[18px] text-slate-600">{seller}</span>
            {tags}
          </span>
          {right && <span className="shrink-0 text-right">{right}</span>}
        </span>
        {below}
      </button>
    </li>
  );
}

/** 두 줄까지의 이름. 「외 N」은 잘리지 않게 따로 둔다 — 잘리면 묶음의 합계가 한 캠페인의 금액으로 읽힌다. */
export function CardName({ name, extra, className }: { name: string; extra: number; className: string }) {
  return (
    <span className={cn("flex items-end gap-1", className)}>
      <span className="line-clamp-2 min-w-0 break-keep [overflow-wrap:anywhere]">{name}</span>
      {extra > 0 && (
        <>
          {" "}
          <span className="shrink-0">외 {extra}</span>
        </>
      )}
    </span>
  );
}

/** 카드가 세로로 놓이는 목록 */
export const CARD_LIST = "grid grid-cols-1 gap-2.5";
