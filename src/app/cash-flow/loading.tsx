import { PhoneLoading } from "@/components/crm/phone-loading";
import { CrmShell } from "@/components/crm/crm-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export default function CashFlowLoading() {
  return (
    <CrmShell>
      <PhoneLoading />
      <div className="flex min-h-[calc(100dvh+1px)] flex-1 flex-col overflow-hidden p-4 md:min-h-0 md:p-6 md:px-8 max-md:hidden">
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-hidden rounded-2xl border border-panel-edge bg-card p-4 shadow-ambient md:p-5">
          <div className="grid gap-3 md:grid-cols-3">
            {[0, 1, 2].map((tile) => (
              <Skeleton key={tile} className={cn("h-36 rounded-xl", tile > 0 && "hidden md:block")} />
            ))}
          </div>
          <Skeleton className="h-64 rounded-xl" />
        </div>
      </div>
    </CrmShell>
  );
}
