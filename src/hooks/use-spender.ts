"use client";

import { useOptimistic, useTransition } from "react";
import { useRouter } from "next/navigation";

import type { LedgerItem } from "@/lib/cash-flow-data";
import { spenderOf, type Spender } from "@/lib/ledger-book";
import { patchLedger } from "@/lib/ledger-client";

/** 카드 사용자 고르기. 저장을 기다리지 않고 먼저 보여 준다. `null` 은 고른 것을 지운다. */
export function useSpender(item: LedgerItem) {
  const router = useRouter();
  const [saving, startSave] = useTransition();
  const [spentBy, showSpender] = useOptimistic(item.spentBy);
  const pick = (next: Spender | null) =>
    startSave(async () => {
      showSpender(next ?? spenderOf({ ...item, spentBy: null }));
      await patchLedger("/api/ledger/spender", { id: item.id, spentBy: next });
      startSave(() => router.refresh());
    });
  return { spentBy, saving, pick };
}
