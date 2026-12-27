import { NextResponse } from "next/server";
import { verifyCronAuth } from "@/lib/cron-auth";
import { withSystemTaskStatus } from "@/lib/system-task-status";
import { runCampaignBrief } from "@/lib/campaign-brief/run";

// 캠페인 브리핑(등록 직후)·회고(마감 뒤)를 슬랙으로 보낸다 — 매일 09:10~21:10 매시(`infra/selfhost/crontab`).
// 무엇을 언제 보내는지는 `src/lib/campaign-brief/run.ts` 가 정본이다.
//
// 보낼 것이 없던 회차는 `quiet: true`(이력 생략). 보낼 것이 있었는데 한 통도 못 보냈거나, 보냈다는 표시를
// 저장하지 못한 회차만 실패로 선언한다. 일부 실패는 다음 회차가 다시 시도한다. 응답에는 개수와 오류 코드만 싣는다(셀러·상품 이름 금지).

export const maxDuration = 300;

async function handler(request: Request): Promise<Response> {
  if (!verifyCronAuth(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const summary = await runCampaignBrief();
  const sent = summary.briefSent + summary.retroSent;
  const failureReason = summary.markFailed
    ? "알림은 보냈지만 보냈다는 표시를 저장하지 못해 멈췄습니다. 다음 회차에 같은 알림이 다시 갈 수 있습니다"
    : sent === 0 && summary.errors > 0
      ? `캠페인 알림 ${summary.errors}건을 모두 보내지 못했습니다(${summary.lastError})`
      : null;
  return NextResponse.json({
    ...summary,
    quiet: sent === 0 && summary.errors === 0,
    ...(failureReason ? { failed: true, failureReason } : {}),
  });
}

export const GET = withSystemTaskStatus("campaign-brief", handler);
