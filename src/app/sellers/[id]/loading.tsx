import { ListSkeleton } from "@/components/crm/list-skeleton";

export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-5xl p-6">
      <ListSkeleton label="분석 리포트 불러오는 중" rows={5} rowClassName="h-20 rounded-xl" />
    </div>
  );
}
