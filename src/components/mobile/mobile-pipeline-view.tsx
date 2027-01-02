"use client";

import { useMemo, useState } from "react";
import { RefreshCwIcon } from "lucide-react";
import { toast } from "sonner";

import { CampaignHeader, CampaignLine, CampaignTags, HEADER_BUTTON, Manwon, sellerWithRound } from "./mobile-campaign-parts";
import { GroupHead, PHONE_FOCUS, PhoneEmpty } from "./mobile-cash-flow-parts";
import { DailySalesRanking, DailySalesStrip, DailySalesSummary, useDailySales } from "./mobile-daily-sales";
import { SettlementList, SettlementTotals } from "./mobile-settlement-board";
import { Button } from "@/components/ui/button";
import { DataLoadError } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useMobilePulse } from "@/hooks/useMobilePulse";
import { representativeStatus } from "@/lib/calendar-entities";
import type { CampaignRow, CampaignStatus } from "@/lib/crm-types";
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
  /** 상세 열기용 실제 멤버 행 (그룹=첫딜 멤버). 합성 행을 밖으로 내보내지 않는다. */
  representative: CampaignRow;
  memberCount: number;
  memberIds: string[];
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
        representative: campaign,
        memberCount: 1,
        memberIds: [campaign.id],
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

    entities.push({
      kind: "group",
      key: `group:${groupId}`,
      status,
      displayRow: {
        ...first,
        dealName: `${first.dealName} 외 ${sorted.length - 1}`,
        status,
        startDate,
        endDate,
        periodUnset: dated.length === 0,
        actualSales: salesValues.length > 0 ? salesValues.reduce((sum, value) => sum + value, 0) : null,
        hasPriceViolation: sorted.some((member) => member.hasPriceViolation),
        violatedDealCount: sorted.reduce((sum, member) => sum + (member.violatedDealCount ?? 0), 0),
      },
      representative: first,
      memberCount: sorted.length,
      memberIds: sorted.map((member) => member.id),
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

const PAGE_SIZE = 20;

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
        STAGE_TABS.map(({ id, statuses }) => [id, entities.filter((entity) => statuses.includes(entity.status))]),
      ) as Record<StageTab, MobilePipelineEntity[]>,
    [entities],
  );
  const sales = useDailySales(byTab.ACTIVE, pulse.data?.daily);
  const refresh = async () => {
    // 이미 보이는 숫자가 있으면 실패해도 화면이 그대로라, 말해 주지 않으면 새 숫자로 읽힌다.
    const result = await pulse.refetch();
    if (result.isError && sales) toast.error("매출을 새로고침하지 못했습니다.");
  };
  const showStrip = tab === "ACTIVE" && sales !== null && sales.hasSales;

  return (
    <div className={cn("min-h-[calc(100dvh+1px)] w-full bg-white", showStrip ? "pb-[calc(env(safe-area-inset-bottom,0px)+12.5rem)]" : "pb-28")}>
      <CampaignHeader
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
      >
        <div role="group" aria-label="단계" className="flex gap-4 overflow-x-auto px-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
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
                className={cn(
                  "h-11 shrink-0 border-b-2 text-[15px] font-semibold transition-opacity duration-150 active:opacity-60",
                  PHONE_FOCUS,
                  active ? "border-white text-white" : "border-transparent text-white/75",
                )}
              >
                {item.label} <span className="font-medium tabular-nums">{byTab[item.id].length}</span>
              </button>
            );
          })}
        </div>
        {tab === "ACTIVE" && sales?.hasSales && <DailySalesSummary sales={sales} />}
        {/* 숫자가 들어올 자리. 비워 두지 않으면 다 읽은 순간 목록이 아래로 밀린다. */}
        {tab === "ACTIVE" && !sales && !pulse.isError && <div aria-hidden className="h-32" />}
        {tab === "SETTLEMENT" && <SettlementTotals campaigns={campaigns} />}
      </CampaignHeader>

      {tab === "ACTIVE" ? (
        sales ? (
          <>
            <DailySalesRanking sales={sales} onOpen={onOpenCampaign} />
            {showStrip && <DailySalesStrip sales={sales} />}
          </>
        ) : pulse.isError ? (
          <DataLoadError title="매출을 불러오지 못했습니다." onRetry={() => void pulse.refetch()} retrying={pulse.isFetching} bordered={false} touch />
        ) : (
          <div role="status" aria-busy="true" className="space-y-4 px-6 pt-5">
            <span className="sr-only">불러오는 중</span>
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} aria-hidden className="h-16 w-full rounded-xl" />
            ))}
          </div>
        )
      ) : tab === "PREPARATION" ? (
        <PreparationList entities={byTab.PREPARATION} onOpen={onOpenCampaign} />
      ) : tab === "SETTLEMENT" ? (
        <SettlementTab campaigns={campaigns} closed={byTab.SETTLEMENT.filter((entity) => entity.status === "CLOSED")} onOpen={onOpenCampaign} />
      ) : (
        <SalesList entities={byTab.COMPLETED} empty="정산완료된 캠페인이 없습니다." onOpen={onOpenCampaign} />
      )}
    </div>
  );
}

