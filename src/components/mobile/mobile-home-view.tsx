import type { ReactNode } from "react";
import Link from "next/link";
import { ClipboardCheckIcon, MessageCircleIcon, UsersIcon, WalletIcon } from "lucide-react";

import { PHONE_FOCUS } from "./mobile-cash-flow-parts";
import { MobileHomeSalesCard, MobileHomeTopCampaigns } from "./mobile-home-pulse-card";
import { MobileHomeTasksCard } from "./mobile-home-tasks-card";
import { MobileTopBar } from "./mobile-top-bar";
import type { DesktopDashboardData } from "@/lib/desktop-dashboard";
import { cn } from "@/lib/utils";

/** 아래 탭에 없는 화면으로 가는 길 */
const SHORTCUTS = [
  { href: "/cash-flow", label: "자금 일정", icon: WalletIcon, adminOnly: false },
  { href: "/approvals", label: "결재함", icon: ClipboardCheckIcon, adminOnly: true },
  { href: "/sellers", label: "셀러", icon: UsersIcon, adminOnly: false },
  { href: "/outreach", label: "영업 확인", icon: MessageCircleIcon, adminOnly: false },
];

/** 휴대폰 홈. 오늘 판매, 바로가기, 잘 팔리는 공구, 확인할 일, 곧 오갈 돈 순서다(오너가 고른 시안, 2027-01-02). */
export function MobileHomeView({
  initialData,
  cashCard,
  isAdmin,
}: {
  initialData: DesktopDashboardData;
  /** 「곧 오갈 돈」. 통장 자료를 따로 읽으므로 페이지가 넣어 준다 */
  cashCard: ReactNode;
  /** 결재함은 관리자 전용이다 */
  isAdmin: boolean;
}) {
  const { goals } = initialData;
  return (
    <div className="min-h-[calc(100dvh+1px)] bg-white pb-[calc(env(safe-area-inset-bottom)+6rem)]">
      <MobileTopBar title="홈" />
      <main className="space-y-6 px-5 pt-1.5">
        <div className="space-y-4">
          <MobileHomeSalesCard
            goals={[
              { label: "이번 달", actual: goals.monthActual, target: goals.monthTarget },
              { label: "올해", actual: goals.ytdActual, target: goals.annualTarget },
            ]}
          />
          <nav aria-label="바로가기" className="flex">
            {SHORTCUTS.filter((item) => isAdmin || !item.adminOnly).map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                className={cn("flex min-h-14 flex-1 flex-col items-center justify-center gap-1.5 rounded-xl text-[13px] font-medium text-slate-800 transition-opacity duration-150 active:opacity-60", PHONE_FOCUS)}
              >
                <Icon aria-hidden className="size-6" strokeWidth={1.8} />
                {label}
              </Link>
            ))}
          </nav>
        </div>
        <MobileHomeTopCampaigns />
        <MobileHomeTasksCard issues={initialData.dataIntegrityIssues} exceptions={initialData.exceptions} isAdmin={isAdmin} />
        {cashCard}
      </main>
    </div>
  );
}
