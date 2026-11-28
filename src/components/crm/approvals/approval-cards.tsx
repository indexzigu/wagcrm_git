"use client";

import * as React from "react";
import Link from "next/link";
import { CheckCheckIcon, Loader2Icon, MessageSquareIcon, ShieldCheckIcon, ZapIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ENTITY_TYPE_LABELS, actionHasNoTargetYet } from "./entity-type-labels";
import { RejectConfirmButton } from "./reject-confirm-button";
import { CloseFailedButton } from "./close-failed-button";
import { AlreadyAppliedBadge } from "./already-applied-badge";
import { ProposalPayloadPreview, previewShowsChangeValues } from "./proposal-payload-preview";
import { SourceBadge } from "./source-badge";
import { formatShortDateTime } from "./format-time";
import { PartnerInvoiceEnrichment } from "./partner-invoice-enrichment";
import type { PartnerEnrichment } from "@/lib/agent/partner-enrichment";
import type { ProposalArgLabels } from "@/lib/agent/resolve-entity-label";
import type { ApproveOptions } from "@/hooks/useProposalActions";
import { displayLabel } from "@/lib/display-label";
import { AGENT_MAPPING_APPLY_ACTOR, SLACK_OWNER_APPROVAL_ACTOR } from "@/lib/agent-internal/actors";

/** /api/action-proposals GET 응답 항목 형태 (route.ts와 형태를 맞춘다). */
export type ApprovalInboxItem = {
  id: string;
  title: string;
  status: string;
  kind: string;
  targetEntityType: string | null;
  targetEntityId: string | null;
  targetEntityName: string | null;
  payload: { action?: string; args?: Record<string, unknown> } | null;
  createdBy: string;
  createdAt: string;
  errorMessage?: string | null;
  // §6-1 v1.2 추가: 완료 카드의 자동승인 표기용(proposal-card.tsx의 StatusChip 관례 재사용).
  executedBy?: string | null;
  /** [캘린더수집] 기안 출처 칸 — 캘린더 출신이면 카드가 「원본 일정」을 그린다(역직렬화는 라우트가 한다). */
  sourceRef?: unknown;
  /** [캘린더수집] 새 회차 생성 기안의 셀러·판매 조건 이름(서버 해석). */
  argLabels?: ProposalArgLabels | null;
  /** 실패 탭 전용 — 다른 경로로 이미 반영됐는가(서버 판정 `already-applied.ts`). true 면 「반영완료」 배지. */
  alreadyApplied?: boolean;
  /** 반려 탭 전용 — 오너가 실패에서 종결한 기안인가. true 면 「반려됨」 대신 「종결됨」. */
  closedFromFailure?: boolean;
};

// 정산(confirm_settlement) 승인은 카드(proposal-card.tsx)와 동일한 확인 다이얼로그를
// 거친다(§6-1 "금전 가드 일관성") — 문구도 동일하게 맞춘다.
const SETTLEMENT_ACTION = "confirm_settlement";
const SETTLEMENT_CONFIRM_MESSAGE = "정산 확정은 되돌릴 수 없습니다. 승인하시겠습니까?";

/**
 * 상세(`/approvals/[id]`)로 가는 끈 (Plan 2 Task 5, 설계 §3-B 「카드 제목 링크」).
 *
 * ⛔ 카드 전체(`<li>`)를 링크로 감싸지 말 것 — 이 카드들 안에는 승인·반려·재시도
 * 버튼이 있다. 링크 안의 버튼은 클릭이 어느 쪽으로 갈지 사람도 브라우저도 헷갈린다
 * (조회 결과 카드는 버튼이 없어서 카드 전체를 링크로 둘 수 있었다 — 여기는 다르다).
 */
