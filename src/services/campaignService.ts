import type { Prisma } from "@prisma/client";
import { getPrisma } from "@/lib/prisma";
import { campaignRepository } from "@/repositories/campaignRepository";
import { resolveBaseMargin, parseMarginPolicy, withNet } from "@/lib/margin";
import { buildNaverTrackingLink } from "@/lib/tracking";
import {
  ensureCampaignChecklistForStatus,
  getWorkspaceStatuses,
} from "@/lib/campaign-checklist";
import { recordCampaignActivity } from "@/lib/campaign-activity";
import { googleDriveProvider, GOOGLE_DRIVE_PROVIDER } from "@/lib/asset-storage";
import type { CampaignStatus, SalesChannel, SnsType } from "@/lib/crm-types";
import { recalculateCampaignRounds } from "@/services/campaignRounds";
import { pickShortLink } from "@/lib/order-converter/review-link";
import { deriveCampaignFinancialsForUpdate } from "@/services/campaignFinancialDerivation";
import {
  fanOutMemberSchedule,
  lockCampaignGroup,
  propagateGroupStatus,
  recomputeGroupRollup,
} from "@/services/campaignGroupService";
import { computeAutoStatus } from "@/lib/settlement-status";
import { syncCampaignLinkExpiry } from "@/lib/short-link";
import {
  resolveCampaignDealPrices,
  type CampaignDealPriceSource,
  type DecimalLike,
} from "@/lib/campaign-row";
import {
  findFinancialConflicts,
  GUARDED_FINANCIAL_FIELDS,
  type FinancialExpectation,
} from "@/lib/campaign-financial-guard";
import {
  normalizeSettlementItemMode,
  type SettlementCounterparty,
  type SettlementInvoiceMode,
} from "@/lib/settlement-items";
import type {
  CampaignUpdateData,
  PreviousCampaignForUpdate,
  SettlementStates,
  SettlementSync,
} from "@/lib/campaign-update-plan";

// Types matching the parsed inputs from the controller
export interface CreateCampaignInput {
  dealId: string;
  sellerId: string;
  campaignName?: string;
  startDate: string;
  endDate: string;
  salesChannel: string;
  baseNaverLink: string;
  status: string;
  isManualMargin: boolean;
  totalMarginRate?: number;
  sellerMarginRate?: number;
  campaignDeals?: {
    dealId: string;
    quantity: number;
    actualSales: number;
    feeRate?: number | null;
    sellerMarginRate?: number | null;
    costPrice?: number | null;
    sellingPrice?: number | null;
  }[];
}

// 캠페인 상세 조회의 include 정의 — GET·PATCH previous 조회·PATCH tx update·
// PATCH 재조회(2곳)에서 동일하게 반복되던 것을 단일화(behavior-preserving 리팩터 1단계).
// 3단계에서 트랜잭션 본체가 이 파일로 오면서 라우트와 서비스가 같은 정의를 공유해야 해
// 여기로 옮겼다(라우트가 import 한다 — Next 라우트 파일은 핸들러 외 export 가 불가하다).
export const CAMPAIGN_DETAIL_INCLUDE = {
  deal: { include: { partner: true } },
  campaignDeals: { include: { deal: true } },
  seller: {
    include: {
      agency: true,
      histories: { orderBy: { snapshotDate: "asc" }, take: 12 },
    },
  },
  activities: { orderBy: { createdAt: "desc" }, take: 12 },
  notes: { orderBy: { createdAt: "desc" } },
  checklistItems: { orderBy: [{ status: "asc" }, { sortOrder: "asc" }] },
  settlementItems: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
  orderCampaign: { select: { thumbnailUrl: true } },
  // ⚠️ `_count` 를 빼지 말 것 — `toCampaignRow` 의 `groupMemberCount`(카드의 조합 그룹
  // 배지 숫자)가 이 값에서만 나온다. 종전 `group: true` 는 스칼라만 실어서, 단건 재조회
  // 응답을 받은 행은 배지 숫자를 **잃었다**(목록 읽기 경로 `dashboard-data.ts` 만
  // `_count` 를 싣고 있었다). 그래서 그룹에서 한 건을 뺀 뒤 형제 행을 다시 읽어도
  // 숫자가 고쳐지는 게 아니라 사라져, 화면을 맞출 방법이 아예 없었다(T-100).
  // ⛔ `include` 를 `select` 로 바꾸지 말 것 — 스칼라 전체가 필요하다(아래 타입 주석과
  // `campaign-update-plan.ts` 의 「전체 행」 전제가 여기에 걸려 있다).
  group: { include: { _count: { select: { members: true } } } },
} satisfies Prisma.SalesCampaignInclude;

export type CampaignDetail = Prisma.SalesCampaignGetPayload<{
  include: typeof CAMPAIGN_DETAIL_INCLUDE;
}>;

/**
 * 정산 부가 항목 쓰기 입력 — 라우트 zod 파싱 결과의 구조적 상위집합.
 * `id` 를 받지 않는 것은 의도다: 전체 교체라 기존 행을 지우고 다시 넣으므로
 * 클라이언트가 id 를 들고 있을 필요가 없다(id 를 받으면 "남의 캠페인 행 id 를
 * 보내면 어떻게 되나"라는 소유권 검증 부담이 생긴다).
 */
