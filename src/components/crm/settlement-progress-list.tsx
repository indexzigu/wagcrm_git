"use client";

import Link from "next/link";
import { CheckCircle2, Circle, ListChecks } from "lucide-react";
import { getSettlementProgress, type SettlementProgressInput } from "@/lib/settlement-progress";

/**
 * 캠페인 상세 패널의 「정산처리」 목록 — 판매 관리에서 연 정산진행 캠페인에 수동 체크리스트 대신 보인다
 * (오너 요청 2026-12-09, 근거 `settlement-progress.ts` doc).
 *
 * 읽기 전용이다. 기록은 정산 관리의 「정산 및 회계 일정」 칸이 맡고, 그 칸이 있는 정산 관리 패널에는
 * 같은 정보가 두 번 보이지 않게 이 목록을 두지 않는다.
 * 완료/미완료는 색이 아니라 아이콘 모양 + 화면리더 낱말로 구분한다(WCAG 1.4.1).
 */
export function SettlementProgressList({ campaign }: { campaign: SettlementProgressInput }) {
  const progress = getSettlementProgress(campaign);
  if (progress.totalCount === 0) return null;

  return (
    <section
      aria-labelledby="settlement-progress-list-title"
      className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-soft-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="settlement-progress-list-title" className="flex items-center text-sm font-semibold text-foreground">
            <ListChecks className="mr-2 size-4 text-muted-foreground" aria-hidden="true" />
            정산처리
          </h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            <Link href="/settlement" className="font-medium text-foreground underline underline-offset-2">
              정산 관리
            </Link>
            에 계산서 날짜와 입금·지급 완료를 기록하면 자동으로 채워집니다.
          </p>
        </div>
        <div className="shrink-0 text-xs font-medium text-foreground">
          {progress.doneCount}/{progress.totalCount} 완료
        </div>
      </div>
      <ul>
        {progress.steps.map((step) => (
          <li key={step.key} className="flex items-center gap-2 py-1">
            {step.done ? (
              <CheckCircle2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            ) : (
              <Circle className="size-4 shrink-0 text-slate-500" aria-hidden="true" />
            )}
            <span className={step.done ? "text-xs text-muted-foreground" : "text-xs text-foreground"}>
              {step.label}
            </span>
            <span className="sr-only">{step.done ? "완료" : "미완료"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
