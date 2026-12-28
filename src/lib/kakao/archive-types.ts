/** 카톡 대화 보관함이 서버에서 받는 값. */
export type ArchiveRoom = {
  source: string;
  roomKey: string;
  name: string;
  entityType: "PARTNER" | "SELLER" | null;
  entityId: string | null;
  entityName: string | null;
  /** 거래가 끝나 새 대화를 모으지 않는 방. */
  ended: boolean;
  lastAt: string;
  lastText: string;
  count: number;
};

export type ArchiveMessage = {
  id: string;
  sentAt: string;
  sender: string | null;
  /** 저장된 그대로의 글. 가린 자리는 그릴 때 우리말로 바꾼다(`splitText`). */
  text: string;
  files: string[];
};

/** 방 하나에 나온 파일이나 링크. 누르면 `recordId` 의 대화로 간다. */
export type ArchiveAttachment = { recordId: string; sentAt: string; label: string };

export type ArchiveMonth = {
  month: string;
  months: string[];
  messages: ArchiveMessage[];
};

export type ArchiveAttachments = { files: ArchiveAttachment[]; links: ArchiveAttachment[]; more: boolean };

/** 모든 방에서 나온 파일 하나. */
export type ArchiveFile = { recordId: string; source: string; roomKey: string; sentAt: string; sender: string | null; name: string };
export type ArchiveFiles = { files: ArchiveFile[]; more: boolean };

export type ArchiveKind = "talk" | "file" | "link";
export type ArchivePeriod = "all" | "quarter" | "year";

export type ArchiveHit = {
  recordId: string;
  source: string;
  roomKey: string;
  sentAt: string;
  sender: string | null;
  text: string;
  before: string | null;
  after: string | null;
};

export type ArchiveSearch = {
  counts: Record<ArchiveKind, number>;
  /** 최근 것만 세어 실제로는 더 있을 수 있는가. */
  capped: Record<ArchiveKind, boolean>;
  /** 방별 전체 건수. `방 구분/방 번호` 로 찾는다. */
  roomCounts: Record<string, number>;
  hits: ArchiveHit[];
  nextOffset: number | null;
};

export const roomId = ({ source, roomKey }: { source: string; roomKey: string }) => `${source}/${roomKey}`;
