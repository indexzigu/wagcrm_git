import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { OUTREACH_ATTENTION_LABELS } from "@/lib/outreach-attention";
import type { DesktopDashboardData } from "@/lib/desktop-dashboard";
import { INTEGRITY_ISSUE_WORD } from "@/lib/data-integrity-words";

/**
 * 홈 "리스크 신호" 카드 — 모바일 홈 재구성 안 C (오너 승인 2026-07-15).
 *
 * 판단 지원(P3): 사람이 손봐야 할 명백한 신호만 홈에 띄운다. 이슈가 0건이면
 * 카드 자체를 렌더하지 않는다(P2 Decision-Value — "이상 없음" 장식 카드 금지).
 *
 * 신호 구성:
 * - dataIntegrityIssues(휴먼에러 게이트, src/lib/data-integrity.ts) 유형별 건수
 *   + 심각도순 상위 3건 목록. 색·심각도 위계는 데스크톱 DataIntegrityCard 와 동일
 *   (음수 매출 > 정산 불일치 > 총거래액 미입력).
 * - exceptions(리마인더 지연·승인 대기 = 영업 후속 액션 신호) 전량.
 *   ⛔ **대금** 신호를 이 카드에 추가하지 말 것: 입금 대기는 바로 위 "정산 대기" 카드가
 *   소유하고, 정산 불일치는 위 dataIntegrityIssues 의 SETTLEMENT_INCOMPLETE 가 소유한다
 *   (이중 표기 방지). 종전 desktop-dashboard 의 exceptions.pendingDeposits ·
 *   settlementMismatches 를 여기서 "의도적 제외"로 걸러냈으나, 그 필드들은 멤버 행
 *   플래그로 판정해 그룹 SoT(CampaignGroup 스칼라)를 위반하고 있어 소스에서 제거됐다.
 *   경위는 docs/handoff/group-campaign-dashboard-fold.md.
 *   ⚠️ 그 금지는 **대금(입금·지급) 축 전용**이다 — 「정산 미착수」(SETTLEMENT_NOT_STARTED)는
 *   돈이 아니라 **절차**를 묻는 신호라 dataIntegrityIssues 로 들어온다(오너 확정 2026-08-27,
 *   T-062). 이중 표기가 아닌 이유: 정산 대기 카드의 모집단은 정산 단계 캠페인이고 이쪽은
 *   **아직 정산 단계가 아닌** 캠페인이라 두 집합이 정의상 겹치지 않는다.
 * 색은 상태 토큰(--status-*) 계열만 사용(hex 하드코딩 금지, P8).
 *
 * 이동(설계서 §11 #5 — 3탭 IA 는 그대로, 기존 모바일 화면으로만 잇는다):
 * - 점검 줄 → `/settlement?campaign=<id>` — 휴대폰 정산 화면이 그 캠페인 상세 시트를 연다(정산 단계가
 *   아닌 캠페인도 서버에서 한 건 읽어 연다).
 * - 리마인더 지연 칩 → `/outreach`(모바일 영업 뷰). 영업 화면은 특정 건 주소를 지원하지 않아 목록까지만 간다.
 * - 전환 대기 → `/outreach`. 이 숫자는 영업 태스크의 캠페인 전환 대기이지 결재함(`/approvals`)의 기안이 아니다.
 *   결재함은 홈의 `MobileHomeApprovalsCard` 가 연다.
 * 줄 끝 화살표(›) 같은 「눌러진다」 표시는 리뉴얼 전에 없던 요소라 넣지 않았다 — 오너 확인 대상(2026-10-21 디자인 검토).
 */

type IntegrityIssue = DesktopDashboardData["dataIntegrityIssues"][number];
type DashboardExceptions = DesktopDashboardData["exceptions"];

const INTEGRITY_META: Record<
  IntegrityIssue["type"],
  { chipLabel: string; variant: "status-urgent" | "status-caution" | "outline"; dot: string }
> = {
  // 낱말은 데스크톱 데이터 점검 카드와 같은 표(`data-integrity-words.ts`)에서 온다.
  NEGATIVE_SALES: { chipLabel: INTEGRITY_ISSUE_WORD.NEGATIVE_SALES, variant: "status-urgent", dot: "bg-status-urgent" },
  SETTLEMENT_INCOMPLETE: { chipLabel: INTEGRITY_ISSUE_WORD.SETTLEMENT_INCOMPLETE, variant: "status-caution", dot: "bg-status-caution" },
  // 「반품기간까지 끝났는데 정산을 시작 안 함」(T-062). 데스크톱 데이터 점검 카드와 같은
  // 판정·같은 색을 쓴다 — 판정은 `computeDataIntegrityIssues` 한 곳이므로 두 화면이 갈릴 수 없다.
  SETTLEMENT_NOT_STARTED: { chipLabel: INTEGRITY_ISSUE_WORD.SETTLEMENT_NOT_STARTED, variant: "status-caution", dot: "bg-status-caution" },
  // 최저 심각도(입력 누락)는 데스크톱 정본과 동일하게 뉴트럴 슬레이트로 낮춰 표기
  MISSING_SALES: { chipLabel: INTEGRITY_ISSUE_WORD.MISSING_SALES, variant: "outline", dot: "bg-slate-400" },
};

/** 상위 항목 노출 수 — 얇은 경고 카드 유지(전량 나열 금지) */
const MAX_ITEMS = 3;

