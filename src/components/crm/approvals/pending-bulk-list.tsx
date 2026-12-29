"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { BulkApproveResponse } from "@/lib/action-proposal-bulk";
import type { ApprovalInboxItem } from "./approval-cards";
import type { BulkApproveFn } from "./approval-hub-types";
import { cn } from "@/lib/utils";
import { GROUP_APPROVE_CLASS, PendingRow } from "./pending-row";
import { canApproveInGroup, groupProposals, proposalActionLabel } from "./proposal-line";
import { EmptyState, LoadErrorState, LoadMoreButton } from "./hub-states";
import type { ApproveOptions } from "@/hooks/useProposalActions";

/**
 * 결재함 대기 탭 — 같은 종류끼리 묶은 목록. 가벼운 묶음은 한 번에 승인한다(오너 승인 시안 2026-12-30).
 *
 * 돈이 오가거나 금액이 바뀌는 기안은 묶음 승인에 넣지 않는다(`canApproveInGroup`) — 한 건씩 보고 누른다.
 *
 * 이 화면이 돕는 판단: 봇이 하루 동안 올린 쓰기 기안을 운영자가 **하루 한 번 훑고 한 번에
 * 승인**한다(쓰기는 자동 실행하지 않는다 — 승인이 유일한 실행 경로다). 그래서 확인 창은
 * 「몇 건」이 아니라 **무엇이 몇 건**(메모 추가 3건, 거래처 등록 1건)을 보여 준다 — 종류를
 * 보고 나서야 「이걸 다 눌러도 되나」를 판단할 수 있다.
 *
 * 흐름은 확인 창 하나 안에서 세 단계로 이어진다: 확인 → 진행 → 결과. 진행 중에는 창이
 * 닫히지 않는다(화면 뒤의 단건 버튼도 그동안 눌리지 않는다 — 같은 기안을 두 경로로 누르는
 * 일은 서버 CAS 가 막지만, 결과 요약이 실제와 어긋나는 것을 화면에서도 막는다).
 *
 * 성공 토스트를 따로 띄우지 않는다 — 결과 요약이 이 액션의 유일한 피드백이다(P2 Toast
 * Ownership).
 */

type Phase =
  | { kind: "idle" }
  | { kind: "confirm"; items: ApprovalInboxItem[] }
  | { kind: "running"; items: ApprovalInboxItem[]; done: number }
  | { kind: "done"; items: ApprovalInboxItem[]; response: BulkApproveResponse | null; error: string | null };

/** 확인 창의 「무엇이 몇 건」 — 많은 순, 같으면 라벨 순. */
export function summarizeByAction(items: readonly ApprovalInboxItem[]): Array<{ label: string; count: number }> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const label = proposalActionLabel(item);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "ko"));
}

