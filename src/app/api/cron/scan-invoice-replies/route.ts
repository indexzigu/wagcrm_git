import { NextResponse } from "next/server";
import { verifyCronAuth } from "@/lib/cron-auth";
import { withSystemTaskStatus } from "@/lib/system-task-status";
import { getPrisma } from "@/lib/prisma";
import { runInvoiceReplyScan, type InvoiceReplyScanDb } from "@/lib/order-converter/invoice-reply-scan";
import {
  autoRegisterInvoiceReplies,
  formatAutoRegisterSlackReport,
  isAutoRegisterDisabled,
  isAutoRegisterTemplate,
  countReplyDetectedWhileDisabled,
  type AutoRegisterDb,
} from "@/lib/order-converter/invoice-reply-auto-register";
import { dispatchNaverProductOrders } from "@/lib/order-converter/naver-dispatch-core";
import { runWithProxySource } from "@/lib/order-converter/proxy-usage";
import { postSlackNotification } from "@/lib/slack-notify";

/**
 * **송장 회신 도착 감지 + (켜진 거래처만) 자동 송장등록** — 매시 정각 10:00~20:00 KST(매일).
 * 발주 자동화 1단계 B(감지, 오너 승인 2026-10-06) · 2단계(자동 등록, 오너 요청 2026-12-15).
 *
 * 발주요청은 했고 송장 등록이 덜 끝난 주문캠페인마다 메일함을 **읽기 전용**으로 훑어 브랜드사의
 * 송장 회신이 왔는지 기록한다. 주문 관리 카드가 그 기록으로 「송장 회신 도착 · 주문 N건 · HH:MM」을 띄운다.
 *
 * 자동 등록을 켠 거래처 양식(`invoice-reply-auto-register.ts` 의 목록)의 회신은 **처음 기록될 때 한 번**
 * 네이버 발송처리까지 이어서 한다 — 화면의 「송장회신 → 발송처리」와 같은 경로(`naver-dispatch-core.ts`).
 * 방벽(택배사 미인식 → 전량 중단 등)과 근거는 그 모듈 머리 주석이 정본이다.
 *
 * ⛔ 메일 발송 · 메일 읽음 표시는 하지 않는다. 감지 본체는 `invoice-reply-scan.ts` 가 정본이다.
 *
 * 실패는 `failed: true` 로 선언해 시스템 레이더를 빨강으로 만든다(HTTP 200 ≠ 성공).
 */

// IMAP 세션 1회(편지함 나열 + 헤더 조회 + 본문 상한 200통) + 자동 등록분 네이버 요청.
export const maxDuration = 300;

async function handler(request: Request): Promise<Response> {
  if (!verifyCronAuth(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = getPrisma();
  const summary = await runInvoiceReplyScan({
    db: db as unknown as InvoiceReplyScanDb,
    keepTrackingMap: (target) => isAutoRegisterTemplate(target.template),
    afterPersist: async (created): Promise<{ failed?: boolean; failureReason?: string; counts: Record<string, number> }> => {
      // 긴급 끄기(INVOICE_AUTO_REGISTER_DISABLED) — 송장 정보를 싣지 않았으므로 감지만 하고, 지표로만 알린다(실패 아님).
      if (isAutoRegisterDisabled()) {
        return { counts: { autoRegisterDisabled: 1, detectedWhileDisabled: countReplyDetectedWhileDisabled(created) } };
      }
      const inputs = created
        .filter((d) => d.trackingMap && !d.parseFailed && Object.keys(d.trackingMap).length > 0)
        .map((d) => ({
          orderCampaignId: d.orderCampaignId,
          campaignName: d.target.campaignName,
          trackingMap: d.trackingMap!,
        }));
      if (inputs.length === 0) return { counts: {} };
      const result = await autoRegisterInvoiceReplies(inputs, {
        db: db as unknown as AutoRegisterDb,
        // 프록시 일 집계에서 화면 송장등록과 같은 dispatch 로 센다(proxy-usage.ts).
        dispatch: (requests) => runWithProxySource("dispatch", () => dispatchNaverProductOrders(requests)),
      });
      // 오너 슬랙 보고 — 실패해도 등록 결과는 그대로다(개수만 남긴다). 보고에는 캠페인 이름이 있어
      // 응답·레이더에는 `reports` 를 싣지 않는다.
      const { reports, ...numbers } = result;
      const text = formatAutoRegisterSlackReport(reports);
      const slack = text ? await postSlackNotification(text) : null;
      if (slack && !slack.sent) console.warn("[scan-invoice-replies] 슬랙 보고 실패:", slack.reason);
      const counts = { ...numbers, slackReported: slack?.sent ? 1 : 0 };
      // 사람 손이 필요한 회신이 생겼으면 레이더로 알린다(카드 줄도 그대로 남는다). 일부 주문만
      // 실패·제외된 경우도 포함한다 — 화면이라면 토스트가 주던 신호를 무인 크론에서는 레이더가 준다.
      const stopped = result.erroredReplies + result.blockedReplies;
      if (stopped > 0 || result.failCount > 0 || result.excludedCount > 0) {
        return {
          failed: true,
          failureReason: `자동 송장등록에 사람 확인이 필요합니다(멈춘 회신 ${stopped}건 · 실패 ${result.failCount}건 · 제외 ${result.excludedCount}건, 작업 기록 참조)`,
          counts,
        };
      }
      return { counts };
    },
  });
  return NextResponse.json(summary);
}

export const GET = withSystemTaskStatus("scan-invoice-replies", handler);