function DetailLink({
  id,
  label,
  children,
}: {
  id: string;
  /** 링크 글자가 「자세히」처럼 그 자체로는 목적지를 말하지 않을 때 붙이는 접근 이름. */
  label?: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={`/approvals/${id}`}
      aria-label={label}
      className="hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
    >
      {children}
    </Link>
  );
}

function memoContent(item: ApprovalInboxItem): string | null {
  const content = item.payload?.args?.content;
  return typeof content === "string" && content.length > 0 ? content : null;
}

/**
 * 카드 제목의 화면 모양(결재함 정돈 — 오너 선택 「카드 정리안」 2026-11-29).
 *
 * - 캠페인 기안의 제목이 「캠페인 「이름」 …」으로 시작하면 이름을 굵은 머리로 떼고 나머지(작업 — `task`; 코드값 칸 이름 `action` 은 문구 계약이 날값으로 잡는다)를 뒤에 붙인다.
 *   그때는 「캠페인: 이름」 배지가 같은 이름을 다시 적으므로 배지를 뺀다(`EntityBadge`).
 * - 미리보기가 「지금 값 → 바꿀 값」을 그리는 기안(정산 금액 수정·기록 수정)은 제목의 「:」 뒤 값을 화면에서만
 *   뺀다 — 같은 값이 바로 아래 표에 있다. 저장된 제목(텔레그램 알림이 읽는다)은 그대로다.
 */
export function cardHeading(item: ApprovalInboxItem): { name: string | null; task: string } {
  let name: string | null = null;
  let task = item.title;
  const entityName = item.targetEntityName?.trim();
  if (item.targetEntityType === "CAMPAIGN" && entityName) {
    const prefix = `캠페인 「${entityName}」 `;
    if (task.startsWith(prefix)) {
      name = entityName;
      task = task.slice(prefix.length);
    }
  }
  if (previewShowsChangeValues(item.payload?.action, item.payload?.args)) {
    // 두 도구의 요약은 「[대상 「이름」 ]작업 이름: 값…」 꼴이다. 이름을 머리로 못 뗀 제목은 이름 안의 「: 」에서 잘리지
    // 않도록 첫 닫는 괄호 뒤에서 경계를 찾는다(이름 괄호가 없으면 처음부터).
    const nameEnd = task.indexOf("」");
    const colon = task.indexOf(": ", nameEnd === -1 ? 0 : nameEnd + 1);
    if (colon > 0) task = task.slice(0, colon);
  }
  return { name, task };
}

function PayloadSummary({ item }: { item: ApprovalInboxItem }) {
  const content = memoContent(item);
  if (content !== null) {
    // 메모 본문 자체를 링크로 만들면 읽는 글에 밑줄이 깔린다 — 끈은 뒤에 짧게 단다.
    return (
      <p className="text-sm text-foreground">
        &quot;{content}&quot;{" "}
        <span className="text-xs text-muted-foreground">
          <DetailLink id={item.id} label={`자세히 보기: ${item.title}`}>
            자세히
          </DetailLink>
        </span>
      </p>
    );
  }
  // 생성 기안은 제목만으로 판단할 수 없다(가격·옵션이 제목에 없다). 승인 버튼이 이
  // 카드에 붙어 있으므로 저장될 값도 같은 카드에서 보여야 한다.
  const heading = cardHeading(item);
  return (
    <div className="space-y-2">
      {/* 판단할 내용이 카드에서 가장 진한 줄이어야 한다 — 배지·시각보다 위계가 아래였던 것을 바로잡는다(섹션 제목 단 `text-sm font-semibold`). */}
      <p className="text-sm text-foreground">
        <DetailLink id={item.id}>
          {heading.name ? (
            <>
              <span className="font-semibold">{heading.name}</span>
              <span className="text-muted-foreground"> · </span>
              {heading.task}
            </>
          ) : (
            <span className="font-semibold">{heading.task}</span>
          )}
        </DetailLink>
      </p>
      <ProposalPayloadPreview
        action={item.payload?.action}
        args={item.payload?.args}
        sourceRef={item.sourceRef}
        argLabels={item.argLabels}
        targetEntityName={item.targetEntityName}
      />
    </div>
  );
}

