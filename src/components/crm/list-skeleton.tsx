import { Skeleton } from "@/components/ui/skeleton";
import { CrmShell } from "@/components/crm/crm-shell";
import { cn } from "@/lib/utils";

/**
 * 목록을 불러오는 동안의 한 가지 모양 — 곧 나올 줄의 자리를 미리 잡는다(도는 동그라미·글자 안내를 대신한다).
 * 화면에는 뼈대만 보이고, 화면낭독기에는 `label` 이 읽힌다.
 * 버튼 안의 작은 회전 표시는 대상이 아니다 — 그쪽은 「누른 일이 진행 중」이라는 다른 뜻이다.
 */
export function ListSkeleton({
  rows = 4,
  rowClassName = "h-9",
  label = "불러오는 중",
  className,
}: {
  rows?: number;
  rowClassName?: string;
  label?: string;
  className?: string;
}) {
  return (
    <div role="status" aria-busy="true" className={cn("flex w-full flex-col gap-2", className)}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} aria-hidden="true" className={cn("w-full", rowClassName)} />
      ))}
    </div>
  );
}

/** 「도구줄 + 목록 카드 하나」 꼴 화면의 첫 로딩 — 본문과 같은 자리에서 시작해 전환 때 흔들리지 않는다. */
export function ListPageSkeleton({ label = "불러오는 중", rows = 8 }: { label?: string; rows?: number }) {
  return (
    <CrmShell>
      <div className="flex min-h-0 flex-1 flex-col px-5 pb-5 pt-5 md:px-8">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-panel-edge bg-card shadow-ambient">
          <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-2" aria-hidden="true">
            <Skeleton className="h-9 w-54 rounded-lg" />
            <Skeleton className="h-9 w-24 rounded-lg" />
          </div>
          <ListSkeleton label={label} rows={rows} className="p-5" />
        </div>
      </div>
    </CrmShell>
  );
}
