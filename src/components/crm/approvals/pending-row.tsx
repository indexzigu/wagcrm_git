"use client";

import * as React from "react";
import { ArrowRightIcon, ChevronDownIcon, Loader2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ApproveOptions } from "@/hooks/useProposalActions";
import {
  DecisionError,
  EntityBadge,
  PayloadSummary,
  useProposalDecision,
  type ApprovalInboxItem,
} from "./approval-cards";
import { formatShortDateTime } from "./format-time";
import { PartnerInvoiceEnrichment } from "./partner-invoice-enrichment";
import { opensByDefault, proposalLine } from "./proposal-line";
import { RejectConfirmButton } from "./reject-confirm-button";
import { SourceBadge } from "./source-badge";

/** 묶음 목록의 승인 버튼 — 화면에 여러 개라 채운 버튼으로 두지 않는다(채운 버튼은 확인 창 하나). */
export const GROUP_APPROVE_CLASS = "border-primary/30 text-primary hover:bg-primary/5 hover:text-primary";

/** 대기 기안 한 줄. 누르면 종전 카드에 있던 내용 전부(값 표·출처·자세히·계산서에서 채우기)가 아래로 펼쳐진다. */
export function PendingRow({
  item,
  onApprove,
  onReject,
  onEnrichedChange,
}: {
  item: ApprovalInboxItem;
  onApprove: (id: string, options?: ApproveOptions) => Promise<unknown>;
  onReject: (id: string) => Promise<unknown>;
  /** 계산서 값을 함께 저장하기로 했는가 — 묶음 승인은 그 값을 싣지 않으므로 목록이 이 기안을 뺀다. */
  onEnrichedChange: (id: string, enriched: boolean) => void;
}) {
  const [open, setOpen] = React.useState(() => opensByDefault(item));
  // 한 번 펼친 내용은 접어도 지우지 않는다 — 고른 계산서 값이 접는 순간 조용히 사라지면 안 된다.
  const [visited, setVisited] = React.useState(open);
  const { pending, error, partnerEnrichment, setPartnerEnrichment, approve, reject } = useProposalDecision(
    item,
    onApprove,
    onReject,
  );
  const enriched = partnerEnrichment !== undefined;
  const { id } = item;
  React.useLayoutEffect(() => {
    onEnrichedChange(id, enriched);
    return () => onEnrichedChange(id, false);
  }, [enriched, id, onEnrichedChange]);

  const line = proposalLine(item);
  const detailId = `proposal-${id}`;
  const toggle = () => {
    setOpen((prev) => !prev);
    setVisited(true);
  };

  return (
    <li className={cn("border-b border-border last:border-b-0", open && "bg-muted/40")}>
      <div
        className="grid h-11 cursor-pointer grid-cols-[minmax(0,2fr)_minmax(0,3fr)_84px_auto_16px] items-center gap-x-4 px-5 text-xs transition-colors hover:bg-muted/60"
        onClick={toggle}
      >
        <button
          type="button"
          aria-expanded={open}
          aria-controls={visited ? detailId : undefined}
          title={line.name}
          onClick={(event) => {
            event.stopPropagation();
            toggle();
          }}
          className="min-w-0 justify-self-start truncate rounded-sm text-left text-[13px] font-semibold text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring max-w-full"
        >
          {line.name}
        </button>
        <span className="flex min-w-0 items-center gap-1.5 tabular-nums text-foreground">
          {line.before && (
            <>
              <span className="shrink-0 text-muted-foreground">{line.before}</span>
              <ArrowRightIcon aria-label="바꿀 값" className="size-3.5 shrink-0 text-muted-foreground" />
            </>
          )}
          {line.after && (
            <span className={cn("truncate", line.before && "font-semibold")} title={line.after}>
              {line.after}
            </span>
          )}
          {line.irreversible && <span className="shrink-0 text-status-urgent-text">되돌릴 수 없음</span>}
        </span>
        <span className="text-right tabular-nums text-muted-foreground">{formatShortDateTime(item.createdAt)}</span>
        <span className="flex items-center gap-1.5" onClick={(event) => event.stopPropagation()}>
          <RejectConfirmButton onReject={reject} disabled={pending} />
          <Button size="sm" variant="outline" className={GROUP_APPROVE_CLASS} onClick={approve} disabled={pending}>
            {pending ? <Loader2Icon className="size-3.5 animate-spin" /> : null}
            승인
          </Button>
        </span>
        <ChevronDownIcon
          aria-hidden
          className={cn("size-4 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")}
        />
      </div>

      {error && (
        <div className="px-5 pb-3">
          <DecisionError message={error} />
        </div>
      )}

      {visited && (
        <div id={detailId} hidden={!open} className="space-y-2 px-5 pb-4 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <EntityBadge item={item} />
            <SourceBadge createdBy={item.createdBy} />
          </div>
          <PayloadSummary item={item} />
          {item.payload?.action === "create_partner" && (
            <PartnerInvoiceEnrichment proposalId={id} onSelectedChange={setPartnerEnrichment} bulkSelectable />
          )}
        </div>
      )}
    </li>
  );
}
