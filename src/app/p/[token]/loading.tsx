import { ListSkeleton } from "@/components/crm/list-skeleton";

// cacheComponents 셸 프리렌더 통과용 Suspense 경계 (sellers/[id] 패턴과 동일)
export default function Loading() {
  return (
    <div className="min-h-screen w-full flex-1 min-w-0 bg-background ">
      <div className="mx-auto w-full max-w-3xl p-6">
        <ListSkeleton label="리포트를 불러오는 중" rows={5} rowClassName="h-24 rounded-xl" />
      </div>
    </div>
  );
}
