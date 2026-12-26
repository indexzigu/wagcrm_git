import { connection } from "next/server";

import { CashFlowClient } from "@/components/crm/cash-flow-client";
import { getCashFlowPageData } from "@/lib/cash-flow-data";

/** 자금 일정 — 오늘 날짜로 판정하는 동적 표면이다(`CRM_DYNAMIC_SURFACES` 등록). */
export default async function CashFlowPage() {
  await connection();
  return <CashFlowClient data={await getCashFlowPageData(new Date())} />;
}
