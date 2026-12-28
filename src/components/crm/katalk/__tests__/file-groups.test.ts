import { describe, expect, it } from "vitest";
import type { ArchiveFile, ArchiveRoom } from "@/lib/kakao/archive-types";
import { UNLINKED, countOwners, fileKindOf, groupByMonth, matchName, toFileRows } from "../file-groups";

const room = (roomKey: string, entityName: string | null): ArchiveRoom => ({
  source: "KAKAO", roomKey, name: `방 ${roomKey}`, entityType: entityName ? "PARTNER" : null, entityId: entityName, entityName, ended: false, lastAt: "", lastText: "", count: 1,
});
const file = (roomKey: string, name: string, sentAt: string): ArchiveFile => ({ recordId: name, source: "KAKAO", roomKey, sentAt, sender: null, name });

const rows = toFileRows(
  [
    file("3", "공지.pdf", "2026-12-03T00:00:00Z"),
    file("1", "12월 단가표.xlsx", "2026-12-02T00:00:00Z"),
    file("2", "발주서.ZIP", "2026-11-30T15:00:00Z"),
    file("1", "시안.png", "2026-11-30T14:59:00Z"),
    file("없는 방", "버림.pdf", "2026-11-01T00:00:00Z"),
  ],
  [room("1", "가나상사"), room("2", "가나상사"), room("3", null)],
);

describe("파일 묶기", () => {
  it("같은 업체의 방은 하나로 세고, 연결 안 한 방은 맨 아래에 둔다", () => {
    expect(countOwners(rows).map(({ name, count }) => [name, count])).toEqual([["가나상사", 3], [UNLINKED.name, 1]]);
  });
  it("달은 한국 시간으로 나눈다", () => {
    expect(groupByMonth(rows).map(({ month, rows: list }) => [month, list.length])).toEqual([["2026-12", 3], ["2026-11", 1]]);
  });
  it("종류는 대소문자를 가리지 않고, 모르는 확장자는 이미지·영상으로 본다", () => {
    expect(rows.map(({ name }) => fileKindOf(name))).toEqual(["pdf", "sheet", "zip", "media"]);
  });
  it("찾는 말이 이름에 모두 있어야 한다", () => {
    expect(matchName(rows, "단가표 12월").map(({ name }) => name)).toEqual(["12월 단가표.xlsx"]);
    expect(matchName(rows, "")).toHaveLength(4);
  });
});
