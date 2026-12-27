import { headers } from "next/headers";
import { connection } from "next/server";

import { CashFlowClient } from "@/components/crm/cash-flow-client";
import { MobileCashFlowView } from "@/components/mobile/mobile-cash-flow-view";
import { getAuthContext } from "@/lib/auth-context";
import { getCashFlowPageData, toOperatorView } from "@/lib/cash-flow-data";
import { isMobileUserAgent } from "@/lib/mobile-user-agent";

type Search = { tab?: string | string[]; month?: string | string[] };

/** 자금 일정(지급일정·거래내역) — 오늘 날짜로 판정하는 동적 표면이다(`CRM_DYNAMIC_SURFACES` 등록). */
export default async function CashFlowPage({ searchParams }: { searchParams: Promise<Search> }) {
  await connection();
  const [{ tab, month }, auth, requestHeaders] = await Promise.all([searchParams, getAuthContext(), headers()]);
  const data = await getCashFlowPageData(new Date(), typeof month === "string" ? month : null);
  const View = isMobileUserAgent(requestHeaders.get("user-agent")) ? MobileCashFlowView : CashFlowClient;
  return (
    <View
      data={auth?.role === "admin" ? data : toOperatorView(data)}
      initialTab={tab === "transactions" ? "transactions" : "schedule"}
    />
  );
}
