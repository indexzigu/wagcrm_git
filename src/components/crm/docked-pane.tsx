"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * 목록 옆에 붙는 정보 칸(오너 승인 2027-01-02, 「토스 PC처럼」). 목록을 덮지 않으므로 다음 줄을 바로 누를 수 있다.
 *
 * 핵심만 보이고 고치는 일은 「전체 정보」가 여는 기존 창이 맡는다 — 편집 칸을 여기에 옮겨 오지 말 것.
 * 덮는 창이 아니라서 마우스로 열 때는 포커스를 가져가지 않는다. 키보드로 열면 칸으로 옮겨 준다 — 칸이 목록 뒤에
 * 있어 남은 줄을 모두 지나야 닿기 때문이다. 닫으면 누른 줄로 포커스를 돌려준다.
 */
export function DockedPane({
  label,
  photo,
  title,
  meta,
  onClose,
  children,
  footer,
  sticky = false,
  className,
}: {
  label: string;
  photo: ReactNode;
  title: string;
  meta?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer: ReactNode;
  /** 화면 전체가 스크롤하는 목록(셀러·정산)에서는 칸이 화면에 붙어 따라온다. */
  sticky?: boolean;
  className?: string;
}) {
  const rootRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  // 줄을 바꿔 누를 때마다 돌아갈 자리도 바뀐다.
  useEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && !rootRef.current?.contains(active)) {
      openerRef.current = active;
      // 검색칸에 글을 쓰는 중에 내용만 바뀐 경우는 건드리지 않는다 — 고른 줄에서 키보드로 연 때만 옮긴다.
      if (active.closest('[aria-current="true"]') && active.matches(":focus-visible")) {
        rootRef.current?.focus({ preventScroll: true });
      }
    }
  }, [title, meta]);

  const close = () => {
    // 줄 자체는 포커스를 받지 않아 마우스로 줄을 바꾸면 처음 누른 줄이 남는다 — 지금 고른 줄을 먼저 찾는다.
    const current = document.querySelector<HTMLElement>('[aria-current="true"]');
    const target = current?.matches("button, [tabindex]") ? current : current?.querySelector<HTMLElement>("button");
    onClose();
    if (target?.isConnected) target.focus();
    else if (openerRef.current?.isConnected) openerRef.current.focus();
  };
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // 안쪽 메뉴·창이 먼저 처리한 Esc 는 그것만 닫는다.
      if (event.key !== "Escape" || event.defaultPrevented || isTextEntry(event.target)) return;
      event.preventDefault();
      closeRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <aside
      ref={rootRef}
      aria-label={label}
      data-slot="docked-pane"
      tabIndex={-1}
      className="w-[352px] shrink-0 border-l border-border bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
    >
      <div
        className={cn(
          "flex flex-col overflow-y-auto px-5 py-4 [scrollbar-gutter:stable]",
          sticky ? "sticky top-0 max-h-dvh" : "h-full",
          className,
        )}
      >
        <span role="status" className="sr-only">
          {title} 정보 열림
        </span>
        <div className="flex items-start gap-3">
          {photo}
          <div className="min-w-0 flex-1">
            <h2 className="line-clamp-2 text-pretty break-keep text-[15px] font-medium leading-5 text-foreground" title={title}>
              {title}
            </h2>
            {meta ? <div className="mt-0.5 truncate text-xs text-muted-foreground">{meta}</div> : null}
          </div>
          <Button variant="ghost" size="icon-sm" className="-mr-1 shrink-0" onClick={close} aria-label="닫기">
            <XIcon aria-hidden="true" />
          </Button>
        </div>
        {children}
        <div className="mt-4 flex gap-2 [&>*]:flex-1">{footer}</div>
      </div>
    </aside>
  );
}

/** 지금 칸에 열린 줄 — 연한 청록 위에서는 보조 회색이 4.5:1 에 못 미쳐 한 단계 진하게 올린다. */
export const CURRENT_ROW_CLASS =
  "bg-primary-tint [&_.text-muted-foreground]:text-slate-600 [&_.text-slate-500]:text-slate-600";

/** 글자를 쓰는 칸의 Esc 는 그 칸의 것이다(검색어 지우기 등). */
const isTextEntry = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  target.matches("textarea, select, [contenteditable=true], input:not([type=checkbox]):not([type=radio])");

/** 칸에서 가장 먼저 읽을 값 하나. */
export function PaneFigure({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className="mt-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("text-2xl font-[600] leading-8 tracking-tight tabular-nums text-foreground", className)}>{children}</p>
    </div>
  );
}

export type PaneRow = { label: string; value: ReactNode; tone?: "urgent" | "caution" };

export function PaneRows({ title, rows }: { title?: string; rows: PaneRow[] }) {
  if (rows.length === 0) return null;
  return (
    <section className="mt-3">
      {title ? <h3 className="mb-0.5 text-[13px] font-medium text-foreground">{title}</h3> : null}
      <dl>
        {rows.map((row) => (
          <div key={row.label} className="flex items-baseline justify-between gap-3 py-1.5 text-[13px]">
            <dt className="shrink-0 text-muted-foreground">{row.label}</dt>
            <dd
              title={typeof row.value === "string" ? row.value : undefined}
              className={cn(
                "min-w-0 truncate text-right font-medium tabular-nums",
                row.tone === "urgent"
                  ? "text-status-urgent-text"
                  : row.tone === "caution"
                    ? "text-status-caution-text"
                    : "text-foreground",
              )}
            >
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
