"use client";

import { useMemo, useState } from "react";
import { RefreshCwIcon } from "lucide-react";

import { CARD_LIST, CampaignCard, CampaignPhoto, CampaignTags, Manwon, SearchHeader, sellerWithRound } from "./mobile-campaign-parts";
import { PhoneEmpty } from "./mobile-cash-flow-parts";
import { DailySalesRanking, DailySalesStrip, DailySalesSummary, useDailySales } from "./mobile-daily-sales";
import { SettlementList, SettlementTotals } from "./mobile-settlement-board";
import { CHIP_ROW, HEADER_BUTTON, SECTION_TITLE, chipClass } from "./mobile-top-bar";
import { Button } from "@/components/ui/button";
import { DataLoadError } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useMobilePulse } from "@/hooks/useMobilePulse";
import { representativeStatus } from "@/lib/calendar-entities";
import type { CampaignRow, CampaignStatus } from "@/lib/crm-types";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

type MobilePipelineViewProps = {
  campaigns: CampaignRow[];
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  onOpenCampaign: (campaign: CampaignRow) => void;
};

/** 조합 캠페인(같은 groupId)은 개별 행이 아니라 한 줄로 묶는다(오너 2026-07-15). 달력·상세 시트와 같은 단위다. */
export type MobilePipelineEntity = {
  kind: "campaign" | "group";
  /** 렌더/선택 키: 캠페인 id 또는 `group:${groupId}` — 일정탭 ID 규약과 동일. */
  key: string;
  /** 섹션 귀속·카운트용 상태 (그룹=가장 덜 진행된 멤버의 대표 상태). */
  status: CampaignStatus;
  /**
   * 카드 렌더용 행. 그룹이면 첫딜(startDate 오름차순) 기반 합성 행 —
   * 라벨 `첫딜명 외 N-1`, 기간 min~max, 대표 상태, 실매출 멤버 합산.
   */
  displayRow: CampaignRow;
  /** 꼬리표를 판정할 행. 판매중과 세팅대기가 섞인 묶음은 이미 팔고 있는 멤버로 본다 — 합성 행은 상태와 시작일의 주인이 달라 「오픈준비 지남」을 지어낸다. */
  tagRow: CampaignRow;
  /** 상세 열기용 실제 멤버 행 (그룹=첫딜 멤버). 합성 행을 밖으로 내보내지 않는다. */
  representative: CampaignRow;
  memberCount: number;
  memberIds: string[];
  /** 멤버 하나라도 판매 중이다. 대표 상태는 가장 덜 진행된 멤버라, 나머지가 준비 중이면 판매중이 아니다. */
  selling: boolean;
};

/**
 * 캠페인 행을 그룹 단위 렌더 엔티티로 변환한다. 같은 groupId 멤버가 2건 이상이면
 * 그룹 엔티티 1개(첫 멤버의 원래 위치), 1건이면 개별 엔티티로 폴백한다(캘린더의
 * 월 윈도우 폴백과 동일 규칙 — 검색으로 멤버가 걸러져도 동작이 자연스럽다).
 *
 * 그룹 라벨은 `첫딜명 외 N-1` 고정이다 — CampaignRow에는 CampaignGroup.name이
 * 실려오지 않으므로(campaign-row.ts 매핑에 없음) 상세 시트
 * (campaignRowsToGroupDetailData)와 동일한 폴백 제목을 사용해 카드↔시트 제목을
 * 일치시킨다. "첫딜" 정의(startDate→dealName ko 정렬)도 시트와 동일.
 */
