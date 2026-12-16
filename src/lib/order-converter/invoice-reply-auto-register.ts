/**
 * 송장 회신 **자동 등록** — 발주 자동화 2단계(오너 요청 2026-12-15: 「뉴트리원 회신 오면 송장등록 자동 진행」).
 *
 * 크론 `scan-invoice-replies` 가 새로 감지한 회신 중, 자동 등록을 켠 거래처 양식의 것만 받아
 * 화면의 「송장회신 → 발송처리」와 같은 일을 사람 손 없이 한다. 감지 본체(`invoice-reply-scan.ts`)는
 * 그대로 읽기 전용이고, 네이버로 나가는 쓰기는 전부 이 모듈 하나에 있다.
 *
 * ## 켜진 거래처
 *
 * {@link AUTO_REGISTER_TEMPLATES} 에 든 거래처 양식(`OrderCampaign.template`)만. 나머지는 1단계처럼
 * 감지만 하고 화면의 「송장회신」 버튼을 기다린다. 늘리려면 이 목록에 양식 키를 더한다.
 *
 * ## 사람이 하던 확인을 대신하는 방벽 — 하나라도 걸리면 **아무것도 네이버로 보내지 않는다**
 *
 * - 같은 메일은 한 번만 — 호출부가 **처음 기록된** 감지만 넘긴다(유니크 키 = 캠페인 × Message-ID).
 * - 택배사를 하나라도 못 읽으면 전량 중단 — 화면이라면 운영자에게 묻는 자리다(오너 확정 2026-10-05:
 *   기본 택배사 없음). 작업 기록에 실패로 남기고, 카드의 「송장 회신 도착」 줄이 그대로 남아 버튼으로 처리한다.
 * - 네이버 상품주문번호 꼴이 아닌 줄(사은품 가상 번호 등)은 화면과 같이 뺀다.
 * - 이 캠페인 발주요청으로 나간 주문(`OrderFulfillmentState.campaignId`)이 아닌 줄은 뺀다 — 화면에는 없는
 *   추가 방벽이다. 사람이 미리보기로 보던 「이 파일이 이 캠페인 것인가」를 기계가 대신 확인한다.
 * - 네이버 쪽에서는 배송대기(PAYED·PRODUCT_READY)인 주문만 제출된다(`naver-dispatch-core.ts`).
 *
 * ## 기록
 *
 * ⚠️ 감지 기록을 먼저 저장한 뒤 보낸다 — 보내는 도중 서버가 죽으면 그 메일은 다시 자동 등록되지 않는다
 *    (중복 발송보다 낫다는 선택). 그때도 주문은 배송대기로 남아 카드의 「송장 회신 도착」 줄이 보이므로
 *    「송장회신」 버튼으로 마저 처리한다.
 *
 * 결과는 화면 버튼과 같은 `REGISTER_INVOICE` 작업 기록으로 남는다(actor = {@link AUTO_REGISTER_ACTOR}).
 * 로그·응답에는 주소·제목·송장번호·셀러명을 싣지 않는다(P0) — 개수와 캠페인 id 뿐이다.
 */

import type { TrackingData } from './order-parser';
import { isNaverProductOrderId } from './naver-order-id';
import { buildNaverDispatchRequests, type TrackingRecord } from './courier-code';
import { buildRegisterInvoiceLog } from './action-log';
import type { NaverDispatchResult } from './naver-dispatch-core';

/** 자동 등록을 켠 거래처 양식 키. 뉴트리원 = `nutrione`(오너 요청 2026-12-15). */
export const AUTO_REGISTER_TEMPLATES: ReadonlySet<string> = new Set(['nutrione']);

/**
 * 긴급 끄기 — 환경변수 `INVOICE_AUTO_REGISTER_DISABLED` 가 **정의돼 있으면**(빈 문자열 포함) 자동 등록이 꺼진다.
 * 서버 env 에 더하고 앱을 재시작하면 코드 배포 없이 멈춘다. 호출마다 읽는다(모듈 상수 아님).
 * 꺼진 동안 도착한 회신은 감지만 기록되고 나중에 켜도 자동 처리되지 않는다 — 화면의 「송장회신」 버튼으로 처리한다.
 */
