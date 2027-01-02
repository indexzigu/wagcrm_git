"use client";

import { RefreshCwIcon } from "lucide-react";
import { useMobilePulse } from "@/hooks/useMobilePulse";
import { cn } from "@/lib/utils";
import { HEADER_BUTTON, MobileTopBar } from "./mobile-top-bar";

/**
 * 일정탭 topbar — 진행중 캠페인 배송 진행 현황 (오너 피드백 2026-07-14).
 *
 * 아코디언 제거: 구 펼침 영역(동기화 시간·전체 캠페인 링크)은 특별한 정보가
 * 아니어서 접기/펼치기 자체를 없앴다. 남는 것 —
 * - 제목 + 진행중 전 캠페인의 배송 진행(배타 3단계: 주문·배송중·배송완료).
 * - 우측 수동 새로고침 버튼(자동 폴링 금지 — useMobilePulse 공용 훅이 보장,
 *   홈 펄스 카드와 캐시 공유라 탭 전환 재마운트가 중복 요청을 만들지 않는다).
 * 셸은 전 화면 공용 MobileTopBar 를 쓴다.
 */

export function MobileTodaySummaryBar() {
  const { data, error, isPending, isFetching, refetch } = useMobilePulse();

  // 기존 계약 유지: 실패 시 화면에 실패 문구 명시(에러 삼킴 금지 — 콘솔 로그는 훅 담당).
  const errorMessage = error ? "진행 현황을 불러오지 못했습니다" : null;
  const initialLoading = isPending && errorMessage === null;
  const fulfillment = data?.fulfillment;

  return (
    <MobileTopBar
      title="일정"
      right={
        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isFetching}
          aria-label="배송 현황 새로고침"
          className={HEADER_BUTTON}
        >
          <RefreshCwIcon aria-hidden className={cn("size-5", isFetching && "animate-spin")} />
        </button>
      }
    >
      <div className="px-6 pb-4 pt-1">
        {errorMessage || (!fulfillment && !initialLoading) ? (
          <p className="flex h-12 items-center text-sm text-white/75">{errorMessage ?? "진행 현황 없음"}</p>
        ) : (
          <dl className="grid h-12 grid-cols-3 gap-4" aria-busy={initialLoading}>
            {(
              [
                ["주문", fulfillment?.ordered],
                ["배송중", fulfillment?.shipping],
                ["배송완료", fulfillment?.completed],
              ] as const
            ).map(([label, count]) => (
              <div key={label}>
                <dt className="text-sm text-white/75">{label}</dt>
                <dd className="text-xl font-bold leading-7 tabular-nums">{count ?? "-"}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </MobileTopBar>
  );
}
