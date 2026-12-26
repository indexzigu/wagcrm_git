import { NextResponse } from "next/server";
import { z } from "zod";
import { buildCollectionStallAlert } from "@/lib/kakao/collection-stall";
import { verifyIngestAuth } from "@/lib/kakao/ingest-auth";
import { ingestLaneGuard } from "@/lib/kakao/ingest-lane";
import { postSlackNotification } from "@/lib/slack-notify";

const reportSchema = z.object({
  syncOk: z.boolean(),
  latestMessageAt: z.string().datetime({ offset: true }).nullable(),
});

// POST: 맥의 카톡 수집 잡(kakao-auto-ingest.sh)이 매 회차 끝에 결과를 알린다. 대화 내용·방 정보는 받지 않는다.
// DB 에 쓰지 않는다 — 새 대화가 끊겼으면 오너 슬랙으로 한 통 보내는 것이 전부다.
export async function POST(request: Request) {
  if (!verifyIngestAuth(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const lane = ingestLaneGuard(request);
  if (lane.rejection) return lane.rejection;

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = reportSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const text = buildCollectionStallAlert(parsed.data, new Date());
  if (!text) return NextResponse.json({ ...lane.envelope, stalled: false, notified: false });

  const slack = await postSlackNotification(text);
  if (!slack.sent) console.warn("[work-records/collection-report] 슬랙 알림 실패:", slack.reason);
  return NextResponse.json({
    ...lane.envelope,
    stalled: true,
    notified: slack.sent,
    ...(slack.sent ? {} : { reason: slack.reason }),
  });
}
