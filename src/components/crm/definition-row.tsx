import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * 상세 패널의 「항목 | 값 | 고치기」 한 줄. 값마다 카드를 따로 두르지 않고 선 하나로만 나눈다.
 * 여러 줄을 담는 바깥 틀(테두리·바탕)은 부르는 쪽이 `divide-y` 로 한 번만 그린다.
 */
export function DefinitionRow({
  label,
  action,
  align = "start",
  children,
  className,
}: {
  label: ReactNode;
  action?: ReactNode;
  /** 값의 정렬 — 값이 오른쪽에 붙는 목록(`InlineEditField`)과 섞일 때는 `end`. */
  align?: "start" | "end";
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid min-h-10 items-center gap-3 px-4 py-1.5 text-xs",
        action ? "grid-cols-[76px_minmax(0,1fr)_auto]" : "grid-cols-[76px_minmax(0,1fr)]",
        className,
      )}
    >
      <span className="font-medium text-muted-foreground">{label}</span>
      <div className={cn("min-w-0 text-foreground", align === "end" && "text-right")}>{children}</div>
      {action ? <div className="flex shrink-0 items-center has-[button]:-mr-2.5">{action}</div> : null}
    </div>
  );
}