function ResultList({
  title,
  rows,
}: {
  title: string;
  rows: Array<{ id: string; label: string; reason: string }>;
}) {
  if (rows.length === 0) return null;
  return (
    <div className="space-y-1">
      {/* 창 안 섹션 제목 — 폼·다이얼로그 타이포 사다리의 「섹션 제목」 단(P8). */}
      <p className="text-sm font-semibold text-foreground">{title}</p>
      <ul className="space-y-1">
        {rows.map((row) => (
          <li key={row.id} className="text-xs">
            <span className="text-foreground">{row.label}</span>
            <span className="text-muted-foreground"> · {row.reason}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function BulkResultSummary({
  items,
  response,
  error,
  onNavigate,
}: {
  items: readonly ApprovalInboxItem[];
  response: BulkApproveResponse | null;
  error: string | null;
  onNavigate: () => void;
}) {
  if (!response) {
    return (
      <p role="alert" className="text-sm text-status-urgent-text">
        {error ?? "일괄 승인을 마치지 못했습니다."} 목록에서 각 기안의 상태를 확인해 주세요.
      </p>
    );
  }
  const titleById = new Map(items.map((item) => [item.id, item.title]));
  const rowsOf = (outcome: "failed" | "skipped") =>
    response.results
      .filter((result) => result.outcome === outcome)
      .map((result) => ({
        id: result.id,
        label: titleById.get(result.id) ?? result.id,
        reason: result.error ?? "사유 없음",
      }));
  const failedRows = rowsOf("failed");
  const skippedRows = rowsOf("skipped");
  // 실행은 됐지만 후속 처리(캐시·캘린더)가 어긋난 건 — 실패가 아니므로 따로 알린다.
  const warningRows = response.results
    .filter((result) => result.outcome === "executed" && result.error)
    .map((result) => ({
      id: result.id,
      label: titleById.get(result.id) ?? result.id,
      reason: result.error as string,
    }));
  const { executed, failed, skipped } = response.counts;

  return (
    <div className="space-y-3">
      <p role="status" className="text-sm text-foreground">
        승인·실행 <span className="font-semibold tabular-nums">{executed}</span>건 · 실패{" "}
        <span className={failed > 0 ? "font-semibold tabular-nums text-status-urgent-text" : "tabular-nums"}>
          {failed}
        </span>
        건 · 건너뜀 <span className="tabular-nums">{skipped}</span>건
      </p>
      {/* 사유 목록은 한 스크롤 영역에 모은다 — 목록마다 높이 상한을 따로 두면 창 높이가
          건수 조합마다 들쭉날쭉해진다(P8 Layout Stability). */}
      {failedRows.length + skippedRows.length + warningRows.length > 0 && (
        <div className="max-h-64 space-y-3 overflow-y-auto [scrollbar-gutter:stable]">
          <ResultList title="실패" rows={failedRows} />
          <ResultList title="건너뜀" rows={skippedRows} />
          <ResultList title="승인·실행됨 · 확인 필요" rows={warningRows} />
        </div>
      )}
      {failed > 0 && (
        <p className="text-xs text-muted-foreground">
          실패한 기안은{" "}
          <Link
            href="/approvals?tab=failed"
            onClick={onNavigate}
            className="text-foreground underline focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            실패 탭
          </Link>
          에서 다시 시도할 수 있습니다.
        </p>
      )}
    </div>
  );
}

function BulkApproveDialog({
  phase,
  onCancel,
  onConfirm,
  onClose,
}: {
  phase: Phase;
  onCancel: () => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const open = phase.kind !== "idle";
  const running = phase.kind === "running";
  const items = phase.kind === "idle" ? [] : phase.items;

  // 단계가 바뀌면 누른 버튼이 사라진다 — 초점을 새 단계의 기준점으로 옮긴다. `autoFocus` 가
  // 아니라 effect 인 이유: 포커스 트랩(radix FocusScope)이 사라진 초점을 창 루트로 돌리는
  // 처리가 커밋 직후 마이크로태스크에서 돌아 `autoFocus` 를 덮어쓴다(테스트로 확인).
  const progressRef = React.useRef<HTMLDivElement>(null);
  const closeRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (phase.kind === "running") progressRef.current?.focus();
    if (phase.kind === "done") closeRef.current?.focus();
  }, [phase.kind]);

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        // 진행 중에는 닫지 않는다(Esc·바깥 클릭 무시) — 요청은 이미 나갔다.
        if (next || running) return;
        if (phase.kind === "done") onClose();
        else onCancel();
      }}
    >
      <AlertDialogContent
        className="data-[size=default]:sm:max-w-md"
        onEscapeKeyDown={(event) => {
          if (running) event.preventDefault();
        }}
      >
        {phase.kind === "confirm" && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>기안 {items.length}건 승인</AlertDialogTitle>
              <AlertDialogDescription>
                승인하면 바로 실행되어 CRM 데이터가 바뀝니다. 목록에 보이는 순서대로 한 건씩 실행합니다.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <ul aria-label="승인할 기안 종류" className="space-y-1 text-sm">
              {summarizeByAction(items).map((row) => (
                <li key={row.label} className="flex items-baseline justify-between gap-3">
                  <span className="text-foreground">{row.label}</span>
                  <span className="tabular-nums text-muted-foreground">{row.count}건</span>
                </li>
              ))}
            </ul>
            <AlertDialogFooter>
              <AlertDialogCancel>취소</AlertDialogCancel>
              <AlertDialogAction
                onClick={(event) => {
                  event.preventDefault();
                  onConfirm();
                }}
              >
                {items.length}건 승인
              </AlertDialogAction>
            </AlertDialogFooter>
          </>
        )}

        {phase.kind === "running" && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>승인하는 중</AlertDialogTitle>
              <AlertDialogDescription>
                끝날 때까지 이 탭을 닫거나 새로고침하지 마세요. 한 건이 실패해도 나머지는 계속 처리합니다.
              </AlertDialogDescription>
            </AlertDialogHeader>
            {/* 누른 「N건 승인」 버튼이 이 단계에서 사라지므로 초점을 여기로 옮긴다(위 effect). */}
            <div ref={progressRef} tabIndex={-1} className="space-y-1.5 focus:outline-none">
              <div
                role="progressbar"
                aria-label="일괄 승인 진행"
                aria-valuemin={0}
                aria-valuemax={items.length}
                aria-valuenow={phase.done}
                aria-valuetext={`${items.length}건 중 ${phase.done}건 처리`}
                className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full bg-primary motion-safe:transition-[width] motion-safe:duration-150"
                  style={{ width: `${items.length === 0 ? 0 : (phase.done / items.length) * 100}%` }}
                />
              </div>
              <p className="text-xs tabular-nums text-muted-foreground">
                {items.length}건 중 {phase.done}건 처리
              </p>
            </div>
          </>
        )}

        {phase.kind === "done" && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>일괄 승인 결과</AlertDialogTitle>
              {phase.response && (
                <AlertDialogDescription>승인·실행된 기안과 실패한 기안은 대기 목록에서 빠집니다.</AlertDialogDescription>
              )}
            </AlertDialogHeader>
            <BulkResultSummary
              items={phase.items}
              response={phase.response}
              error={phase.error}
              onNavigate={onClose}
            />
            <AlertDialogFooter>
              <AlertDialogAction ref={closeRef} onClick={onClose}>
                닫기
              </AlertDialogAction>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function PendingBulkList({
  items,
  approve,
  reject,
  approveMany,
  hasMore,
  loadMore,
  isLoadingMore,
  isError,
  onRetry,
  emptyMessage,
}: {
  items: ApprovalInboxItem[];
  approve: (id: string, options?: ApproveOptions) => Promise<unknown>;
  reject: (id: string) => Promise<unknown>;
  approveMany: BulkApproveFn;
  hasMore: boolean;
  loadMore: () => unknown;
  isLoadingMore: boolean;
  isError: boolean;
  onRetry: () => void;
  emptyMessage: string;
}) {
  const [phase, setPhase] = React.useState<Phase>({ kind: "idle" });
  const groups = React.useMemo(() => groupProposals(items), [items]);

  // 계산서 값을 함께 저장하기로 한 거래처 등록 기안 — 묶음 승인은 보강 값을 싣지 않으므로 빼야 「승인은 됐는데
  // 대표자·주소가 빠진」 거래처가 조용히 생기지 않는다(교차 검토 2026-10-15).
  const [enrichedIds, setEnrichedIds] = React.useState<ReadonlySet<string>>(() => new Set());
  const handleEnrichedChange = React.useCallback((id: string, enriched: boolean) => {
    setEnrichedIds((prev) => {
      if (prev.has(id) === enriched) return prev;
      const next = new Set(prev);
      if (enriched) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const handleConfirm = async () => {
    if (phase.kind !== "confirm") return;
    // 화면에 보이는 순서대로 실행한다.
    const batch = phase.items;
    setPhase({ kind: "running", items: batch, done: 0 });
    try {
      const response = await approveMany(
        batch.map((item) => item.id),
        {
          onProgress: (done) => setPhase({ kind: "running", items: batch, done }),
        }
      );
      setPhase({ kind: "done", items: batch, response, error: null });
    } catch (err) {
      setPhase({
        kind: "done",
        items: batch,
        response: null,
        error: err instanceof Error ? err.message : "일괄 승인 중 오류가 발생했습니다.",
      });
    }
  };

  // 진행 중에 탭을 닫거나 새로고침하면 남은 묶음이 안 나간다 — 브라우저 확인 창으로 한 번 막는다.
  const running = phase.kind === "running";
  React.useEffect(() => {
    if (!running) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [running]);

  const handleClose = () => setPhase({ kind: "idle" });

  // ⚠️ 빈 목록·오류 화면도 이 컴포넌트 **안에서** 그린다. 승인이 끝나 고른 기안이 전부 대기에서
  // 빠지면 목록이 비는데, 그때 상위가 빈 화면으로 갈아끼우면 결과 창까지 함께 사라진다(창 상태가
  // 이 컴포넌트에 있다). 그래서 창은 어떤 본문을 그리든 늘 붙어 있다.
  let body: React.ReactNode;
  if (isError) {
    body = <LoadErrorState onRetry={onRetry} />;
  } else if (items.length === 0) {
    body = <EmptyState message={emptyMessage} />;
  } else {
    body = (
      <>
        {groups.map((group) => {
          const batch = group.items.filter((item) => canApproveInGroup(item) && !enrichedIds.has(item.id));
          const headingId = `proposal-group-${group.key || "unknown"}`;
          return (
            <section key={group.key} aria-labelledby={headingId}>
              <div className="flex h-10 items-center justify-between gap-3 border-b border-border bg-muted/60 px-5">
                <h2 id={headingId} className="text-xs font-semibold text-foreground">
                  {group.label}
                  <span className="ml-2 font-medium tabular-nums text-muted-foreground">{group.items.length}</span>
                </h2>
                {batch.length > 1 && (
                  // mr-8 = 펼침 화살표 칸(16px)과 간격(16px) — 줄의 승인 버튼과 오른쪽 끝을 맞춘다.
                  <Button
                    size="sm"
                    variant="outline"
                    className={cn(GROUP_APPROVE_CLASS, "mr-8 bg-card tabular-nums")}
                    title={
                      batch.length < group.items.length
                        ? "금액이 바뀌거나 계산서 값을 함께 저장하는 기안은 한 건씩 승인합니다"
                        : undefined
                    }
                    onClick={() => setPhase({ kind: "confirm", items: batch })}
                  >
                    {batch.length}건 {batch.length === group.items.length ? "모두 " : ""}승인
                  </Button>
                )}
              </div>
              <ul className="border-b border-border">
                {group.items.map((item) => (
                  <PendingRow
                    key={item.id}
                    item={item}
                    onApprove={approve}
                    onReject={reject}
                    onEnrichedChange={handleEnrichedChange}
                  />
                ))}
              </ul>
            </section>
          );
        })}
        {hasMore && (
          <div className="pb-4 pt-2">
            <LoadMoreButton onClick={() => loadMore()} disabled={isLoadingMore} />
          </div>
        )}
      </>
    );
  }

  return (
    <div className="flex flex-col">
      {body}

      <BulkApproveDialog
        phase={phase}
        onCancel={() => setPhase({ kind: "idle" })}
        onConfirm={() => void handleConfirm()}
        onClose={handleClose}
      />
    </div>
  );
}
