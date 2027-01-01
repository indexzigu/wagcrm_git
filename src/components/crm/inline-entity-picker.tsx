"use client";

import * as React from "react";
import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  EntityRowContent,
  PickRow,
  useEntitySearch,
  type LinkSearchDialogProps,
  type SearchResultItem,
} from "@/components/crm/link-search-dialog";

const PLACEHOLDER = {
  deal: "판매 조건 또는 브랜드 이름으로 검색",
  seller: "셀러 이름으로 검색",
} as const;

/**
 * 등록 창 안에서 바로 찾아 고르는 칸. 창 위에 고르는 창을 한 겹 더 띄우지 않는다.
 * 칸을 누르면 아래에 목록이 펼쳐지고, 한 번 누르면 골라지면서 접힌다(저장은 등록 버튼이 한다).
 * 목록은 떠 있지 않고 자리를 차지하므로, 가운데 정렬된 창에서는 창 높이를 고정해 쓴다.
 */
export function InlineEntityPicker({
  label,
  entityType,
  selectedId,
  selectedContent,
  disabled = false,
  error,
  onSelect,
}: {
  label: string;
  entityType: keyof typeof PLACEHOLDER;
  selectedId?: string;
  selectedContent?: React.ReactNode;
  /** 이미 정해진 값이라 바꿀 수 없다. */
  disabled?: boolean;
  error?: string;
  onSelect: (item: SearchResultItem) => void;
} & Pick<LinkSearchDialogProps, "entityType">) {
  const [open, setOpen] = React.useState(false);
  const inputId = React.useId();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const pointerRef = React.useRef(false);
  const keepClosedRef = React.useRef(false);
  const changeRef = React.useRef<HTMLButtonElement>(null);
  const search = useEntitySearch({
    active: open,
    entityType,
    searchEndpoint: entityType === "deal" ? "/api/search/deals" : "/api/search/sellers",
  });
  const showPicker = !selectedId || open;

  const close = () => {
    search.reset();
    setOpen(false);
  };

  const closeRef = React.useRef(close);
  React.useEffect(() => {
    closeRef.current = close;
  });

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      pointerRef.current = false;
      if (event.key !== "Escape" || event.isComposing) return;
      // 창은 문서에서 Esc 를 먼저 받아 통째로 닫힌다. 그보다 앞에서 목록만 닫는다.
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
      requestAnimationFrame(() => {
        // 포커스를 돌려주는 것이지 다시 열겠다는 뜻이 아니다.
        keepClosedRef.current = true;
        (changeRef.current ?? inputRef.current)?.focus();
        keepClosedRef.current = false;
      });
    };
    const onPointerDown = () => {
      pointerRef.current = true;
    };
    const onClick = (event: MouseEvent) => {
      // 목록을 연 그 클릭(「바꾸기」)은 세지 않는다. 연 뒤에 눌리기 시작한 클릭만 본다.
      if (!pointerRef.current) return;
      pointerRef.current = false;
      if (!rootRef.current?.contains(event.target as Node)) closeRef.current();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onClick);
    return () => {
      pointerRef.current = false;
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onClick);
    };
  }, [open]);

  const pick = (item: SearchResultItem) => {
    onSelect(item);
    close();
    // 고른 행이 사라지며 포커스를 잃지 않게 「바꾸기」로 옮긴다.
    requestAnimationFrame(() => changeRef.current?.focus());
  };

  const moveFocus = (event: React.KeyboardEvent, step: 1 | -1) => {
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>("button") ?? []);
    if (rows.length === 0) return;
    event.preventDefault();
    const next = rows.indexOf(document.activeElement as HTMLElement) + step;
    if (next < 0) inputRef.current?.focus();
    else rows[Math.min(next, rows.length - 1)].focus();
  };

  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor={showPicker ? inputId : undefined}>
        <span>
          {label}
          <span className="ml-0.5 text-destructive" aria-hidden="true">*</span>
          <span className="sr-only">(필수)</span>
        </span>
      </FieldLabel>
      {showPicker ? (
        <div
          ref={rootRef}
          onBlur={(event) => {
            // 마우스로 나갈 때 바로 접으면 아래 버튼이 눌리는 도중에 움직여 클릭이 사라진다.
            // 그때는 클릭이 끝난 뒤 접는다.
            if (pointerRef.current) return;
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) close();
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              setOpen(true);
              moveFocus(event, 1);
            }
            else if (event.key === "ArrowUp") moveFocus(event, -1);
          }}
          className="flex flex-col gap-1.5"
        >
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              ref={inputRef}
              id={inputId}
              autoComplete="off"
              value={search.query}
              onFocus={() => {
                if (!keepClosedRef.current) setOpen(true);
              }}
              onClick={() => setOpen(true)}
              onChange={(event) => {
                setOpen(true);
                search.changeQuery(event.target.value);
              }}
              onKeyDown={(event) => {
                // 폼이 제출되지 않게 하고, 목록의 첫 줄로 내려간다.
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  moveFocus(event, 1);
                }
              }}
              placeholder={PLACEHOLDER[entityType]}
              aria-invalid={!!error}
              className="pl-8"
            />
          </div>
          {open ? (
            <>
              <p className="text-xs text-muted-foreground" aria-live="polite">
                {search.hint}
              </p>
              <div
                ref={listRef}
                // 행 사이 빈 곳을 눌러도 입력칸 포커스가 빠져 목록이 닫히지 않게 한다.
                onMouseDown={(event) => event.preventDefault()}
                role="group"
                aria-label={`${label} 목록`}
                className="h-52 overflow-y-auto rounded-lg border border-border bg-card p-1 [scrollbar-gutter:stable]"
              >
                {search.isBusy ? (
                  <div role="status" aria-busy="true" aria-label="불러오는 중" className="flex flex-col gap-1">
                    {Array.from({ length: 4 }, (_, i) => (
                      <Skeleton key={i} className="h-10 w-full rounded-lg" />
                    ))}
                  </div>
                ) : search.error ? (
                  <p className="p-3 text-xs text-destructive">{search.error}</p>
                ) : search.items.length === 0 ? (
                  <p className="p-3 text-xs text-muted-foreground">
                    {search.hasSearched ? "검색 결과 없음" : "등록된 항목 없음"}
                  </p>
                ) : (
                  <TooltipProvider delayDuration={400}>
                    {search.items.map((item) => (
                      <PickRow key={item.id} tabIndex={-1} selected={item.id === selectedId} onPick={() => pick(item)}>
                        <EntityRowContent item={item} entityType={entityType} currentId={selectedId} />
                      </PickRow>
                    ))}
                  </TooltipProvider>
                )}
              </div>
            </>
          ) : null}
        </div>
      ) : (
        <div className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-1.5">
          <div className="min-w-0 flex-1">{selectedContent}</div>
          {disabled ? null : (
            <Button
              ref={changeRef}
              type="button"
              variant="outline"
              size="sm"
              className="h-7 shrink-0 px-3 text-xs"
              aria-label={`${label} 바꾸기`}
              onClick={() => {
                setOpen(true);
                requestAnimationFrame(() => inputRef.current?.focus());
              }}
            >
              바꾸기
            </Button>
          )}
        </div>
      )}
      <FieldError className="text-xs">{error}</FieldError>
    </Field>
  );
}