function EntityBadge({ item }: { item: ApprovalInboxItem }) {
  // [캘린더수집] 새 회차 생성은 기안 시점에 대상 캠페인이 아직 없다 — 이름 없는 「캠페인」 배지를 달지 않는다.
  if (actionHasNoTargetYet(item.payload?.action)) return null;
  // 제목 머리가 이미 그 캠페인 이름을 굵게 적었으면 같은 이름을 배지로 다시 적지 않는다(`cardHeading`).
  if (memoContent(item) === null && cardHeading(item).name !== null) return null;
  const entityLabel = item.targetEntityType ? displayLabel(ENTITY_TYPE_LABELS, item.targetEntityType, "") || null : null;
  if (!entityLabel) return null;
  // 이름을 못 푼 대상인데 제목이 이미 그 종류(「캠페인 …」)로 시작하면 이름 없는 배지는 같은 낱말의 반복이다.
  if (!item.targetEntityName && memoContent(item) === null && item.title.startsWith(`${entityLabel} `)) return null;
  return (
    <Badge variant="outline">
      {entityLabel}
      {item.targetEntityName ? `: ${item.targetEntityName}` : ""}
    </Badge>
  );
}

/** 실패 카드의 사유 줄 — 저장된 사유와 재시도 직후 오류가 같은 모양이어야 한 카드에 상자·줄이 섞이지 않는다. */
const FAILURE_LINE_CLASS = "border-l-2 border-destructive pl-2.5 text-xs text-status-urgent-text";

// 카드 루트 공통 클래스 — P8: 그림자는 토큰화된 shadow-soft-* 만 쓴다(raw Tailwind
// shadow-sm/md 금지).
// ⛔ hover 그림자를 되돌리지 말 것 — 이 `<li>` 는 링크가 아니라 **버튼을 담은 상자**다.
// 카드 전체가 떠오르면 카드를 누를 수 있다는 뜻이 되는데, 실제로 누를 수 있는 것은
// 안의 제목 링크와 버튼뿐이다(조회 결과 카드는 카드 전체가 링크라 hover 를 유지한다).
const CARD_ROOT_CLASS =
  "flex flex-col gap-2 rounded-lg border border-border p-4 shadow-soft-sm";

/** 일괄 승인용 행 선택 — 대기 탭 목록(`pending-bulk-list.tsx`)만 넘긴다. */
export type PendingCardSelection = {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
};

/**
 * 대기 카드 — 기존 승인/반려 버튼(M1 pending 처리 무변경).
 * `selection` 이 있으면 카드 머리에 선택 체크박스를 단다(일괄 승인). 없으면 종전 그대로다.
 */