export type SettlementItemWriteInput = {
  invoiceMode: SettlementInvoiceMode;
  counterparty: SettlementCounterparty;
  amount: number;
  note?: string | null;
};

/** PATCH 페이로드에서 트랜잭션 본체가 실제로 읽는 필드(zod 파싱 결과의 구조적 상위집합). */
export type CampaignDealInput = {
  id?: string;
  dealId: string;
  quantity: number;
  actualSales: number;
  feeRate?: number | null;
  sellerMarginRate?: number | null;
  costPrice?: number | null;
  sellingPrice?: number | null;
};

export type UpdateCampaignData = Omit<
  CampaignUpdateData,
  "status" | "salesChannel" | "salesTask" | "campaignDeals"
> & {
  status?: CampaignStatus;
  salesChannel?: SalesChannel;
  salesTask?: {
    contactChannel?: string | null;
    proposalMessage?: string | null;
    negotiationMemo?: string | null;
    testingMemo?: string | null;
  };
  campaignDeals?: CampaignDealInput[];
  /** 정산 부가 항목 — 보낸 배열이 곧 최종 상태(전체 교체), 생략하면 무변경. */
  settlementItems?: SettlementItemWriteInput[];
  settlementSales?: number | null;
  sellerExpense?: number | null;
  taxExpense?: number | null;
  sellerTaxType?: string | null;
  baseNaverLink?: string;
  assignedTo?: string;
};

/** 라우트가 `previous` 로 부르는 PATCH 이전 행 중 트랜잭션 본체가 읽는 필드. */
export type PreviousCampaignForTransaction = PreviousCampaignForUpdate & {
  settlementSales: DecimalLike;
  sellerExpense: DecimalLike;
  taxExpense: DecimalLike;
  sellerTaxType: string | null;
  seller: { agency: { businessNumber: string | null } | null } | null;
};

/**
 * 2단계 순수 함수(`src/lib/campaign-update-plan.ts`)의 파생 결과 + 라우트가 계산한
 * 인수인계 여부. 서비스는 이 값들을 **다시 계산하지 않는다** — 라우트가 no-op 단락·
 * 검증에 이미 쓴 것과 같은 값이어야 동작이 갈리지 않는다.
 */
export type CampaignUpdatePlan = {
  settlementStates: SettlementStates;
  /** 라우트의 캘린더·활동로그 판정 + 트랜잭션 본체의 만료 재계산 게이트("end date")가 읽는다. */
  changedFields: string[];
  periodChanged: boolean;
  settlementSync: SettlementSync;
  resolvedReturnPeriodEndDate: Date | null | undefined;
  autoStatus: string | undefined;
  isHandoff: boolean;
};

/**
 * 409 프로토콜의 명시화 — 종전에는 "tx 콜백이 null 을 반환하면 라우트가 409" 라는 암묵
 * 규약이었다. 판별 유니온으로 바꿔 호출부가 분기를 놓치지 못하게 한다.
 */
export type UpdateCampaignResult =
  | {
      ok: true;
      campaign: CampaignDetail;
      fannedOutSiblings: number;
      /**
       * 이번 PATCH 의 status 변경을 같은 tx 에서 따라간 **형제 멤버 id**(원본 제외,
       * `propagateGroupStatus`). 라우트가 체크리스트 생성 등 원본과 같은 후처리를 형제에도
       * 돌리고 응답(`groupStatusSyncedIds`)으로 고지한다. 전파가 없으면 빈 배열.
       */
      propagatedStatusSiblingIds: string[];
    }
  | { ok: false; reason: "membership-changed" }
  /**
   * 재무 저장의 낙관적 동시성 가드 — 화면이 본 이전 값과 현재 DB 값이 달라
   * 트랜잭션 전체를 버렸다. `fields` 는 어긋난 필드 이름(`campaign-financial-guard.ts`).
   */
  | { ok: false; reason: "financial-stale"; fields: string[] };

