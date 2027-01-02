import type { DesktopDashboardData } from "@/lib/desktop-dashboard";
import { DASHBOARD_SCOPE_CAPTION, DASHBOARD_YTD_SCOPE_CAPTION } from "@/lib/dashboard-scope";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { formatCurrency } from "@/lib/format";
import {
  GOAL_BAND_FILL_ON_NAVY,
  GOAL_BAND_TEXT_ON_NAVY,
  GOAL_BAND_TEXT_UNSET_ON_NAVY,
  goalBarWidth,
  resolveGoalBand,
} from "@/lib/goal-band";
import { cn } from "@/lib/utils";
import { MobileHomeApprovalsCard } from "./mobile-home-approvals-card";
import { MobileHomePulseCard } from "./mobile-home-pulse-card";
import { MobileHomeRiskCard } from "./mobile-home-risk-card";
import { MobileTopBar } from "./mobile-top-bar";

function rate(actual: number, target: number | null | undefined): number | null {
  if (target == null || target <= 0) return null;
  return Math.round((actual / target) * 1000) / 10;
}

function monthLabel(monthKey: string) {
  const m = parseInt(monthKey.slice(5, 7), 10);
  return `${m}월`;
}

export function MobileHomeView({
  initialData,
  cashCard,
  isAdmin,
}: {
  initialData: DesktopDashboardData;
  /** 자금 일정 카드 — 통장 자료를 따로 읽으므로 페이지가 넣어 준다 */
  cashCard: React.ReactNode;
  /** 결재함은 관리자 전용이다 */
  isAdmin: boolean;
}) {
  const currentMonthKey = initialData.selectedMonth;
  const monthRate = rate(initialData.goals.monthActual, initialData.goals.monthTarget);
  const annualRate = rate(initialData.goals.ytdActual, initialData.goals.annualTarget);
  // 달성률 색은 밴드에서 한 번 산출해 숫자와 진행바가 함께 탄다(규칙 SSOT: lib/goal-band).
  // 이전에는 값과 무관하게 항상 골드였다 — 61%도 119%도 같은 색이라 색이 정보가 아니었다.
  const annualBand = resolveGoalBand(annualRate);
  const monthBand = resolveGoalBand(monthRate);

  return (
    <div className="min-h-[calc(100dvh+1px)] bg-slate-50 pb-[calc(env(safe-area-inset-bottom)+6rem)]">
      {/* 매출 목표는 머리 면 위에 바로 놓는다. 같은 색 카드를 한 겹 더 두지 않는다. */}
      <MobileTopBar title="홈">
        <div className="space-y-6 px-6 pb-6 pt-3">
          {[
            { title: "연간 누적", actual: initialData.goals.ytdActual, target: initialData.goals.annualTarget, rate: annualRate, band: annualBand, scope: DASHBOARD_YTD_SCOPE_CAPTION },
            { title: `이번 달 거래액 (${monthLabel(currentMonthKey)})`, actual: initialData.goals.monthActual, target: initialData.goals.monthTarget, rate: monthRate, band: monthBand, scope: DASHBOARD_SCOPE_CAPTION },
          ].map((goal) => (
            <section key={goal.title}>
              <h2 className="text-sm text-white/75">{goal.title}</h2>
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-[26px] font-bold leading-9 tabular-nums tracking-tight">
                  ₩<AnimatedNumber value={goal.actual} format="currency" />
                </p>
                <p className={cn("text-xl font-bold tabular-nums", goal.band ? GOAL_BAND_TEXT_ON_NAVY[goal.band] : GOAL_BAND_TEXT_UNSET_ON_NAVY)}>
                  {goal.rate == null ? "미설정" : <AnimatedNumber value={goal.rate} format="percent" decimalPlaces={1} fallback="미설정" />}
                </p>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div
                  className={cn("h-full rounded-full animate-grow-x", goal.band && GOAL_BAND_FILL_ON_NAVY[goal.band])}
                  style={{ width: `${goalBarWidth(goal.rate)}%` }}
                />
              </div>
              <div className="mt-2 flex flex-wrap justify-between gap-x-3 text-xs text-white/75">
                <span>{goal.scope}</span>
                <span className="tabular-nums">목표 {goal.target == null ? "미설정" : `₩${formatCurrency(goal.target)}`}</span>
              </div>
            </section>
          ))}
        </div>
      </MobileTopBar>
      <main className="space-y-3 px-5 pt-4">
        {/* 오늘의 펄스 — 오늘 매출·주문 + 캠페인별 상위 3건 (안 C 신규, 오너 승인 2026-07-15) */}
        <MobileHomePulseCard />

        {/* 자금 일정 — 종전 「정산대기」 카드 자리(오너 확정 2026-12-27) */}
        {cashCard}

        {/* 결재함 — 봇·자동화가 올린 기안. 사이드바가 없는 휴대폰에서 목록으로 가는 길이다(오너 승인 2027-01-02) */}
        {isAdmin && <MobileHomeApprovalsCard />}

        {/* 리스크 신호 — 정합성 오류·후속 액션 신호, 0건이면 미렌더 (안 C 신규).
            구 "최근 90일 영업 전환" 퍼널 카드는 안 C 에서 제거 — 영업 퍼널은
            데스크톱 대시보드·영업 관리 화면이 소유(P3: 모바일은 데스크톱 패리티 아님). */}
        <MobileHomeRiskCard
          issues={initialData.dataIntegrityIssues}
          exceptions={initialData.exceptions}
        />
      </main>
    </div>
  );
}