export function buildMobilePipelineEntities(campaigns: CampaignRow[]): MobilePipelineEntity[] {
  const membersByGroup = new Map<string, CampaignRow[]>();
  for (const campaign of campaigns) {
    if (!campaign.groupId) continue;
    const list = membersByGroup.get(campaign.groupId) ?? [];
    list.push(campaign);
    membersByGroup.set(campaign.groupId, list);
  }

  const entities: MobilePipelineEntity[] = [];
  const emittedGroups = new Set<string>();

  for (const campaign of campaigns) {
    const groupId = campaign.groupId ?? null;
    const members = groupId ? (membersByGroup.get(groupId) ?? []) : [];

    if (!groupId || members.length < 2) {
      entities.push({
        kind: "campaign",
        key: campaign.id,
        status: campaign.status,
        displayRow: campaign,
        tagRow: campaign,
        representative: campaign,
        memberCount: 1,
        memberIds: [campaign.id],
        selling: campaign.status === "ACTIVE",
      });
      continue;
    }

    if (emittedGroups.has(groupId)) continue;
    emittedGroups.add(groupId);

    const sorted = [...members].sort(
      (a, b) => a.startDate.localeCompare(b.startDate) || a.dealName.localeCompare(b.dealName, "ko"),
    );
    const first = sorted[0];
    // 그룹 기간은 기간이 정해진 멤버로만 잡는다 — 기간 미정(T-313) 멤버의 자리표시 날짜가
    // 기간을 늘리지 않게. 전원 미정이면 그룹 카드도 「미정」이다.
    const dated = sorted.filter((member) => !member.periodUnset);
    const periodSource = dated.length > 0 ? dated : sorted;
    const startDate = periodSource.reduce(
      (min, member) => (member.startDate < min ? member.startDate : min),
      periodSource[0].startDate,
    );
    const endDate = periodSource.reduce(
      (max, member) => (member.endDate > max ? member.endDate : max),
      periodSource[0].endDate,
    );
    const salesValues = sorted
      .map((member) => member.actualSales)
      .filter((value): value is number => value != null);
    const status = representativeStatus(sorted.map((member) => member.status));

    const selling = sorted.find((member) => member.status === "ACTIVE");
    const displayRow: CampaignRow = {
      ...first,
      dealName: `${first.dealName} 외 ${sorted.length - 1}`,
      status,
      startDate,
      endDate,
      periodUnset: dated.length === 0,
      actualSales: salesValues.length > 0 ? salesValues.reduce((sum, value) => sum + value, 0) : null,
      hasPriceViolation: sorted.some((member) => member.hasPriceViolation),
      violatedDealCount: sorted.reduce((sum, member) => sum + (member.violatedDealCount ?? 0), 0),
    };

    entities.push({
      kind: "group",
      key: `group:${groupId}`,
      status,
      displayRow,
      tagRow: selling && status !== "ACTIVE" ? { ...selling, hasPriceViolation: displayRow.hasPriceViolation } : displayRow,
      representative: first,
      memberCount: sorted.length,
      memberIds: sorted.map((member) => member.id),
      selling: selling != null,
    });
  }

  return entities;
}

type StageTab = "ACTIVE" | "PREPARATION" | "SETTLEMENT" | "COMPLETED";

/** 탭 이름은 상태 배지와 같은 낱말이다. 「판매마감」은 정산을 앞둔 상태라 정산대기 탭 아래에 둔다. */
const STAGE_TABS: { id: StageTab; label: string; statuses: CampaignStatus[] }[] = [
  { id: "ACTIVE", label: "판매중", statuses: ["ACTIVE"] },
  { id: "PREPARATION", label: "세팅대기", statuses: ["PREPARATION"] },
  { id: "SETTLEMENT", label: "정산대기", statuses: ["CLOSED", "SETTLEMENT_WAIT", "SETTLEMENT_IN_PROGRESS"] },
  { id: "COMPLETED", label: "정산완료", statuses: ["COMPLETED"] },
];

/** 팔리고 있는 묶음은 일부가 준비 중이어도 판매중 탭에 둔다. 빼면 그 매출이 오늘 판매 합계에서 사라진다. */
const inTab = (entity: MobilePipelineEntity, { id, statuses }: (typeof STAGE_TABS)[number]) =>
  entity.selling ? id === "ACTIVE" : statuses.includes(entity.status);

const PAGE_SIZE = 20;
const NOT_FOUND = "찾는 캠페인이 없습니다.";

/**
 * 휴대폰 캠페인 현황(오너가 고른 시안 E, 2027-01-02).
 * 판매중은 「그날 얼마 팔렸고 얼마나 쌓였나」가 먼저이고, 기간은 상세에서 본다.
 */