type ListProps = { entities: MobilePipelineEntity[]; onOpen: (campaign: CampaignRow) => void };

/** 먼저 여는 순서. 날짜는 달력 낱장처럼 왼쪽에 세운다. */
function PreparationList({ entities, onOpen }: ListProps) {
  if (entities.length === 0) return <PhoneEmpty>세팅대기 캠페인이 없습니다.</PhoneEmpty>;
  const order = (entity: MobilePipelineEntity) => (entity.displayRow.periodUnset ? "9999" : entity.displayRow.startDate);
  return (
    <ul>
      {[...entities]
        .sort((a, b) => order(a).localeCompare(order(b)))
        .map((entity) => (
          <CampaignLine
            key={entity.key}
            name={entity.displayRow.dealName}
            seller={sellerWithRound(entity.representative)}
            lead={<OpenDate row={entity.displayRow} />}
            tags={<CampaignTags campaign={entity.displayRow} isGroup={entity.kind === "group"} />}
            right={null}
            onOpen={() => onOpen(entity.representative)}
          />
        ))}
    </ul>
  );
}

function OpenDate({ row }: { row: CampaignRow }) {
  return (
    <span className="grid h-12 w-12 shrink-0 content-center rounded-xl bg-primary/[0.08] text-center text-primary">
      {row.periodUnset ? (
        <span className="text-[13px] font-semibold">미정</span>
      ) : (
        <>
          <span className="sr-only">오픈 </span>
          <span className="text-[11px] font-medium leading-4">{Number(row.startDate.slice(5, 7))}월</span>
          <span className="text-lg font-bold leading-5 tabular-nums">{Number(row.startDate.slice(8, 10))}</span>
        </>
      )}
    </span>
  );
}

function SettlementTab({ campaigns, closed, onOpen }: { campaigns: CampaignRow[]; closed: MobilePipelineEntity[]; onOpen: (campaign: CampaignRow) => void }) {
  return (
    <>
      <SettlementList campaigns={campaigns} onOpen={onOpen} />
      {closed.length > 0 && (
        <section aria-label="판매마감">
          <GroupHead>판매마감</GroupHead>
          <SalesList entities={closed} empty="" onOpen={onOpen} />
        </section>
      )}
    </>
  );
}

/** 총거래액이 큰 순서가 아니라 최근에 끝난 순서. 막대 길이로 규모를 견준다. */
function SalesList({ entities, empty, onOpen }: ListProps & { empty: string }) {
  const [visible, setVisible] = useState(PAGE_SIZE);
  if (entities.length === 0) return <PhoneEmpty>{empty}</PhoneEmpty>;
  const rows = [...entities].sort((a, b) => b.displayRow.endDate.localeCompare(a.displayRow.endDate));
  const top = Math.max(...rows.map((entity) => entity.displayRow.actualSales ?? 0), 1);
  return (
    <>
      <ul>
        {rows.slice(0, visible).map((entity) => {
          const amount = entity.displayRow.actualSales;
          return (
            <CampaignLine
              key={entity.key}
              name={entity.displayRow.dealName}
              seller={sellerWithRound(entity.representative)}
              tags={<CampaignTags campaign={entity.displayRow} isGroup={entity.kind === "group"} />}
              right={
                amount == null ? (
                  <span className="text-[13px] font-semibold text-status-caution-text">총거래액미입력</span>
                ) : (
                  <Manwon amount={amount} className="text-lg leading-6 text-foreground" />
                )
              }
              below={
                <span aria-hidden className="mt-2 block h-1.5">
                  <span className="block h-full rounded-r-md bg-primary/40" style={{ width: `${((amount ?? 0) / top) * 100}%` }} />
                </span>
              }
              onOpen={() => onOpen(entity.representative)}
            />
          );
        })}
      </ul>
      {visible < rows.length && (
        <div className="px-5 pt-4">
          <Button type="button" variant="outline" className="h-11 w-full rounded-xl text-sm" onClick={() => setVisible((count) => count + PAGE_SIZE)}>
            더 보기
          </Button>
        </div>
      )}
    </>
  );
}
