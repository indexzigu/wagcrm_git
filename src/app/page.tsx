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
  const data = await getCashFlowPageData(new Date()).catch((error: unknown) => {
    // 통장 자료를 못 읽어도 홈의 나머지는 보여야 한다.
    console.error("[home] 자금 일정 카드를 읽지 못했습니다", error);
    return null;
  });
  const cash = data && buildHomeCash(data.plan, data.today);
  return <MobileHomeCashCard cash={cash && isOperator ? { ...cash, balance: null } : cash} />;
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
        isAdmin={auth.role === "admin"}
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