export function PendingCard({
  item,
  onApprove,
  onReject,
  selection,
}: {
  item: ApprovalInboxItem;
  onApprove: (id: string, options?: ApproveOptions) => Promise<unknown>;
  onReject: (id: string) => Promise<unknown>;
  selection?: PendingCardSelection;
}) {
  const [pending, setPending] = React.useState(false);
  // 거래처 등록 기안에서 「계산서에서 채우기」로 고른 값 — 승인 요청에 함께 싣는다.
  const [partnerEnrichment, setPartnerEnrichment] = React.useState<PartnerEnrichment | undefined>();
  // 일괄 승인은 보강 값을 싣지 않는다 — 계산서 값을 저장하기로 한 카드는 일괄 선택에서 빼야
  // 「승인은 됐는데 대표자·주소가 빠진」 거래처가 조용히 생기지 않는다(교차 검토 2026-10-15).
  const excludedFromBulk = selection !== undefined && partnerEnrichment !== undefined;
  React.useEffect(() => {
    if (excludedFromBulk && selection?.checked) selection.onCheckedChange(false);
  }, [excludedFromBulk, selection]);
  const [error, setError] = React.useState<string | null>(item.errorMessage ?? null);
  // 언마운트된 뒤(성공 시 목록에서 빠짐) setState를 호출하지 않기 위한 가드.
  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // M1 [Major, 차단] 수정: onApprove/onReject가 반환하는 Promise를 반드시 await하고,
  // 성공/실패 어느 경로든 finally에서 pending을 해제한다. 이전에는 fire-and-forget이라
  // (promise 미반환) finally가 즉시 실행되어 실패 시(409/500/502) 버튼이 영구 disabled에
  // 스피너가 무한 회전했다 — 유일한 복구가 새로고침이라 HITL 운영 화면에서 치명적이었다.
  // 성공 시엔 부모가 목록을 갱신해 이 카드가 언마운트되므로 pending 해제가 보이지 않을 뿐,
  // 실패 시엔 이 카드가 그대로 남아 pending=false + 에러 문구 + 재클릭 가능 상태가 된다.
  const handleApprove = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await (partnerEnrichment ? onApprove(item.id, { partnerEnrichment }) : onApprove(item.id));
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : "승인 처리 중 오류가 발생했습니다.");
      }
    } finally {
      if (mountedRef.current) {
        setPending(false);
      }
    }
  };

  const handleReject = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await onReject(item.id);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : "반려 처리 중 오류가 발생했습니다.");
      }
    } finally {
      if (mountedRef.current) {
        setPending(false);
      }
    }
  };

  return (
    <li className={cn(CARD_ROOT_CLASS, selection?.checked && "bg-primary/5")}>
      <div className="flex items-start justify-between gap-2">
        {selection && (
          // 체크박스 자체는 16px 이지만 감싼 label 이 24px 클릭 영역을 만든다(고밀도 CRM 표면
          // 하한 — styleseed Golden Rule 8). 배지 줄과 높이를 맞추려고 위로 2px 당긴다.
          <label className="-mt-0.5 flex size-6 shrink-0 cursor-pointer items-center justify-center">
            <input
              type="checkbox"
              checked={selection.checked}
              disabled={excludedFromBulk}
              title={excludedFromBulk ? "계산서 값을 함께 저장하는 기안은 이 카드에서 승인하세요" : undefined}
              onChange={(event) => selection.onCheckedChange(event.target.checked)}
              aria-label={`${item.title} 선택`}
              className="size-4 cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </label>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <EntityBadge item={item} />
            <SourceBadge createdBy={item.createdBy} />
            <span className="text-xs tabular-nums text-muted-foreground">
              {formatShortDateTime(item.createdAt)}
            </span>
          </div>
          <div className="mt-1.5">
            <PayloadSummary item={item} />
          </div>
          {item.payload?.action === "create_partner" && (
            <div className="mt-2">
              <PartnerInvoiceEnrichment
                proposalId={item.id}
                onSelectedChange={setPartnerEnrichment}
                bulkSelectable={selection !== undefined}
              />
            </div>
          )}
        </div>
      </div>

      {/* 버튼을 누른 **뒤에** 나타나는 글이라 초점이 옮겨 가지 않는다 — 말해 주지
          않으면 화면낭독기 사용자는 아무 일도 없었다고 읽는다(WCAG 4.1.3). */}
      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/5 px-2 py-1 text-xs text-status-urgent-text"
        >
          {error}
        </p>
      )}

      <div className="flex items-center gap-2">
        <Button size="sm" onClick={handleApprove} disabled={pending}>
          {pending ? <Loader2Icon className="size-3.5 animate-spin" /> : null}
          승인
        </Button>
        <RejectConfirmButton onReject={handleReject} disabled={pending} />
      </div>
    </li>
  );
}

