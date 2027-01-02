import { Skeleton } from "@/components/ui/skeleton";

/**
 * 휴대폰에서 화면을 읽는 동안의 자리. 본문처럼 흰 머리와 카드를 흉내 내서 읽고 난 뒤 번쩍이지 않는다.
 * 로딩 파일은 PC 와 함께 쓰여 기기 판별 없이 폭으로 가른다.
 * 높이는 본문의 최소 높이와 같아야 한다(`pipeline/loading.tsx` 주석의 하단 탭바 문제).
 */
export function PhoneLoading() {
  return (
    <div aria-busy="true" className="min-h-[calc(100dvh+1px)] bg-white md:hidden">
      <div className="mobile-tab-safe-top">
        <div className="flex h-12 items-center px-5">
          <Skeleton className="h-6 w-20" />
        </div>
      </div>
      <div className="space-y-2.5 px-5 pt-1.5">
        <Skeleton className="h-28 w-full rounded-2xl" />
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="phone-card flex items-center gap-3.5 py-2.5 pl-2.5 pr-4">
            <Skeleton className="size-14 shrink-0 rounded-xl" />
            <div className="flex-1">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="mt-2 h-3.5 w-1/2" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
