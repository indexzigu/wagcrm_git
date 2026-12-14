import { generateCampaignName } from "@/lib/campaign-name";
import { isSqliteDatabaseUrl } from "@/lib/prisma-client";

/**
 * Recalculates roundNumber and campaignName for every campaign of a
 * (dealId, sellerId) pair, ordered by startDate then createdAt.
 *
 * Must run inside the same transaction as the create/update/delete that
 * triggered it — pass the transaction client as `tx`. Shared by
 * campaignService (single create/update) and the bulk creation route.
 */
export async function recalculateCampaignRounds(dealId: string, sellerId: string, tx: any) {
  // Read Committed에서는 동시 트랜잭션의 미커밋 캠페인이 서로 안 보여 두 생성이
  // 같은 차수·캠페인명을 받을 수 있다. (dealId, sellerId)별 advisory lock으로
  // 재계산 구간을 직렬화한다 — 트랜잭션 종료 시 자동 해제되므로 반드시 tx 안에서
  // 호출해야 한다.
  // ⛔ (dealId, sellerId, roundNumber) 유니크는 DEFERRABLE 제약이 아니라 **일반 유니크 인덱스**다
  // (`prisma/migrations/00000000000000_init` — Prisma `@@unique` 는 인덱스로 만들어지고 인덱스는 지연할 수 없다).
  // 즉 커밋 시점이 아니라 **행 하나를 고칠 때마다** 검사된다 — 아래 두 단계 갱신이 그 때문이다.
  // 종전 주석은 지연 제약이라 적었고, 그 믿음대로 한 번에 고치던 코드가 중간 삽입 때 깨졌다(2026-12-14).
  // $executeRaw 사용 — pg_advisory_xact_lock은 void 반환이라 $queryRaw는 역직렬화에 실패한다.
  // SQLite dev runtime에는 advisory lock이 없으므로 건너뛴다(단일 프로세스라 경합 없음).
  if (!isSqliteDatabaseUrl()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${dealId}), hashtext(${sellerId}))`;
  }

  const campaigns = await tx.salesCampaign.findMany({
    where: { dealId, sellerId },
    include: {
      deal: true,
      seller: true,
    },
    orderBy: [
      { startDate: "asc" },
      { createdAt: "asc" },
    ],
  });

  const count = campaigns.length;

  const targets = campaigns.map((campaign: any, i: number) => {
    const newRoundNumber = count > 1 ? i + 1 : null;
    const dealName = campaign.deal?.dealName ?? null;
    const sellerName = campaign.seller?.alias || campaign.seller?.name || null;
    return {
      campaign,
      newRoundNumber,
      newCampaignName: generateCampaignName(dealName, sellerName, newRoundNumber),
    };
  });

  // 1단계 — 회차가 바뀌는 행을 먼저 null 로 비운다. 유니크 인덱스는 행마다 즉시 검사되므로, 앞 회차 사이에
  // 새 회차가 끼면(예: 1·2차 사이) 2차를 3차로 옮기기 **전에** 새 행을 2차로 고치는 순간 충돌한다.
  // NULL 끼리는 Postgres·SQLite 모두 겹침으로 보지 않으므로 비운 칸은 서로 부딪히지 않는다.
  // 회차가 그대로인 행은 이미 제 번호를 갖고 있고, 바뀌는 행의 목표 번호는 그 번호들과 겹치지 않는다(1..n 의 순열).
  const renumbered = targets.filter((t: any) => t.campaign.roundNumber !== t.newRoundNumber);
  for (const t of renumbered) {
    // 이미 비었거나 null 로 갈 행은 2단계에서 바로 적어도 부딪히지 않는다.
    if (t.campaign.roundNumber === null || t.newRoundNumber === null) continue;
    await tx.salesCampaign.update({
      where: { id: t.campaign.id },
      data: { roundNumber: null },
    });
  }

  // 2단계 — 최종 회차·캠페인명.
  for (const t of targets) {
    if (t.campaign.roundNumber !== t.newRoundNumber || t.campaign.campaignName !== t.newCampaignName) {
      await tx.salesCampaign.update({
        where: { id: t.campaign.id },
        data: {
          roundNumber: t.newRoundNumber,
          campaignName: t.newCampaignName,
        },
      });
    }
  }
}
