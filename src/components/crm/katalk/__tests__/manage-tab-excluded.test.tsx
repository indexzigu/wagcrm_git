// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KatalkManageTab } from "../manage-tab";

const room = (roomKey: string, roomName: string, status: string) => ({
  id: roomKey, source: "KAKAO_TXT", roomKey, roomName, roomType: "GROUP", collectorType: "TXT_UPLOAD", status,
  entityType: null, entityId: null, entityName: null, campaignId: null, messageCount: null, mapped: true, folderPaused: roomName.startsWith("폴더"),
  lastSyncedAt: "2020-01-01T00:00:00Z",
});

describe("방 관리 — 정지와 제외 표시", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
      ok: true,
      json: async () => (url.includes("chat-room-mappings") ? { rooms: [room("1", "켜진 방", "ACTIVE"), room("2", "꺼진 방", "EXCLUDED"), room("3", "끝난 방", "ENDED"), room("4", "폴더에서 빠진 방", "ENDED")] } : {}),
    })));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("제외된 방은 「제외」 배지로 보이고 갱신 독촉과 담당 전환을 막는다", async () => {
    render(<KatalkManageTab />);
    const off = within((await screen.findByText("꺼진 방")).closest("tr")!);
    expect(off.getByText("제외").closest("[data-slot=badge]")).toBeTruthy();
    expect(off.queryByText("txt 업로드(직원)")).toBeNull();
    expect(off.queryByText(/미갱신/)).toBeNull();
    expect((off.getByRole("button", { name: "담당 전환" }) as HTMLButtonElement).disabled).toBe(true);
    expect((off.getByRole("button", { name: "다시 수집" }) as HTMLButtonElement).disabled).toBe(false);

    const ended = within(screen.getByText("끝난 방").closest("tr")!);
    expect(ended.getByText("정지").closest("[data-slot=badge]")).toBeTruthy();
    expect(ended.queryByText(/미갱신/)).toBeNull();
    expect(ended.getAllByRole("button").map((button) => button.textContent).slice(-2)).toEqual(["다시 수집", "제외"]);

    const paused = within(screen.getByText("폴더에서 빠진 방").closest("tr")!);
    expect(paused.getAllByRole("button").map((button) => button.textContent).slice(-2)).toEqual(["정지", "제외"]);

    const on = within(screen.getByText(/켜진 방/).closest("tr")!);
    expect(on.getByText("txt 업로드(직원)")).toBeTruthy();
    expect(on.getByText(/미갱신/)).toBeTruthy();
  });

  it("「정지」를 누르면 정지로 저장한다", async () => {
    render(<KatalkManageTab />);
    const on = within((await screen.findByText(/켜진 방/)).closest("tr")!);
    fireEvent.click(on.getByRole("button", { name: "정지" }));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        "/api/chat-room-mappings/manage",
        expect.objectContaining({ method: "PATCH", body: JSON.stringify({ source: "KAKAO_TXT", roomKey: "1", status: "ENDED" }) }),
      ),
    );
  });
});
