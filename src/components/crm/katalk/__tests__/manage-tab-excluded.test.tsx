// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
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

  const show = () => render(<TooltipProvider><KatalkManageTab /></TooltipProvider>);
  const rowOf = async (name: RegExp) => within((await screen.findByText(name)).closest("tr")!);
  const pressed = (row: Awaited<ReturnType<typeof rowOf>>) =>
    row.getAllByRole("button").slice(-3).map((button) => `${button.textContent}:${button.getAttribute("aria-pressed")}`);
  const saved = (roomKey: string, status: string) =>
    waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        "/api/chat-room-mappings/manage",
        expect.objectContaining({ method: "PATCH", body: JSON.stringify({ source: "KAKAO_TXT", roomKey, status }) }),
      ),
    );

  it("모든 줄에 같은 버튼이 같은 순서로 있고 지금 상태만 눌려 있다", async () => {
    show();
    expect(pressed(await rowOf(/켜진 방/))).toEqual(["방법 바꾸기:null", "정지:false", "제외:false"]);
    expect(pressed(await rowOf(/끝난 방/))).toEqual(["방법 바꾸기:null", "정지:true", "제외:false"]);
    expect(pressed(await rowOf(/꺼진 방/))).toEqual(["방법 바꾸기:null", "정지:false", "제외:true"]);
  });

  it("멈춘 방은 상태 배지로 보이고 갱신 독촉과 방법 바꾸기를 막는다", async () => {
    show();
    const off = await rowOf(/꺼진 방/);
    expect(off.getAllByText("제외").filter((el) => !el.closest("button"))).toHaveLength(1);
    expect(off.queryByLabelText(/미갱신/)).toBeNull();
    expect((off.getByRole("button", { name: "방법 바꾸기" }) as HTMLButtonElement).disabled).toBe(true);
    const on = await rowOf(/켜진 방/);
    expect(on.getByText("수집")).toBeTruthy();
    expect(on.getByLabelText(/미갱신/)).toBeTruthy();
  });

  it("「정지」를 누르면 정지로, 다시 누르면 수집으로 저장한다", async () => {
    show();
    fireEvent.click((await rowOf(/켜진 방/)).getByRole("button", { name: "정지" }));
    await saved("1", "ENDED");
    fireEvent.click((await rowOf(/끝난 방/)).getByRole("button", { name: "정지" }));
    await saved("3", "ACTIVE");
  });

  it("폴더에서 빠져 멈춘 방의 「정지」는 풀리지 않는다", async () => {
    show();
    const stop = (await rowOf(/폴더에서 빠진 방/)).getByRole("button", { name: "정지" });
    expect(stop.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(stop);
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
  });
});
