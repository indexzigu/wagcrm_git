import { CrmShell } from "@/components/crm/crm-shell";
import { Skeleton } from "@/components/ui/skeleton";

export default function LedgerLoading() {
  return (
    <CrmShell>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-4 md:p-6 md:px-8">
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden rounded-2xl border border-border bg-card p-4 shadow-ambient md:p-5">
          <Skeleton className="h-8 rounded-lg" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      </div>
    </CrmShell>
  );
}
