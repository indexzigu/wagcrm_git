import { useQuery } from "@tanstack/react-query";
import { useUserRole } from "@/hooks/use-user-role";
import { queryKeys } from "@/lib/query-keys";
import type { LedgerFeedStall } from "@/lib/today-work";

async function fetchSheetFeedStall(): Promise<LedgerFeedStall | null> {
  const res = await fetch("/api/ledger/sheet-feed");
  if (!res.ok) throw new Error("시트 연동 상태를 불러오지 못했습니다.");
  const body = await res.json();
  // 봉투가 어긋나면 「정상」으로 위장하지 않는다.
  if (!body || !("stall" in body)) throw new Error("시트 연동 상태 응답 형식이 맞지 않습니다.");
  return body.stall;
}

/** 홈 「오늘 처리할 일」의 시트 연동 끊김 줄 원천. 하루 한 번 오는 일이라 자주 묻지 않는다. */
export function useLedgerSheetFeedStall() {
  const enabled = useUserRole() === "admin";
  return useQuery({
    enabled,
    queryKey: queryKeys.ledgerSheetFeed(),
    queryFn: fetchSheetFeedStall,
    staleTime: 5 * 60 * 1000,
    refetchInterval: 30 * 60 * 1000,
  });
}