export function MobilePipelineView({ campaigns, searchQuery, setSearchQuery, onOpenCampaign }: MobilePipelineViewProps) {
  const [tab, setTab] = useState<StageTab>("ACTIVE");
  const pulse = useMobilePulse();
  const entities = useMemo(() => buildMobilePipelineEntities(campaigns), [campaigns]);
  const byTab = useMemo(
    () =>
      Object.fromEntries(
        STAGE_TABS.map((stage) => [stage.id, entities.filter((entity) => inTab(entity, stage))]),
      ) as Record<StageTab, MobilePipelineEntity[]>,
    [entities],
  );
  const sales = useDailySales(byTab.ACTIVE, pulse.data?.daily);
  const refresh = async () => {
    // 이미 보이는 숫자가 있으면 실패해도 화면이 그대로라, 말해 주지 않으면 새 숫자로 읽힌다.
    const result = await pulse.refetch();
    if (result.isError && sales) toast.error("매출을 새로고침하지 못했습니다.");
  };
  const searching = searchQuery.trim() !== "";
  const showStrip = tab === "ACTIVE" && sales !== null && sales.hasSales;

  return (
    <div className={cn("min-h-[calc(100dvh+1px)] w-full bg-white", showStrip ? "pb-[calc(env(safe-area-inset-bottom,0px)+12.5rem)]" : "pb-[calc(env(safe-area-inset-bottom,0px)+6rem)]")}>
      <SearchHeader
        title="캠페인"
        query={searchQuery}
        onQueryChange={setSearchQuery}
        searchLabel="캠페인 검색"
        action={
          tab === "ACTIVE" && (
            <button type="button" onClick={() => void refresh()} disabled={pulse.isFetching} aria-label="매출 새로고침" className={HEADER_BUTTON}>
              <RefreshCwIcon aria-hidden className={cn("size-5", pulse.isFetching && "animate-spin")} />
            </button>
          )
        }
      />
      <div role="group" aria-label="단계" className={CHIP_ROW}>
        {STAGE_TABS.map((item) => {
          const active = item.id === tab;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setTab(item.id);
                window.scrollTo({ top: 0 });
              }}
              className={chipClass(active)}
            >
              {item.label} <span className="font-medium tabular-nums">{byTab[item.id].length}</span>
            </button>
          );
        })}
      </div>

      <div className="space-y-3.5 px-5">
        {tab === "ACTIVE" ? (
          sales ? (
            <>
              {sales.hasSales && <DailySalesSummary sales={sales} searching={searching} />}
              <DailySalesRanking sales={sales} searching={searching} onOpen={onOpenCampaign} />
              {showStrip && <DailySalesStrip sales={sales} />}
            </>
          ) : pulse.isError ? (
            <>
              <DataLoadError title="매출을 불러오지 못했습니다." onRetry={() => void pulse.refetch()} retrying={pulse.isFetching} bordered={false} touch />
              {searching && byTab.ACTIVE.length === 0 && <PhoneEmpty>{NOT_FOUND}</PhoneEmpty>}
              <ul className={CARD_LIST}>
                {byTab.ACTIVE.map((entity) => (
                  <CampaignCard
                    key={entity.key}
                    photo={<CampaignPhoto row={entity.representative} />}
                    name={entity.representative.dealName}
                    extra={entity.memberCount - 1}
                    seller={sellerWithRound(entity.representative)}
                    tags={<CampaignTags campaign={entity.tagRow} isGroup={entity.kind === "group"} />}
                    onOpen={() => onOpenCampaign(entity.representative)}
                  />
                ))}
              </ul>
            </>
          ) : (
            <div role="status" aria-busy="true" className="space-y-2.5">
              <span className="sr-only">불러오는 중</span>
              {Array.from({ length: 5 }, (_, index) => (
                <Skeleton key={index} aria-hidden className="h-[84px] w-full rounded-2xl" />
              ))}
            </div>
          )
        ) : tab === "PREPARATION" ? (
          <PreparationList entities={byTab.PREPARATION} empty={searching ? NOT_FOUND : "세팅대기 캠페인이 없습니다."} onOpen={onOpenCampaign} />
        ) : tab === "SETTLEMENT" ? (
          <>
            <SettlementTotals campaigns={campaigns} searching={searching} />
            <SettlementTab searching={searching} campaigns={campaigns} closed={byTab.SETTLEMENT.filter((entity) => entity.status === "CLOSED")} onOpen={onOpenCampaign} />
          </>
        ) : (
          <SalesList entities={byTab.COMPLETED} empty={searching ? NOT_FOUND : "정산완료된 캠페인이 없습니다."} onOpen={onOpenCampaign} />
        )}
      </div>
    </div>
  );
}

