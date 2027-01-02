import { PhoneLoading } from "@/components/crm/phone-loading";
import { Skeleton } from "@/components/ui/skeleton";
import { CrmShell } from "@/components/crm/crm-shell";

export default function OutreachLoading() {
  return (
    <CrmShell>
      <PhoneLoading />
      <div className="flex min-h-[calc(100dvh+1px)] md:min-h-0 flex-1 flex-col px-5 pb-5 pt-5 md:px-8 max-md:hidden">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-panel-edge bg-card shadow-ambient">
          {/* 도구줄: 단계 탭 · 검색 · 보기 전환 · 테스크 등록이 한 줄(페이지 머리 없음) */}
          <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-5 py-3">
            <Skeleton className="h-9 w-48 rounded-lg" />
            <div className="flex flex-1 items-center justify-end gap-2">
              <Skeleton className="h-9 w-full sm:w-64 rounded-lg" />
              <Skeleton className="h-9 w-28 rounded-lg" />
              <Skeleton className="h-9 w-24 rounded-lg" />
            </div>
          </div>
          {/* Kanban Board Area Skeleton */}
          <div className="flex-1 overflow-y-auto p-5">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start pb-6">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="flex flex-col gap-5 border border-border bg-card rounded-2xl p-5 shadow-soft-sm">
                  <div className="pb-3 border-b border-border">
                    <Skeleton className="h-5 w-24 mb-2" />
                    <Skeleton className="h-3 w-48" />
                  </div>
                  <div className="flex flex-col gap-3">
                    {Array.from({ length: 2 }).map((_, j) => (
                      <div key={j} className="border border-border bg-card rounded-xl p-4 shadow-xs space-y-3">
                        <div className="flex justify-between items-start">
                          <Skeleton className="h-4 w-28" />
                          <Skeleton className="h-4 w-12" />
                        </div>
                        <Skeleton className="h-3 w-36" />
                        <div className="flex justify-between items-center pt-2">
                          <Skeleton className="h-3 w-20" />
                          <Skeleton className="h-6 w-14 rounded-full" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </CrmShell>
  );
}
