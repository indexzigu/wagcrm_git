"use client";

import Link from "next/link";
import { ChevronRightIcon } from "lucide-react";

import { PHONE_FOCUS, PRESS } from "./mobile-cash-flow-parts";
import { useApprovalInbox } from "@/hooks/useApprovalInbox";
import { cn } from "@/lib/utils";

/** 홈에서 휴대폰 결재함으로 가는 줄. 결재함은 관리자 전용이라 홈이 관리자에게만 그린다. */
export function MobileHomeApprovalsCard() {
  const { count, isSuccess, isError } = useApprovalInbox("PENDING_APPROVAL");
  // 첫 조회가 끝나기 전과 실패했을 때의 0을 「없음」으로 적지 않는다.
  const unknown = count === 0 && (!isSuccess || isError);
  return (
    <Link
      href="/approvals"
      className={cn("flex h-[52px] items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 shadow-soft-sm", PRESS, PHONE_FOCUS)}
    >
      <strong className="text-[15px] font-bold text-primary">결재함</strong>
      <span className="flex items-center gap-1.5 text-[13px] text-slate-600">
        {!unknown && (count > 0 ? <>승인대기<strong className="text-[15px] tabular-nums text-foreground">{count}건</strong></> : "승인대기 없음")}
        <ChevronRightIcon aria-hidden className="size-4 text-muted-foreground" />
      </span>
    </Link>
  );
}