/**
 * 완료 카드 — executedBy==="AGENT"면 자동승인 표기(§6-1, proposal-card 라벨 관례).
 * 색도 그 관례를 따른다: 완료 = `status-success`. ⛔ `status-active`(네이비)로 되돌리지
 * 말 것 — 근거 정본은 proposal-card `StatusChip` 주석(P8 §4 · 생애주기 SSOT).
 * 자동승인 표기는 이모지가 아니라 `ZapIcon`(P8 — 이모지는 UI 아이콘으로 쓰지 않는다).
 * executedBy==="SYSTEM_AUTO" = 정산 금액 수정 자동 실행기가 슬랙 원문 대조·한도 확인 뒤 승인한 건
 * (`lib/agent/auto-execute/settlement-auto-execute.ts`) — 사람 승인과 구분해 「한도 안」을 밝힌다.
 * executedBy==="AGENT_MAPPING_APPLY" = 봇이 슬랙 짝 확인(「응」) 직후 바로 저장한 상품 매핑(2026-10-16 ~ 11-14 의 옛 경로 — 지난 기록 표시용)
 * (`lib/agent-internal/apply-product-mappings.ts`, 오너 결정 2026-10-16 — 결재함 승인 없이 기록만 남는다).
 * executedBy==="SLACK_OWNER_APPROVAL" = 오너가 슬랙 카드의 [승인] 버튼으로 승인한 건
 * (`lib/agent-internal/slack-decision.ts`, 오너 결정 2026-11-14) — 오너 승인이므로 「실행완료」와 같은 무게로 출처만 밝힌다.
 */
export function ExecutedCard({ item }: { item: ApprovalInboxItem }) {
  return (
    <li className={CARD_ROOT_CLASS}>
      <div className="flex flex-wrap items-center gap-2">
        <EntityBadge item={item} />
        {item.executedBy === "SYSTEM_AUTO" ? (
          <Badge variant="status-success">
            <ShieldCheckIcon aria-hidden />
            자동 실행 · 한도 안
          </Badge>
        ) : item.executedBy === AGENT_MAPPING_APPLY_ACTOR ? (
          <Badge variant="status-success">
            <CheckCheckIcon aria-hidden />
            즉시저장
          </Badge>
        ) : item.executedBy === SLACK_OWNER_APPROVAL_ACTOR ? (
          <Badge variant="status-success">
            <MessageSquareIcon aria-hidden />
            슬랙에서 승인
          </Badge>
        ) : item.executedBy === "AGENT" ? (
          <Badge variant="status-success">
            <ZapIcon aria-hidden />
            자동승인
          </Badge>
        ) : (
          <Badge variant="status-success">실행완료</Badge>
        )}
        <SourceBadge createdBy={item.createdBy} />
        <span className="text-xs tabular-nums text-muted-foreground">
          {formatShortDateTime(item.createdAt)}
        </span>
      </div>
      <PayloadSummary item={item} />
    </li>
  );
}

/**
 * 실패 카드 — errorMessage + [재시도]·[종결] 버튼(§6-1).
 * useProposalActions.approve를 재사용(FAILED→APPROVED 상태기계 재시도)하며,
 * confirm_settlement이면 proposal-card와 동일한 확인 다이얼로그를 경유한다
 * (§6-1 "금전 가드 일관성" — 취소 시 approve 미호출).
 *
 * [종결]은 다른 경로로 이미 처리했거나 더 필요 없는 실패 기안을 실패 탭에서 뺀다(`onClose`).
 * 서버가 「이미 반영됨」으로 판정한 카드(`alreadyApplied`)는 「반영완료」 배지를 달고 종결을 주 버튼으로 올린다 —
 * 그 카드에서 재시도는 같은 거절을 다시 받을 뿐이다. `onClose` 가 없으면(스텁) 종전처럼 재시도만 그린다.
 */