export function isAutoRegisterDisabled(): boolean {
  return process.env.INVOICE_AUTO_REGISTER_DISABLED !== undefined;
}

export function isAutoRegisterTemplate(template: string | null | undefined): boolean {
  return !isAutoRegisterDisabled() && !!template && AUTO_REGISTER_TEMPLATES.has(template);
}

/** 꺼진 동안 도착한, 켜진 거래처 양식 회신의 수 — 레이더 지표용(실패가 아니다). */
export function countReplyDetectedWhileDisabled(created: ReadonlyArray<{ target: { template?: string | null } }>): number {
  return created.filter((d) => !!d.target.template && AUTO_REGISTER_TEMPLATES.has(d.target.template)).length;
}

/** 작업 기록의 actor — 사람(이메일)과 구분된다. */
export const AUTO_REGISTER_ACTOR = 'AUTO:scan-invoice-replies';

/** 화면과 같은 청크(네이버 요청 1회당 건수). */
const DISPATCH_CHUNK_SIZE = 20;

/** 한 회신에서 자동으로 보낼 상한 — 넘으면 사람이 보도록 보내지 않는다(데이터 결함 폭주 방벽). */
export const MAX_AUTO_DISPATCH_PER_REPLY = 500;

export interface AutoRegisterDb {
  orderFulfillmentState: {
    findMany: (args: any) => Promise<Array<{ productOrderId: string; campaignId: string | null }>>;
  };
  orderActionLog: {
    create: (args: any) => Promise<unknown>;
  };
}

export interface AutoRegisterInput {
  orderCampaignId: string;
  campaignName: string;
  trackingMap: Record<string, TrackingData>;
}

export type AutoRegisterOutcome =
  | { kind: 'dispatched'; successCount: number; failCount: number; skipCount: number; excludedCount: number }
  | { kind: 'blocked'; reason: string }
  | { kind: 'error'; reason: string };

export interface AutoRegisterDeps {
  db: AutoRegisterDb;
  dispatch: (requests: any[]) => Promise<NaverDispatchResult>;
  now?: Date;
}

type Row = { productOrderId?: string; reason?: string };