type ListProps = { entities: MobilePipelineEntity[]; empty: string; onOpen: (campaign: CampaignRow) => void };

/** 먼저 여는 순서. 날짜는 달력 낱장처럼 오른쪽에 세운다. */
function PreparationList({ entities, empty, onOpen }: ListProps) {
  if (entities.length === 0) return <PhoneEmpty>{empty}</PhoneEmpty>;
  const order = (entity: MobilePipelineEntity) => (entity.displayRow.periodUnset ? "9999" : entity.displayRow.startDate);
  return (
    <ul className={CARD_LIST}>
      {[...entities]
        .sort((a, b) => order(a).localeCompare(order(b)))
        .map((entity) => (
          <CampaignCard
            key={entity.key}
            photo={<CampaignPhoto row={entity.representative} />}
            name={entity.representative.dealName}
            extra={entity.memberCount - 1}
            seller={sellerWithRound(entity.representative)}
            tags={<CampaignTags campaign={entity.tagRow} isGroup={entity.kind === "group"} />}
            right={<OpenDate row={entity.displayRow} />}
            onOpen={() => onOpen(entity.representative)}
          />
        ))}
    </ul>
  );
}

function OpenDate({ row }: { row: CampaignRow }) {
  return (
    <span className="grid size-11 content-center rounded-xl bg-slate-100 text-center text-foreground">
      {row.periodUnset ? (
        <span className="text-[13px] font-semibold">미정</span>
      ) : (
        <>
          <span className="sr-only">오픈 </span>
          <span className="text-[11px] font-medium leading-[14px] text-slate-600">{Number(row.startDate.slice(5, 7))}월</span>
          <span className="text-base font-bold leading-[18px] tabular-nums">{Number(row.startDate.slice(8, 10))}</span>
        </>
      )}
    </span>
  );
}

function SettlementTab({ campaigns, closed, searching, onOpen }: { searching: boolean; campaigns: CampaignRow[]; closed: MobilePipelineEntity[]; onOpen: (campaign: CampaignRow) => void }) {
  return (
    <>
      <SettlementList campaigns={campaigns} searching={searching} onOpen={onOpen} />
      {closed.length > 0 && (
        <section aria-label="판매마감">
          <h2 className={cn(SECTION_TITLE, "px-1 pb-2.5 pt-2")}>판매마감</h2>
          <SalesList entities={closed} empty="" onOpen={onOpen} />
        </section>
      )}
    </>
  );
}

/** 최근에 끝난 순서 */
function SalesList({ entities, empty, onOpen }: ListProps) {
  const [visible, setVisible] = useState(PAGE_SIZE);
  if (entities.length === 0) return <PhoneEmpty>{empty}</PhoneEmpty>;
  const rows = [...entities].sort((a, b) => b.displayRow.endDate.localeCompare(a.displayRow.endDate));
  return (
    <>
      <ul className={CARD_LIST}>
        {rows.slice(0, visible).map((entity) => {
          const amount = entity.displayRow.actualSales;
          return (
            <CampaignCard
              key={entity.key}
              photo={<CampaignPhoto row={entity.representative} />}
              value={amount == null ? <span className="text-sm font-semibold text-status-caution-text">총거래액미입력</span> : <Manwon amount={amount} />}
              name={entity.representative.dealName}
              extra={entity.memberCount - 1}
              seller={sellerWithRound(entity.representative)}
              tags={<CampaignTags campaign={entity.tagRow} isGroup={entity.kind === "group"} />}
              onOpen={() => onOpen(entity.representative)}
            />
          );
        })}
      </ul>
      {visible < rows.length && (
        <Button type="button" variant="outline" className="h-11 w-full rounded-xl text-sm" onClick={() => setVisible((count) => count + PAGE_SIZE)}>
          더 보기
        </Button>
      )}
    </>
  );
}