export function FailedCard({
  item,
  onApprove,
  onClose,
}: {
  item: ApprovalInboxItem;
  onApprove: (id: string) => Promise<unknown>;
  onClose?: (id: string) => Promise<unknown>;
}) {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isSettlement = item.payload?.action === SETTLEMENT_ACTION;

  const handleRetry = async () => {
    if (pending) return;
    if (isSettlement) {
      const confirmed = window.confirm(SETTLEMENT_CONFIRM_MESSAGE);
      if (!confirmed) return;
    }
    setPending(true);
    setError(null);
    try {
      await onApprove(item.id);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : "재시도 처리 중 오류가 발생했습니다.");
      }
    } finally {
      if (mountedRef.current) {
        setPending(false);
      }
    }
  };

  const handleClose = async () => {
    if (pending || !onClose) return;
    setPending(true);
    setError(null);
    try {
      await onClose(item.id);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : "종결 처리 중 오류가 발생했습니다.");
      }
    } finally {
      if (mountedRef.current) {
        setPending(false);
      }
    }
  };

  const applied = item.alreadyApplied === true;

  return (
    <li className={CARD_ROOT_CLASS}>
      <div className="flex flex-wrap items-center gap-2">
        <EntityBadge item={item} />
        {/* 「실패」 배지는 두지 않는다 — 이 카드는 실패 탭에만 나오고, 탭 이름과 아래 오류 줄이 이미 말한다. */}
        {applied && <AlreadyAppliedBadge />}
        <SourceBadge createdBy={item.createdBy} />
        <span className="text-xs tabular-nums text-muted-foreground">
          {formatShortDateTime(item.createdAt)}
        </span>
      </div>
      <PayloadSummary item={item} />

      {/* 저장된 실패 사유 — 빨간 상자 대신 왼쪽 줄 하나로 가볍게(정돈 2026-11-29). 실패 표시는 이 줄과 탭이 맡는다. */}
      {/* 사유가 비어 있어도 줄은 남긴다 — 「실패」 배지를 뺐으므로 이 줄이 카드 안의 유일한 실패 단서다. */}
      <p role="alert" className={FAILURE_LINE_CLASS}>
        {item.errorMessage || "실패 사유가 기록되지 않았습니다."}
      </p>

      {/* 버튼을 누른 **뒤에** 나타나는 글이라 초점이 옮겨 가지 않는다 — 말해 주지
          않으면 화면낭독기 사용자는 아무 일도 없었다고 읽는다(WCAG 4.1.3). */}
      {error && (
        <p role="alert" className={FAILURE_LINE_CLASS}>
          {error}
        </p>
      )}

      {/* 버튼 자리는 [재시도][종결]로 고정하고 강조만 옮긴다 — 카드마다 순서가 바뀌면 목록을 훑으며
          같은 자리를 누르는 습관이 오조작이 된다(재시도는 정산 외에는 확인 창이 없다, ss-ux 검토 2026-11-28). */}
      <div className="flex items-center gap-2">
        <Button size="sm" variant={applied && onClose ? "outline" : "default"} onClick={handleRetry} disabled={pending}>
          {pending ? <Loader2Icon className="size-3.5 animate-spin" /> : null}
          재시도
        </Button>
        {onClose && <CloseFailedButton onClose={handleClose} disabled={pending} primary={applied} />}
      </div>
    </li>
  );
}

/** 반려 카드 — 읽기 전용(§6-1). */
export function RejectedCard({ item }: { item: ApprovalInboxItem }) {
  return (
    <li className={CARD_ROOT_CLASS}>
      <div className="flex flex-wrap items-center gap-2">
        <EntityBadge item={item} />
        <Badge variant="outline">{item.closedFromFailure ? "종결됨" : "반려됨"}</Badge>
        <SourceBadge createdBy={item.createdBy} />
        <span className="text-xs tabular-nums text-muted-foreground">
          {formatShortDateTime(item.createdAt)}
        </span>
      </div>
      <PayloadSummary item={item} />
    </li>
  );
}
