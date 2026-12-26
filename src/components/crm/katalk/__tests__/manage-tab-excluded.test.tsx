// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KatalkManageTab } from "../manage-tab";

const room = (roomKey: string, roomName: string, excluded: boolean) => ({
  id: roomKey, source: "KAKAO_TXT", roomKey, roomName, roomType: "GROUP", collectorType: "TXT_UPLOAD", excluded,
  entityType: null, entityId: null, entityName: null, campaignId: null, messageCount: null, mapped: true,
  lastSyncedAt: "2020-01-01T00:00:00Z",
});

describe("방 관리 — 제외된 방 표시", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
      ok: true,
      json: async () => (url.includes("chat-room-mappings") ? { rooms: [room("1", "켜진 방", false), room("2", "꺼진 방", true)] } : {}),
    })));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("제외된 방은 「제외」 배지로 보이고 갱신 독촉과 담당 전환을 막는다", async () => {
    render(<KatalkManageTab />);
    const off = within((await screen.findByText("꺼진 방")).closest("tr")!);
    expect(off.getByText("제외")).toBeTruthy();
    expect(off.queryByText("txt 업로드(직원)")).toBeNull();
    expect(off.queryByText(/미갱신/)).toBeNull();
    expect((off.getByRole("button", { name: "담당 전환" }) as HTMLButtonElement).disabled).toBe(true);
    expect((off.getByRole("button", { name: "제외 해제" }) as HTMLButtonElement).disabled).toBe(false);

    const on = within(screen.getByText(/켜진 방/).closest("tr")!);
    expect(on.getByText("txt 업로드(직원)")).toBeTruthy();
    expect(on.getByText(/미갱신/)).toBeTruthy();
  });
});