export const campaignService = {
  async getCampaignsList(params: {
    status?: string | null;
    workspace?: string | null;
    assignedTo?: string | null;
    startDate?: string | null;
    endDate?: string | null;
    sortBy?: string | null;
    sortDir?: "asc" | "desc" | null;
  }) {
    const { status, workspace, assignedTo, startDate, endDate, sortBy, sortDir } = params;

    const where: Record<string, unknown> = {};
    const workspaceStatuses = getWorkspaceStatuses(workspace ?? null);
    if (workspaceStatuses) {
      where.status = { in: workspaceStatuses };
    } else if (status) {
      where.status = status.includes(",") ? { in: status.split(",") } : status;
    }
    if (assignedTo) where.assignedTo = assignedTo;
    if (startDate || endDate) {
      where.startDate = {};
      if (startDate) (where.startDate as Record<string, unknown>).gte = new Date(startDate);
      if (endDate) (where.startDate as Record<string, unknown>).lte = new Date(endDate);
    }

    const orderBy = sortBy
      ? { [sortBy]: sortDir || "asc" }
      : { updatedAt: "desc" as const };

    return campaignRepository.findMany({
      where,
      orderBy,
      include: {
        deal: { include: { partner: true } },
        campaignDeals: { include: { deal: true } },
        seller: {
          include: {
            agency: true,
            histories: { orderBy: { snapshotDate: "asc" }, take: 12 },
          },
        },
        activities: { orderBy: { createdAt: "desc" }, take: 12 },
        notes: { orderBy: { createdAt: "desc" } },
        checklistItems: { orderBy: [{ status: "asc" }, { sortOrder: "asc" }] },
        // 정산 워크스페이스의 재무 카드가 목록 응답만으로 렌더된다(상세를 다시 조회하지
        // 않는다) — 여기 빠지면 부가 항목이 **조용히 빈 배열**로 내려가 카드가 항목을
        // 통째로 못 보여준다. 행 수가 적고 필드가 작아 egress 영향은 checklistItems 수준이다.
        orderCampaign: { select: { thumbnailUrl: true } },
        settlementItems: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
        group: true,
      },
    });
  },

  async createCampaign(input: CreateCampaignInput, authContext: { userId: string; email: string }) {
    const prisma = getPrisma();
    const created = await prisma.$transaction((tx) => createCampaignInTx(tx, input, authContext));
    createCampaignDriveFolder(created.id, input.campaignName);
    return campaignRepository.findByIdOrThrow(created.id);
  },

  /**
   * `PATCH /api/campaigns/[id]` 의 **DB 트랜잭션 본체** — 3계층 이관 3단계.
   *
   * 라우트가 소유하는 것: zod 파싱·검증·인가·previous 조회·no-op 단락·2단계 순수 함수
   * 호출·트랜잭션 이후 전부(캠페인명 재생성·DealStoreLink 리셋·`after()` 캘린더·체크리스트·
   * 드랍 노트·ActivityLog·캐시 무효화·응답 조립). ⚠️ 외부 IO 는 계속 라우트의 `after()` 가
   * 소유한다(`docs/agents/codebase-map.md`) — 이 메서드에 캘린더·메일을 넣지 말 것.
   *
   * 실행 순서는 **불변**이다: (상태 연동이면) lockCampaignGroup → 그룹 updateMany →
   * fanOutMemberSchedule → salesTask →
   * campaignDeals → 재무 파생 → 본 update → propagateGroupStatus(그룹 상태 연동) →
   * syncCampaignLinkExpiry → recomputeGroupRollup.
   */
  async updateCampaign(input: {
    id: string;
    data: UpdateCampaignData;
    previous: PreviousCampaignForTransaction;
    plan: CampaignUpdatePlan;
    /** 이력 actor(그룹 상태 연동의 형제 이력에 쓴다). 생략 시 "SYSTEM". */
    actor?: string;
    /** 낙관적 동시성 — 화면이 본 재무 필드·부가 항목·품목의 이전 값. 있으면 쓰기 전에 같은 tx 에서 대조한다. */
    expectedFinancials?: FinancialExpectation;
    /**
     * 호출부가 이미 연 트랜잭션. 있으면 새 트랜잭션을 열지 않고 **같은 본체**를 그 안에서 돈다 —
     * 에이전트 `update_record` 승인 실행(`write-actions/update-record.ts`)이 기안 EXECUTED 전이와
     * 이 저장을 한 트랜잭션으로 묶으려고 쓴다. 생략하면 종전과 같다(화면 PATCH).
     */
    tx?: Prisma.TransactionClient;
  }): Promise<UpdateCampaignResult> {
    const { id, data, previous, plan } = input;
    const actor = input.actor ?? "SYSTEM";
    const {
      settlementStates,
      changedFields,
      periodChanged,
      settlementSync,
      resolvedReturnPeriodEndDate,
      autoStatus,
      isHandoff,
    } = plan;
    const { isGrouped, invoiceInfo } = settlementStates;
    const prisma = getPrisma();

    const campaignSharedEventUpdates = {
      ...settlementSync,
      ...(data.supplierInvoiceIssuedAt !== undefined
        ? { supplierInvoiceIssuedAt: data.supplierInvoiceIssuedAt ? new Date(data.supplierInvoiceIssuedAt) : null }
        : {}),
      ...(data.sellerInvoiceIssuedAt !== undefined
        ? { sellerInvoiceIssuedAt: data.sellerInvoiceIssuedAt ? new Date(data.sellerInvoiceIssuedAt) : null }
        : {}),
      ...(data.expectedDepositDate !== undefined
        ? { expectedDepositDate: data.expectedDepositDate ? new Date(data.expectedDepositDate) : null }
        : {}),
      ...(data.expectedPayoutDate !== undefined
        ? { expectedPayoutDate: data.expectedPayoutDate ? new Date(data.expectedPayoutDate) : null }
        : {}),
      ...(data.expectedSupplierPayoutDate !== undefined
        ? { expectedSupplierPayoutDate: data.expectedSupplierPayoutDate ? new Date(data.expectedSupplierPayoutDate) : null }
        : {}),
      ...(data.accountingCompletedAt !== undefined
        ? { accountingCompletedAt: data.accountingCompletedAt ? new Date(data.accountingCompletedAt) : null }
        : {}),
    };
    // ⚠️ 반품기간 종료일은 `campaignSharedEventUpdates`(그룹이면 멤버에 안 쓰는 집합)가 아니라
    // **여기에만** 넣는다 — 멤버 컬럼은 대시보드 카운터가 Prisma `where` 로 직접 읽으므로
    // 계속 써야 하고(팬아웃이 형제까지 맞춘다), 그룹 행은 `campaign-group-row` 표시용 미러다.
    const groupSharedEventUpdates = {
      ...campaignSharedEventUpdates,
      ...(invoiceInfo !== undefined ? { invoiceInfo } : {}),
      ...(resolvedReturnPeriodEndDate !== undefined
        ? { returnPeriodEndDate: resolvedReturnPeriodEndDate }
        : {}),
    };

    // 이번 요청이 형제 멤버 몇 건에 일정을 함께 반영했는가(응답 고지용 — 영속 아님).
    let fannedOutSiblings = 0;
    // 이번 요청의 status 변경을 따라간 형제 멤버 id(라우트가 후처리·응답 고지에 쓴다).
    let propagatedStatusSiblingIds: string[] = [];

    // 이번 PATCH 가 status 를 바꾸는가(수동 변경 또는 정산 자동전이) — 그룹 상태 연동 대상.
    const manualStatusChanged = Boolean(data.status) && data.status !== previous.status;
    const nextGroupStatus = manualStatusChanged ? data.status : data.status ? undefined : autoStatus;

    // 낙관적 동시성 대조가 어긋나면 tx 가 null 을 돌려주고 이 값이 채워진다(멤버십 409 와 가르기 위해).
    let staleFinancialFields: string[] | null = null;

    const runInTransaction = async (tx: Prisma.TransactionClient) => {
      // 🪤 락 순서: 그룹 상태 연동이 있으면 **어떤 행도 쓰기 전에** 그룹 락부터 잡는다 —
      // 팬아웃·롤업은 「락 → 멤버 행」 순이라, 원본 행을 먼저 쓰면 교착(40P01)이 난다
      // (`lockCampaignGroup` 주석). 같은 tx 의 이후 재획득은 재진입이다.
      if (previous.groupId && nextGroupStatus) {
        await lockCampaignGroup(tx, previous.groupId);
      }

      // 낙관적 동시성 — **어떤 행도 쓰기 전에** 대조한다(여기서 버리면 부수효과가 없다). 라우트의
      // `previous` 가 아니라 tx 안에서 다시 읽는다 — 라우트 조회와 이 지점 사이의 쓰기도 잡는다.
      // ⚠️ 행 잠금(FOR UPDATE)은 걸지 않는다: sqlite(dev:local·test:ci)에 없는 구문이고,
      // 막으려는 사고는 「몇 분~몇 시간 낡은 화면」이지 밀리초 경합이 아니다.
      if (input.expectedFinancials) {
        const current = await tx.salesCampaign.findUnique({
          where: { id },
          select: {
            ...Object.fromEntries(GUARDED_FINANCIAL_FIELDS.map((field) => [field, true])),
            settlementItems: {
              orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
              select: { invoiceMode: true, counterparty: true, amount: true, note: true },
            },
            campaignDeals: {
              select: {
                dealId: true,
                quantity: true,
                actualSales: true,
                feeRate: true,
                sellerMarginRate: true,
                costPrice: true,
                sellingPrice: true,
                deal: {
                  select: { totalCommissionRate: true, brokerageCommissionRate: true, costPrice: true, sellingPrice: true },
                },
              },
            },
          },
        });
        // 품목은 화면 행과 같은 채움 규칙을 거친 값으로 대조한다(`resolveCampaignDealPrices`).
        const currentDeals = (current?.campaignDeals ?? []) as Array<
          { dealId: string; quantity: number; actualSales: DecimalLike } & CampaignDealPriceSource
        >;
        const conflicts = current
          ? findFinancialConflicts(
              {
                ...(current as Parameters<typeof findFinancialConflicts>[0]),
                campaignDeals: currentDeals.map((cd) => ({
                  dealId: cd.dealId,
                  quantity: cd.quantity,
                  actualSales: cd.actualSales,
                  ...resolveCampaignDealPrices(cd),
                })),
              },
              input.expectedFinancials,
            )
          : ["campaign"];
        if (conflicts.length > 0) {
          staleFinancialFields = conflicts;
          return null;
        }
      }

      if (isGrouped && previous.groupId && Object.keys(groupSharedEventUpdates).length > 0) {
        const groupUpdate = await tx.campaignGroup.updateMany({
          where: { id: previous.groupId, members: { some: { id } } },
          data: groupSharedEventUpdates,
        });
        if (groupUpdate.count !== 1) return null;
      }

      // 그룹 일정 통합 연동 — 기간·반품기간은 그룹 스칼라가 아니라 **형제 멤버에 팬아웃**한다
      // (근거는 `fanOutMemberSchedule` 주석: 멤버 컬럼을 직접 읽는 프리필터 3곳).
      // 기간은 **실제로 바뀐 경우에만**(`periodChanged`) 복사한다 — 같은 값이 실려 와도 형제를
      // 건드리지 않는다.
      if (isGrouped && previous.groupId) {
        fannedOutSiblings = await fanOutMemberSchedule(
          previous.groupId,
          id,
          {
            ...(periodChanged && data.startDate ? { startDate: new Date(data.startDate) } : {}),
            ...(periodChanged && data.endDate ? { endDate: new Date(data.endDate) } : {}),
            ...(resolvedReturnPeriodEndDate !== undefined
              ? { returnPeriodEndDate: resolvedReturnPeriodEndDate }
              : {}),
          },
          tx,
        );
      }

      if (data.salesTask !== undefined) {
        const task = await tx.salesTask.findFirst({
          where: { linkedCampaignId: id },
        });
        if (task) {
          await tx.salesTask.update({
            where: { id: task.id },
            data: {
              contactChannel: data.salesTask.contactChannel !== undefined ? data.salesTask.contactChannel : undefined,
              proposalMessage: data.salesTask.proposalMessage !== undefined ? data.salesTask.proposalMessage : undefined,
              negotiationMemo: data.salesTask.negotiationMemo !== undefined ? data.salesTask.negotiationMemo : undefined,
              testingMemo: data.salesTask.testingMemo !== undefined ? data.salesTask.testingMemo : undefined,
            },
          });
        }
      }

      if (data.campaignDeals !== undefined) {
        const existingDeals = await tx.campaignDeal.findMany({ where: { campaignId: id } });
        const incomingDealIds = data.campaignDeals.map((d) => d.dealId);

        // 삭제된 딜 처리
        const dealsToDelete = existingDeals.filter(ed => !incomingDealIds.includes(ed.dealId));
        if (dealsToDelete.length > 0) {
          await tx.campaignDeal.deleteMany({
            where: { id: { in: dealsToDelete.map(d => d.id) } }
          });
        }

        let totalActualSales = 0;
        let totalOrderCount = 0;

        for (const cd of data.campaignDeals) {
          totalActualSales += cd.actualSales;
          totalOrderCount += cd.quantity;

          const existing = existingDeals.find(ed => ed.dealId === cd.dealId);

          if (existing) {
            await tx.campaignDeal.update({
              where: { id: existing.id },
              data: {
                quantity: cd.quantity,
                actualSales: cd.actualSales,
                feeRate: cd.feeRate,
                sellerMarginRate: cd.sellerMarginRate,
                costPrice: cd.costPrice,
                sellingPrice: cd.sellingPrice,
              },
            });
          } else {
            await tx.campaignDeal.create({
              data: {
                campaignId: id,
                dealId: cd.dealId,
                quantity: cd.quantity,
                actualSales: cd.actualSales,
                feeRate: cd.feeRate,
                sellerMarginRate: cd.sellerMarginRate,
                costPrice: cd.costPrice,
                sellingPrice: cd.sellingPrice,
              },
            });
          }
        }

        // ⚠️ 입력 객체를 **의도적으로 변이**시킨다 — 바로 아래 `nextActualSales` 와 본 update 의
        // 스프레드(`data.actualSales !== undefined ...`·`quantity`·`itemCount`)가 이 변이된 값을
        // 읽는다. "변이 후 읽기" 순서가 동작의 일부라 지역 변수로 바꾸지 않는다(이관 3단계 대전제:
        // 동작 변화 0).
        data.actualSales = totalActualSales;
        data.quantity = totalOrderCount;
        data.itemCount = data.campaignDeals.length;
      }

      // 재무 파생(영업수익·판매대행비·공제세액·영업이익) — 산식은 `deriveCampaignFinancialsForUpdate`
      // 한 곳이 소유한다. 에이전트 `update_settlement_amount` 가 같은 함수를 부르므로 여기서
      // 다시 인라인하지 말 것(두 경로의 손익이 갈린다). ⚠️ 위 `campaignDeals` 블록이 `data` 를
      // 변이시킨 **뒤에** 불러야 한다 — 파생이 그 변이된 실매출·품목을 읽는다.
      const { derivedFinancials, nextNetMarginRate } = await deriveCampaignFinancialsForUpdate(tx, {
        id,
        data,
        previous,
      });

      const updated = await tx.salesCampaign.update({
        where: { id },
        data: {
          ...(data.status
            ? { status: data.status satisfies CampaignStatus }
            : autoStatus
            ? { status: autoStatus as CampaignStatus }
            : {}),
          ...(data.salesChannel
            ? { salesChannel: data.salesChannel satisfies SalesChannel }
            : {}),
          ...(data.actualSales !== undefined ? { actualSales: data.actualSales } : {}),
          ...(data.operatingExpense !== undefined ? { operatingExpense: data.operatingExpense } : {}),
          ...(data.miscExpense !== undefined ? { miscExpense: data.miscExpense } : {}),
          ...(data.quantity !== undefined ? { quantity: data.quantity } : {}),
          ...(data.itemCount !== undefined ? { itemCount: data.itemCount } : {}),
          ...(data.totalMarginRate != null
            ? { totalMarginRate: data.totalMarginRate }
            : {}),
          ...(data.sellerMarginRate != null
            ? { sellerMarginRate: data.sellerMarginRate }
            : {}),
          netMarginRate: nextNetMarginRate,
          ...(data.isManualMargin != null ? { isManualMargin: data.isManualMargin } : {}),
          ...(data.isManualSettlementSales !== undefined ? { isManualSettlementSales: data.isManualSettlementSales } : {}),
          ...(data.isManualSellerExpense !== undefined ? { isManualSellerExpense: data.isManualSellerExpense } : {}),
          ...(data.isManualTaxExpense !== undefined ? { isManualTaxExpense: data.isManualTaxExpense } : {}),
          ...(data.sellerFeeBasisOverride !== undefined ? { sellerFeeBasisOverride: data.sellerFeeBasisOverride } : {}),
          ...(data.startDate ? { startDate: new Date(data.startDate) } : {}),
          ...(data.endDate ? { endDate: new Date(data.endDate) } : {}),
          ...(data.roundNumber !== undefined ? { roundNumber: data.roundNumber } : {}),
          ...(data.campaignName !== undefined ? { campaignName: data.campaignName } : {}),
          ...(data.dealId !== undefined ? { dealId: data.dealId } : {}),
          ...(data.sellerId !== undefined ? { sellerId: data.sellerId } : {}),
          ...(data.baseNaverLink !== undefined ? { baseNaverLink: data.baseNaverLink } : {}),
          ...(data.notesFromImport !== undefined && !isGrouped ? { notesFromImport: data.notesFromImport } : {}),
          ...(data.sellerTaxType !== undefined ? { sellerTaxType: data.sellerTaxType } : {}),
          ...(isHandoff ? { assignedTo: data.assignedTo } : {}),
          // 그룹이어도 **멤버 컬럼에 계속 쓴다** — 대시보드 카운터가 이 컬럼을 프리필터로
          // 직접 읽는다(`fanOutMemberSchedule` 주석). 형제 멤버는 위 팬아웃이 맞춘다.
          ...(resolvedReturnPeriodEndDate !== undefined
            ? { returnPeriodEndDate: resolvedReturnPeriodEndDate }
            : {}),
          ...(data.settlementSupplyCost !== undefined ? { settlementSupplyCost: data.settlementSupplyCost } : {}),
          ...(data.settlementGoodsCost !== undefined ? { settlementGoodsCost: data.settlementGoodsCost } : {}),
          ...(!isGrouped ? campaignSharedEventUpdates : {}),
          ...derivedFinancials,
          // 정산 부가 항목 — 전체 교체(deleteMany + createMany)를 **같은 트랜잭션 안에서**
          // 한다. 별도 라우트로 빼면 재무 카드 저장이 두 요청으로 갈려 한쪽만 성공하는
          // 상태가 생긴다(부가 항목은 금액 표시에 직접 들어가므로 그 불일치가 곧 오독이다).
          //
          // ⛔ 그룹 캠페인이어도 **멤버 자신에게만** 쓴다 — 부가 항목은 정산일 계열과 달리
          //    그룹 공유 필드가 아니다. 광고비·반품배송비는 멤버(딜)마다 실제로 다르고,
          //    형제에 팬아웃하면 한 건의 비용이 멤버 수만큼 부풀어 지급·손익이 전부 틀어진다.
          ...(data.settlementItems !== undefined
            ? {
                settlementItems: {
                  deleteMany: {},
                  create: data.settlementItems.map((item, index) => ({
                    // 대상=자사면 방식을 NO_INVOICE 로 정규화한다 — UI 는 자동 전환으로
                    // 막지만 API 직접 호출은 그 게이트를 우회한다(설계 §2-2 보완 ③).
                    invoiceMode: normalizeSettlementItemMode(item.counterparty, item.invoiceMode),
                    counterparty: item.counterparty,
                    amount: item.amount,
                    note: item.note?.trim() ? item.note.trim() : null,
                    sortOrder: index,
                  })),
                },
              }
            : {}),
        },
        include: CAMPAIGN_DETAIL_INCLUDE,
      });

      // 그룹 상태 통합 연동 — 본 update 가 쓴 status 를 같은 tx 에서 형제 멤버에 복사한다
      // (규칙 전부는 `propagateGroupStatus` 소유: DROPPED 로/에서는 전파 없음 · DROPPED 형제
      // 제외 · 멱등). 수동 변경(`data.status`)은 실제로 바뀐 경우에만, 정산 자동전이
      // (`autoStatus`)는 플래그가 그룹 스칼라라 **그룹 사건**이므로 원본이 이미 그 상태여도
      // 형제 중 「본인 행에서 같은 토글을 했을 때 같은 답이 나오는」 멤버를 맞춘다.
      if (previous.groupId) {
        const nextStatus = nextGroupStatus;
        if (nextStatus) {
          const newFlags = {
            isDepositReceived: settlementStates.newDepositState,
            isPayoutCompleted: settlementStates.newPayoutState,
            isSupplierPayoutCompleted: settlementStates.newSupplierPayoutState,
          };
          const propagated = await propagateGroupStatus(tx, {
            originCampaignId: id,
            groupId: previous.groupId,
            originPreviousStatus: previous.status,
            status: nextStatus,
            actor,
            // 라우트의 원본 이력(`recordCampaignActivity` UPDATED/"Campaign updated")과 같은 모양.
            log: { kind: "campaign-activity", action: "UPDATED", label: "Campaign updated" },
            isSiblingEligible: manualStatusChanged
              ? undefined
              : (sibling) =>
                  computeAutoStatus(sibling.status, sibling.salesChannel, newFlags) === nextStatus,
          });
          propagatedStatusSiblingIds = propagated.map((s) => s.id);
        }
      }

      // 단축링크 만료는 캠페인 종료일을 따라간다 — 종료일이 실제로 바뀐 경우에만 다시 쓴다.
      //
      // ⚠️ 위치가 계약이다. 팬아웃(형제 종료일 복사)과 본 update(원본 종료일 저장)가 **끝난
      // 뒤**라야 `syncCampaignLinkExpiry` 가 읽는 저장값이 전원 최신이다. 앞으로 옮기면 같은
      // 공구의 링크가 서로 다른 날 죽는다 — 그 사실은 링크가 만료된 뒤에야 드러난다.
      // 고정 장치는 `linkExpiryFollowsCampaign.contract.test.ts`.
      if (changedFields.includes("end date")) {
        await syncCampaignLinkExpiry(tx, { campaignId: id, groupId: previous.groupId });
      }

      // 그룹 롤업 재동기화 — 그룹 행의 startDate/endDate 는 멤버 포락선의 비정규화 복사본이고
      // 갱신 주체가 `recomputeGroup`(멤버십 변경 전용)뿐이라, 멤버 기간 수정이 복사본을 낡게
      // 만들었다(prod 실측 2건, 종료 최대 11일 차). 위 정산일 계열이 그룹으로 전파되는 것과
      // 같은 자리에서 기간도 함께 맞춘다. 기간이 실제로 바뀐 경우에만 부른다.
      if (previous.groupId && periodChanged) {
        const rolled = await recomputeGroupRollup(previous.groupId, tx);
        // 위 include 가 롤업 갱신 **전**의 그룹을 담았으므로 응답용으로 교체한다 —
        // 안 하면 저장 직후 화면이 한 박자 낡은 그룹 기간을 보여준다(다음 조회에서야 맞음).
        // ⚠️ `_count` 는 갈아끼우는 값에 없다 — `recomputeGroupRollup` 은 날짜만 고치는
        // 경로라 **멤버 수는 그대로**이므로 방금 읽은 값을 그대로 들고 간다. 빠뜨리면
        // 기간을 수정한 캠페인만 배지 숫자를 잃는다(T-100 과 같은 구멍).
        // `updated.group` 은 `previous.groupId` 가 있으면 non-null 이고
        // `recomputeGroupRollup` 은 해체하지 않는다(그 계약이 정본) — 그래도 값을
        // 지어내지 않고, 없으면 교체를 건너뛴다(DB 가 말하는 대로 둔다).
        if (rolled && updated.group) {
          updated.group = { ...rolled, _count: updated.group._count };
        }
      }

      return updated;
    };
    const campaign = input.tx ? await runInTransaction(input.tx) : await prisma.$transaction(runInTransaction);

    if (staleFinancialFields) return { ok: false, reason: "financial-stale", fields: staleFinancialFields };
    if (!campaign) return { ok: false, reason: "membership-changed" };

    return { ok: true, campaign, fannedOutSiblings, propagatedStatusSiblingIds };
  },
};

