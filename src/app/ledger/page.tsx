import { connection } from "next/server";

import { LedgerClient } from "@/components/crm/ledger-client";
import { parseLedgerYear } from "@/lib/ledger-year";
import { ledgerRepository } from "@/repositories/ledgerRepository";

/** 비용 장부 — 분류를 저장한 직후 다시 읽는 동적 표면이다(`CRM_DYNAMIC_SURFACES` 등록). */
export default async function LedgerPage({ searchParams }: { searchParams: Promise<{ year?: string | string[] }> }) {
  await connection();
  const { year: raw } = await searchParams;
  const now = new Date();
  const year = parseLedgerYear(typeof raw === "string" ? raw : null, now);
  return <LedgerClient year={year} thisYear={parseLedgerYear(null, now)} rows={await ledgerRepository.listYear(year)} />;
}
