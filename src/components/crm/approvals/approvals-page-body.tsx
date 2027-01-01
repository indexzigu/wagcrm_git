"use client";

import { CrmShell } from "@/components/crm/crm-shell";
import { MobileApprovalsView } from "@/components/mobile/mobile-approvals-view";
import { useIsMobile } from "@/hooks/use-mobile";
import { ApprovalHub } from "./approval-hub";

/** 휴대폰이면 보기 전용 결재함, 아니면 PC 결재함. 판정은 다른 화면과 같은 `useIsMobile` 이다. */
export function ApprovalsPageBody() {
  if (useIsMobile()) return <MobileApprovalsView />;
  return (
    <CrmShell>
      <div className="px-5 pb-5 pt-5 md:px-8">
        <div className="flex flex-col rounded-2xl border border-panel-edge bg-card shadow-ambient">
          <ApprovalHub />
        </div>
      </div>
    </CrmShell>
  );
}