export function MobileHomeRiskCard({
  issues,
  exceptions,
}: {
  issues: IntegrityIssue[];
  exceptions: DashboardExceptions;
}) {
  const outreachSignals = [
    { key: "overdueReminders", label: "리마인더 지연", count: exceptions.overdueReminders, variant: "status-caution" as const, href: "/outreach" },
    { key: "pendingApprovals", label: OUTREACH_ATTENTION_LABELS.PENDING_APPROVAL, count: exceptions.pendingApprovals, variant: "status-pending" as const, href: "/outreach" },
  ].filter((signal) => signal.count > 0);

  const totalCount = issues.length + outreachSignals.reduce((sum, s) => sum + s.count, 0);
  if (totalCount === 0) return null;

  // 유형별 건수 (issues 는 이미 심각도순 정렬 — computeDataIntegrityIssues 계약)
  const integrityChips: {
    key: string;
    label: string;
    count: number;
    variant: "status-urgent" | "status-caution" | "status-pending" | "outline";
    href?: string;
  }[] = [];
  for (const issue of issues) {
    const meta = INTEGRITY_META[issue.type];
    const existing = integrityChips.find((chip) => chip.key === issue.type);
    if (existing) existing.count += 1;
    else integrityChips.push({ key: issue.type, label: meta.chipLabel, count: 1, variant: meta.variant });
  }

  const chips = [
    ...integrityChips,
    ...outreachSignals.map((s) => ({ key: s.key, label: s.label, count: s.count, variant: s.variant, href: s.href })),
  ];

  return (
    <Card className="border-black/5 bg-white shadow-soft-sm p-0">
      <CardContent className="px-4 py-4">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <AlertTriangle className="size-4 shrink-0 text-status-caution" />
          <p className="text-sm font-semibold tracking-tight text-[var(--primary)]">리스크 신호</p>
          <Badge variant="status-caution" className="ml-auto tabular-nums">
            {totalCount}건
          </Badge>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {chips.map((chip) =>
            chip.href ? (
              // 칩은 작아서 눌리는 자리를 위아래로 넓힌다(보이는 모양은 그대로, 터치 하한 44px). 프레스는 ④ 투명도.
              // `overflow-visible` 은 Badge 기본 `overflow-hidden` 이 넓힌 자리(::after)를 잘라내지 않게 덮는다.
              <Badge key={chip.key} variant={chip.variant} asChild className="tabular-nums">
                <Link
                  href={chip.href}
                  aria-label={`${chip.label} ${chip.count}건 영업 화면에서 보기`}
                  className="relative overflow-visible transition-opacity duration-150 after:absolute after:-inset-x-1 after:-inset-y-3 active:opacity-60"
                >
                  {chip.label} {chip.count}
                </Link>
              </Badge>
            ) : (
              <Badge key={chip.key} variant={chip.variant} className="tabular-nums">
                {chip.label} {chip.count}
              </Badge>
            ),
          )}
        </div>

        {issues.length > 0 && (
          <ul className="mt-2">
            {issues.slice(0, MAX_ITEMS).map((issue, i) => {
              const meta = INTEGRITY_META[issue.type];
              return (
                <li
                  key={`${issue.campaignId}-${issue.type}-${i}`}
                  className="border-b border-slate-100 last:border-0"
                >
                  {/* 줄 전체가 링크 — 카드 안 보조 목록이라 머리·칩 줄과 같은 카드 여백(16px)에 맞춘다(행 여백 계약 예외).
                      하이라이트가 카드 끝까지 닿게 여백만큼 바깥으로 넓힌다. 이름은 aria-label 로 고정해 색만 다른
                      점·흐린 라벨이 「무엇을 여는지」를 흐리지 않게 한다.
                      누름은 ① 회색 하이라이트 — 카드 끝까지 닿는 전폭 줄이고 바탕이 불투명 흰 카드라 덮을 수 있다(P8 프레스 표 ①,
                      설계서 §5.4). ③ slate-50/70 은 흰 카드 위에서 거의 보이지 않는다. */}
                  <Link
                    href={`/settlement?campaign=${encodeURIComponent(issue.campaignId)}`}
                    aria-label={`${issue.campaignName} ${issue.label} 열기`}
                    className="-mx-4 flex min-h-11 items-center gap-3 px-4 transition-colors duration-150 active:bg-black/[0.06]"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className={`size-2 shrink-0 rounded-full ${meta.dot}`} aria-hidden="true" />
                      <span className="truncate text-[13px] font-medium text-slate-800" title={issue.campaignName}>
                        {issue.campaignName}
                      </span>
                    </div>
                    {/* 데스크톱 자매 카드와 같은 규약 — 라벨도 이름과 같이 줄어든다.
                        ⛔ `shrink-0` 으로 되돌리지 말 것: 긴 라벨이 자기 폭을 다 가져가면
                        **어느 캠페인인지가 대신 잘린다**(실측 근거는 `data-integrity-card` 주석). */}
                    <span
                      className="ml-auto min-w-0 truncate text-[11px] text-muted-foreground"
                      title={issue.label}
                    >
                      {issue.label}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {issues.length > MAX_ITEMS && (
          <p className="mt-1.5 text-center text-[11px] text-muted-foreground">
            + {issues.length - MAX_ITEMS}건 더: 데스크톱 대시보드에서 확인
          </p>
        )}
      </CardContent>
    </Card>
  );
}
