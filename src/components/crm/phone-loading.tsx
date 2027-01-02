import { Skeleton } from "@/components/ui/skeleton";

/**
 * 휴대폰에서 화면을 읽는 동안의 자리. 본문처럼 진한 머리(`MobileTopBar`)와 목록 줄을 흉내 내서
 * 읽고 난 뒤 번쩍이지 않는다. 로딩 파일은 PC 와 함께 쓰여 기기 판별 없이 폭으로 가른다.
 * 높이는 본문의 최소 높이와 같아야 한다(`pipeline/loading.tsx` 주석의 하단 탭바 문제).
 */
export function PhoneLoading() {
  return (
    <div aria-busy="true" className="min-h-[calc(100dvh+1px)] bg-slate-50 md:hidden">
      <div className="mobile-tab-safe-top bg-[var(--hero-deep)]">
        <div className="h-36 px-6 pt-4">
          <div className="h-5 w-24 rounded-md bg-primary" />
          <div className="mt-6 h-8 w-40 rounded-md bg-primary" />
        </div>
      </div>
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="flex items-center gap-4 border-b border-slate-100 bg-white px-6 py-4">
          <div className="flex-1">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="mt-2 h-3.5 w-1/2" />
          </div>
          <Skeleton className="h-6 w-16" />
        </div>
      ))}
    </div>
  );
}
