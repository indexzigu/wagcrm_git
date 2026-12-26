import { CrmShell } from "@/components/crm/crm-shell";
import { Skeleton } from "@/components/ui/skeleton";

export default function CashFlowLoading() {
  return (
    <CrmShell>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-4 md:p-6 md:px-8">
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-hidden rounded-2xl border border-border bg-card p-4 shadow-ambient md:p-5">
          <div className="grid gap-3 md:grid-cols-3">
            {[0, 1, 2].map((tile) => (
              <Skeleton key={tile} className="h-36 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-64 rounded-xl" />
        </div>
      </div>
    </CrmShell>
  );
}
