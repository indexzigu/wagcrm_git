/**
 * 대화방의 수집 상태 SSOT. DB 에는 `ChatRoomMapping.excluded` 와 `excludedBy` 두 칸으로 남는다.
 *
 * - 정지: 거래가 끝난 방. 새 대화를 모으지 않고, 모아 둔 대화는 보관함에서 계속 본다.
 * - 제외: 업무와 상관없는 방. 모으지도 보여 주지도 않는다.
 *
 * 매일 수집은 `excluded` 만 보고 거르므로 둘 다 걸러진다(`listWithCursors`).
 */
export type RoomStatus = "ACTIVE" | "ENDED" | "EXCLUDED";

/**
 * 수집을 멈춘 까닭. 멈추지 않은 방은 null.
 * ENDED(정지)·MANUAL(제외)은 방 관리에서 직접 고른 것이라 카톡 폴더 정합이 되살리지 않는다.
 * FOLDER 는 수집 폴더에서 빠져 저절로 멈춘 것이라 폴더에 다시 넣으면 살아난다.
 */
export type ChatRoomExcludedBy = "MANUAL" | "ENDED" | "FOLDER";

export const ROOM_STATUS_LABELS: Record<RoomStatus, string> = { ACTIVE: "수집", ENDED: "정지", EXCLUDED: "제외" };

/** 모아 둔 대화를 계속 보여 주는 까닭. 여기 없는 값(까닭이 적히지 않은 옛 제외 포함)은 제외로 본다. */
const ENDED_REASONS: readonly (string | null)[] = ["ENDED", "FOLDER"] satisfies ChatRoomExcludedBy[];

export function roomStatusOf({ excluded, excludedBy }: { excluded: boolean; excludedBy: string | null }): RoomStatus {
  if (!excluded) return "ACTIVE";
  return ENDED_REASONS.includes(excludedBy) ? "ENDED" : "EXCLUDED";
}

/** 방 관리에서 고른 상태를 DB 두 칸으로. */
export const ROOM_STATUS_FIELDS: Record<RoomStatus, { excluded: boolean; excludedBy: ChatRoomExcludedBy | null }> = {
  ACTIVE: { excluded: false, excludedBy: null },
  ENDED: { excluded: true, excludedBy: "ENDED" },
  EXCLUDED: { excluded: true, excludedBy: "MANUAL" },
};