// bulk 생성 라우트와 공유하기 위해 campaignRounds.ts로 이전됨(advisory lock 포함).
// 기존 import 경로(../campaignService)를 쓰는 테스트/호출부 호환을 위해 재수출.
export { recalculateCampaignRounds };

/**
 * 판매캠페인 새로 만들기의 **DB 본체** — 호출부가 연 트랜잭션 안에서 돈다. 두 입구가 이 함수 하나를 부른다:
 *  - 화면: `POST /api/campaigns` → `campaignService.createCampaign`(자체 트랜잭션).
 *  - 봇: 결재함 승인 → `write-actions/create-sales-campaign-round.ts`(기안 EXECUTED 전이와 같은 트랜잭션 — 롤백되면
 *    캠페인도 함께 사라진다).
 * ⛔ 생성 규칙(마진 유도·추적 링크·체크리스트·이력·리뷰 캐시 리셋·회차/이름 재계산)을 호출부에 다시 쓰지 말 것.
 * 외부 IO(구글 드라이브 폴더·캘린더)는 여기 두지 않는다 — 커밋 뒤 호출부가 한다(`createCampaignDriveFolder`).
 */
export async function createCampaignInTx(
  tx: Prisma.TransactionClient,
  input: CreateCampaignInput,
  authContext: { userId: string; email?: string | null },
): Promise<{ id: string; campaignName: string | null; roundNumber: number | null; status: string }> {
  const [deal, seller] = await Promise.all([
    tx.deal.findUnique({ where: { id: input.dealId } }),
    tx.seller.findUnique({ where: { id: input.sellerId } }),
  ]);

  if (!deal || !seller) {
    throw new Error("Deal or seller not found");
  }

  const automaticRate = resolveBaseMargin(
    parseMarginPolicy(deal.baseMarginPolicy),
    input.salesChannel as SalesChannel,
  );

  const selectedRate = input.isManualMargin
    ? {
        totalMarginRate: input.totalMarginRate ?? automaticRate.totalMarginRate,
        sellerMarginRate: input.sellerMarginRate ?? automaticRate.sellerMarginRate,
      }
    : automaticRate;
  const rate = withNet(selectedRate);

  const campaignDealsInput = input.campaignDeals || [{
    dealId: input.dealId,
    quantity: 0,
    actualSales: 0,
  }];

  let totalActualSales = 0;
  let totalOrderCount = 0;

  for (const cd of campaignDealsInput) {
    totalActualSales += cd.actualSales;
    totalOrderCount += cd.quantity;
  }

  const createdCampaign = await tx.salesCampaign.create({
    data: {
      dealId: input.dealId,
      sellerId: input.sellerId,
      campaignName: input.campaignName ?? null,
      startDate: new Date(input.startDate),
      endDate: new Date(input.endDate),
      salesChannel: input.salesChannel,
      baseNaverLink: input.baseNaverLink,
      generatedTrackingLink: "pending",
      actualSales: totalActualSales,
      quantity: totalOrderCount,
      totalMarginRate: rate.totalMarginRate,
      sellerMarginRate: rate.sellerMarginRate,
      netMarginRate: rate.netMarginRate,
      status: input.status,
      isManualMargin: input.isManualMargin,
      assignedTo: authContext.userId,
    },
  });

  for (const cd of campaignDealsInput) {
    await tx.campaignDeal.create({
      data: {
        campaignId: createdCampaign.id,
        dealId: cd.dealId,
        quantity: cd.quantity,
        actualSales: cd.actualSales,
        feeRate: cd.feeRate ?? null,
        sellerMarginRate: cd.sellerMarginRate ?? null,
        costPrice: cd.costPrice ?? null,
        sellingPrice: cd.sellingPrice ?? null,
      },
    });
  }

  const generatedTrackingLink = buildNaverTrackingLink({
    baseUrl: input.baseNaverLink,
    snsType: seller.snsType as SnsType,
    sellerId: seller.id,
    campaignId: createdCampaign.id,
  });

  const updated = await tx.salesCampaign.update({
    where: { id: createdCampaign.id },
    data: { generatedTrackingLink },
    select: { id: true, status: true, salesChannel: true },
  });

  await ensureCampaignChecklistForStatus(
    tx,
    updated.id,
    updated.status as CampaignStatus,
  );

  await recordCampaignActivity(
    {
      campaignId: updated.id,
      action: "CREATED",
      label: "Campaign created",
      details: `${updated.status} · ${updated.salesChannel}`,
      actor: authContext.userId,
    },
    tx,
  );

  await tx.activityLog.create({
    data: {
      entityType: "CAMPAIGN",
      entityId: updated.id,
      type: "CREATE",
      fieldName: "assignedTo",
      newValue: authContext.userId,
      content: `Campaign created and assigned to ${authContext.email || authContext.userId}`,
      actor: authContext.userId,
    },
  });

  // 리뷰 해석 캐시 리셋(오너 데이터 경로 ②): 새 캠페인이 유효한 공구 단축링크를 가져오면,
  // 해석 실패(FAILED, 7일 TTL)로 잠긴 딜의 캐시만 풀어 다음 collect-reviews 크론이 즉시
  // 재해석하게 한다. RESOLVED는 유지 — 회차 신설은 잦아서 정상 캐시까지 지우면 실행당
  // 해석 상한(REVIEW_RESOLVE_MAX_PER_RUN)만 낭비한다(명시 수정은 PATCH 라우트가 무조건 리셋).
  if (pickShortLink([input.baseNaverLink])) {
    await tx.dealStoreLink.deleteMany({ where: { dealId: input.dealId, status: "FAILED" } });
  }

  // 차수 및 이름 자동 계산 실행(같은 트랜잭션 — 딜×셀러 조합 전체 재번호).
  await recalculateCampaignRounds(input.dealId, input.sellerId, tx);

  const named = await tx.salesCampaign.findUniqueOrThrow({
    where: { id: updated.id },
    select: { id: true, campaignName: true, roundNumber: true, status: true },
  });
  return named;
}