/** 회신 한 통을 등록한다. 결과와 상관없이 작업 기록을 한 줄 남긴다(기록 실패는 결과를 바꾸지 않는다). */
export async function autoRegisterInvoiceReply(input: AutoRegisterInput, deps: AutoRegisterDeps): Promise<AutoRegisterOutcome> {
  const now = deps.now ?? new Date();
  const campaign = { id: input.orderCampaignId, name: input.campaignName };

  const records: TrackingRecord[] = Object.keys(input.trackingMap).map((id) => ({
    id,
    courier: input.trackingMap[id].택배사,
    tracking: input.trackingMap[id].송장번호,
  }));

  const skipped: Row[] = [];
  const naverRecords: TrackingRecord[] = [];
  for (const r of records) {
    if (isNaverProductOrderId(r.id)) naverRecords.push(r);
    else skipped.push({ productOrderId: r.id, reason: '사은품(네이버 미제출)' });
  }

  const writeLog = async (args: {
    successCount: number;
    failCount: number;
    skipCount: number;
    failed?: Row[];
    skipped?: Row[];
    firstFailReason?: string | null;
  }) => {
    const log = buildRegisterInvoiceLog({ campaign, ...args, fileName: '송장회신(자동)' });
    try {
      await deps.db.orderActionLog.create({
        data: { ...log, details: log.details ?? undefined, actor: AUTO_REGISTER_ACTOR },
      });
    } catch (error) {
      console.warn('[invoice-reply-auto-register] 작업 기록 실패:', error instanceof Error ? error.message : String(error));
    }
  };

  const block = async (reason: string): Promise<AutoRegisterOutcome> => {
    // failCount 를 1 이상으로 둬야 작업 기록 배지가 「실패」로 보인다 — 사람이 처리해야 한다는 신호.
    await writeLog({
      successCount: 0,
      failCount: Math.max(1, naverRecords.length),
      skipCount: skipped.length,
      skipped,
      firstFailReason: `자동 등록 중단: ${reason}. 「송장회신」 버튼으로 직접 처리하세요`,
    });
    return { kind: 'blocked', reason };
  };

  if (naverRecords.length === 0) return block('네이버 상품주문번호가 없습니다');
  if (naverRecords.length > MAX_AUTO_DISPATCH_PER_REPLY) {
    return block(`송장이 ${naverRecords.length}건으로 자동 상한(${MAX_AUTO_DISPATCH_PER_REPLY}건)을 넘습니다`);
  }

  // 이 캠페인 발주요청으로 나간 주문만.
  const states = await deps.db.orderFulfillmentState.findMany({
    where: { productOrderId: { in: naverRecords.map((r) => r.id.trim()) }, poRequestedAt: { not: null } },
    select: { productOrderId: true, campaignId: true },
  });
  const mine = new Set(states.filter((s) => s.campaignId === input.orderCampaignId).map((s) => s.productOrderId));
  const sendRecords: TrackingRecord[] = [];
  for (const r of naverRecords) {
    if (mine.has(r.id.trim())) sendRecords.push(r);
    else skipped.push({ productOrderId: r.id, reason: '이 캠페인 발주요청 기록 없음(자동 등록 제외)' });
  }
  if (sendRecords.length === 0) return block('회신 주문이 이 캠페인 발주요청 기록과 하나도 맞지 않습니다');

  const built = buildNaverDispatchRequests(sendRecords, now.toISOString());
  if (!built.ok) return block(built.message);

  let successCount = 0;
  let failCount = 0;
  let skipCount = 0;
  const failed: Row[] = [];
  let firstFailReason: string | null = null;
  for (let i = 0; i < built.requests.length; i += DISPATCH_CHUNK_SIZE) {
    const chunk = built.requests.slice(i, i + DISPATCH_CHUNK_SIZE);
    try {
      const result = await deps.dispatch(chunk);
      if (!result.ok) {
        failCount += chunk.length;
        firstFailReason ??= result.error;
        for (const c of chunk) failed.push({ productOrderId: c.productOrderId, reason: result.error });
        continue;
      }
      successCount += result.successCount;
      failCount += result.failCount;
      skipCount += result.skipCount;
      failed.push(...result.failed);
      skipped.push(...result.skipped);
      if (result.failCount > 0) firstFailReason ??= result.firstFailReason;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      failCount += chunk.length;
      firstFailReason ??= reason;
      for (const c of chunk) failed.push({ productOrderId: c.productOrderId, reason });
    }
  }

  await writeLog({
    successCount,
    failCount,
    // 화면과 같이 사은품·제외분까지 기록에 싣는다(전량 대사용).
    skipCount: skipped.length,
    failed,
    skipped,
    firstFailReason,
  });

  if (successCount === 0 && failCount > 0) return { kind: 'error', reason: firstFailReason ?? '송장등록 실패' };
  return { kind: 'dispatched', successCount, failCount, skipCount, excludedCount: naverRecords.length - sendRecords.length };
}

export interface AutoRegisterRunSummary {
  attempted: number;
  dispatchedReplies: number;
  blockedReplies: number;
  erroredReplies: number;
  successCount: number;
  failCount: number;
  /** 이 캠페인 발주요청 기록이 없어 보내지 않은 주문 수(사람 확인 대상). */
  excludedCount: number;
  /**
   * 회신별 결과 — 오너 슬랙 보고용({@link formatAutoRegisterSlackReport}). 캠페인 이름이 들어 있으므로
   * ⛔ 크론 응답·레이더 기록·로그에 싣지 말 것(호출부가 개수만 꺼내 쓴다).
   */
  reports: Array<{ campaignName: string; outcome: AutoRegisterOutcome }>;
}

