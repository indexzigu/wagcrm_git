import { DashboardHome } from "@/components/crm/dashboard-home";
import { MobileHomeView } from "@/components/mobile/mobile-home-view";
import { MobileHomeCashCard, MobileHomeCashCardSkeleton } from "@/components/mobile/mobile-home-cash-card";
import { getCachedDesktopDashboardData } from "@/lib/cached-crm-data";
import { getCashFlowPageData } from "@/lib/cash-flow-data";
import { buildHomeCash } from "@/lib/cash-flow-plan";
import { headers } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";
import { isMobileUserAgent } from "@/lib/mobile-user-agent";
import { getAuthContext } from "@/lib/auth-context";
import { LandingLogin } from "@/components/auth/landing-login";

/** 자금 일정 화면과 같은 자료로 계산한다. 홈의 나머지가 기다리지 않게 따로 읽는다. */
async function CashCard({ isOperator }: { isOperator: boolean }) {
  await connection();
  const { plan, today } = await getCashFlowPageData(new Date());
  const cash = buildHomeCash(plan, today);
  return <MobileHomeCashCard cash={isOperator ? { ...cash, balance: null } : cash} isOperator={isOperator} />;
}

export default async function Home() {
  const auth = await getAuthContext();

  if (!auth) {
    return <LandingLogin />;
  }

  const headerStore = await headers();
  const isMobileRequest = isMobileUserAgent(headerStore.get("user-agent"));

  if (isMobileRequest) {
    const data = await getCachedDesktopDashboardData();
    return (
      <MobileHomeView
        initialData={data}
        cashCard={
          <Suspense fallback={<MobileHomeCashCardSkeleton />}>
            <CashCard isOperator={auth.role !== "admin"} />
          </Suspense>
        }
      />
    );
  }

  const data = await getCachedDesktopDashboardData();

  return <DashboardHome initialData={data} />;
}
