import * as React from "react";
import { ApprovalsPageBody } from "@/components/crm/approvals/approvals-page-body";
import ApprovalsLoading from "./loading";

/**
 * 결재함 — 봇·화면에서 올라온 기안을 결재하고 봇의 조회 결과·작업 기록을 보는 화면
 * (Plan 2 Task 4).
 *
 * ⚠️ `export const dynamic` 을 붙이지 말 것 — 이 앱은 `cacheComponents` 를 켠 Next 16
 * 이라 그 지시자와 함께 쓸 수 없다.
 *
 * 본문(`ApprovalsPageBody`)은 `useSearchParams`(`useFilterParams`)를 쓰는 클라이언트 컴포넌트라
 * **Suspense 경계가 필수**다 — 없으면 빌드가 막힌다. fallback 은 탭바+카드 자리를
 * 그대로 예약하는 `loading.tsx` 다.
 *
 * 페이지 머리(제목·설명)는 두지 않는다 — 오너 디자인 방침(2026-10-21). 화면의 첫 줄은 허브의 탭바다.
 */
export default function ApprovalsPage() {
  return (
    <React.Suspense fallback={<ApprovalsLoading />}>
      <ApprovalsPageBody />
    </React.Suspense>
  );
}