/** 새로 감지된 회신 여러 통을 차례로 등록한다(캠페인마다 독립 — 한 통의 실패가 나머지를 막지 않는다). */
export async function autoRegisterInvoiceReplies(
  inputs: readonly AutoRegisterInput[],
  deps: AutoRegisterDeps,
): Promise<AutoRegisterRunSummary> {
  const summary: AutoRegisterRunSummary = {
    attempted: 0,
    dispatchedReplies: 0,
    blockedReplies: 0,
    erroredReplies: 0,
    successCount: 0,
    failCount: 0,
    excludedCount: 0,
    reports: [],
  };
  // 이중 방어 — 호출부가 걸러도, 꺼져 있으면 여기서도 아무것도 쓰지 않는다.
  if (isAutoRegisterDisabled()) return summary;
  for (const input of inputs) {
    summary.attempted += 1;
    let outcome: AutoRegisterOutcome;
    try {
      outcome = await autoRegisterInvoiceReply(input, deps);
    } catch (error) {
      outcome = { kind: 'error', reason: error instanceof Error ? error.message : String(error) };
    }
    summary.reports.push({ campaignName: input.campaignName, outcome });
    if (outcome.kind === 'dispatched') {
      summary.dispatchedReplies += 1;
      summary.successCount += outcome.successCount;
      summary.failCount += outcome.failCount;
      summary.excludedCount += outcome.excludedCount;
    } else if (outcome.kind === 'blocked') {
      summary.blockedReplies += 1;
    } else {
      summary.erroredReplies += 1;
      console.warn('[invoice-reply-auto-register] 자동 등록 실패:', input.orderCampaignId);
    }
  }
  return summary;
}

/**
 * 오너 슬랙 보고 한 통(오너 요청 2026-12-15: 「슬랙에도 처리 완료 보고」). 회신이 없으면 null.
 * 받는 사람은 오너 한 명(DM)이라 캠페인 이름을 싣는다. 송장번호는 싣지 않는다 — 단 멈춤·실패 사유는
 * 네이버 오류 문구를 그대로 옮기므로 주문번호가 섞일 수 있다(오너 본인만 받는 DM 이라 허용).
 */
export function formatAutoRegisterSlackReport(
  reports: ReadonlyArray<{ campaignName: string; outcome: AutoRegisterOutcome }>,
): string | null {
  if (reports.length === 0) return null;
  const lines = reports.map(({ campaignName, outcome }) => {
    if (outcome.kind === 'dispatched') {
      const extra = [
        outcome.failCount > 0 ? `실패 ${outcome.failCount}건` : '',
        outcome.skipCount > 0 ? `네이버가 건너뛴 주문 ${outcome.skipCount}건(이미 발송됨 등)` : '',
        outcome.excludedCount > 0 ? `이 캠페인 발주 기록에 없어 뺀 주문 ${outcome.excludedCount}건` : '',
      ].filter(Boolean);
      const needsHand = outcome.successCount === 0 || outcome.failCount > 0 || outcome.excludedCount > 0;
      const icon = needsHand ? ':warning:' : ':white_check_mark:';
      const detail = extra.length > 0 ? ` (${extra.join(', ')})` : '';
      const ask = needsHand ? '. 남은 건은 「송장회신」 버튼으로 확인해 주세요' : '';
      return `${icon} *${slackEscape(campaignName)}* 송장 ${outcome.successCount}건 네이버 발송처리 완료${detail}${ask}`;
    }
    const verb = outcome.kind === 'blocked' ? '멈춤' : '실패';
    return `:no_entry: *${slackEscape(campaignName)}* 송장 자동 등록 ${verb}: ${slackEscape(outcome.reason)}. 「송장회신」 버튼으로 직접 처리해 주세요`;
  });
  return ['*송장 회신 자동 등록 결과*', ...lines].join('\n');
}

/** 슬랙 mrkdwn 제어 문자(`&`·`<`·`>`)를 이스케이프한다 — 이름에 섞여도 링크·멘션으로 읽히지 않게. */
function slackEscape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
