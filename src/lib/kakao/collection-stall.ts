/**
 * 카톡 수집이 「정상으로 끝났지만 새 대화가 없는」 상태를 판정한다.
 *
 * 맥의 카카오톡이 로그아웃되면 수집 잡은 성공(종료코드 0)으로 끝나고 새 대화만 0건이 된다 —
 * 기록만 보면 정상이라 며칠씩 아무도 모른다. 그래서 건수가 아니라 **마지막 대화의 나이**로 본다.
 * ⛔ 「이번 회차 신규 0건」으로 바꾸지 말 것 — 같은 날 한 번 더 돌리면 정상이어도 0건이라 헛알림이 난다.
 */

const HOUR_MS = 60 * 60 * 1000;

/**
 * 하루(24시간)보다 짧게 잡는다. 수집은 하루 한 번이라, 직전 회차 직후에 끊기면 다음 회차 때 나이가
 * 24시간 언저리에 걸려 알림이 하루 더 늦어진다. 평소 아침 회차의 나이는 몇 시간이라 겹치지 않는다.
 */
export const COLLECTION_STALL_HOURS = 20;

export type CollectionReport = {
  /** 맥의 카톡 대화를 읽어 오는 단계가 성공했는가. */
  syncOk: boolean;
  /** 맥에 모인 대화 중 가장 최근 것의 시각(모든 방 기준). 읽지 못했으면 null. */
  latestMessageAt: string | null;
};

/** 알릴 것이 있으면 슬랙에 보낼 글, 없으면 null. */
export function buildCollectionStallAlert(report: CollectionReport, now: Date): string | null {
  if (!report.syncOk || report.latestMessageAt === null) {
    return "🙋 오늘 카톡 대화를 읽어 오지 못했어요. 맥에서 카카오톡이 켜져 있고 로그인돼 있는지 확인해 주세요.";
  }
  const hours = Math.floor((now.getTime() - new Date(report.latestMessageAt).getTime()) / HOUR_MS);
  if (hours < COLLECTION_STALL_HOURS) return null;
  return `🙋 카톡 새 대화가 ${hours}시간째 들어오지 않아요. 맥의 카카오톡이 로그아웃됐을 수 있으니 다시 로그인해 주세요. 로그인하면 다음 수집 때 밀린 대화를 이어서 가져와요.`;
}