/**
 * 새 캠페인의 구글 드라이브 폴더 — 커밋 **뒤** fire-and-forget(외부 IO). 드라이브가 연결돼 있을 때만 만든다.
 * 실패는 생성 결과를 바꾸지 않는다(종전 화면 경로와 같다) — 다만 삼키지 않고 로그로 남긴다.
 */
// 폴더 이름은 리팩터 전 규칙을 그대로 지킨다: 호출부가 준 캠페인명, 없으면 「딜 - 셀러 실명」.
// 회차 재계산 뒤의 이름(별칭·N차)을 쓰면 기존 폴더 명명과 달라진다.
export function createCampaignDriveFolder(campaignId: string, campaignName?: string | null): void {
  const prisma = getPrisma();
  Promise.all([
    prisma.storageIntegration.findUnique({ where: { provider: GOOGLE_DRIVE_PROVIDER } }),
    prisma.salesCampaign.findUnique({
      where: { id: campaignId },
      select: { deal: { select: { dealName: true } }, seller: { select: { name: true } } },
    }),
  ])
    .then(async ([driveIntegration, campaign]) => {
      if (driveIntegration?.status !== "CONNECTED" || !driveIntegration.rootFolderId || !campaign) return;
      await googleDriveProvider.createFolderForEntity({
        entityType: "CAMPAIGN",
        entityId: campaignId,
        entityName: campaignName || `${campaign.deal.dealName} - ${campaign.seller.name}`,
        section: "PRODUCT_INTRO",
      });
    })
    .catch((error) => console.error(`[drive] 캠페인 ${campaignId} 폴더 생성 실패:`, error));
}
