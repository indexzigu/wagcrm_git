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
    row.getAllByRole("button", { name: /(정지|제외)$/ }).map((button) => `${button.textContent}:${button.getAttribute("aria-pressed")}`);
  const saved = (roomKey: string, status: string) =>
    waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        "/api/chat-room-mappings/manage",
        expect.objectContaining({ method: "PATCH", body: JSON.stringify({ source: "KAKAO_TXT", roomKey, status }) }),
      ),
    );

  it("모든 줄에 같은 버튼이 같은 순서로 있고 지금 상태만 눌려 있다", async () => {
    show();
    expect(pressed(await rowOf(/켜진 방/))).toEqual(["정지:false", "제외:false"]);
    expect(pressed(await rowOf(/끝난 방/))).toEqual(["정지:true", "제외:false"]);
    expect(pressed(await rowOf(/꺼진 방/))).toEqual(["정지:false", "제외:true"]);
  });

  it("방 형식은 따로 한 열이고, 멈춘 방은 갱신 독촉이 없고 수집 방법을 못 바꾼다", async () => {
    show();
    const off = await rowOf(/꺼진 방/);
    expect(off.getAllByRole("cell").map((cell) => cell.textContent).slice(0, 2)).toEqual(["꺼진 방", "그룹"]);
    expect(off.getAllByRole("cell").at(-2)?.textContent).toBe("제외");
    expect(off.queryByLabelText(/미갱신/)).toBeNull();
    expect((off.getByRole("combobox", { name: "꺼진 방 수집 방법" }) as HTMLButtonElement).disabled).toBe(true);
    const on = await rowOf(/켜진 방/);
    expect(on.getAllByRole("cell").at(-2)?.textContent).toBe("수집");
    expect(on.getByLabelText(/미갱신/)).toBeTruthy();
  });

  it("「정지」를 누르면 정지로, 다시 누르면 수집으로 저장한다", async () => {
    show();
    fireEvent.click((await rowOf(/켜진 방/)).getByRole("button", { name: /정지$/ }));
    await saved("1", "ENDED");
    fireEvent.click((await rowOf(/끝난 방/)).getByRole("button", { name: /정지$/ }));
    await saved("3", "ACTIVE");
  });

  it("폴더에서 빠져 멈춘 방은 「정지」가 눌려 있지 않고, 누르면 정지로 굳는다", async () => {
    show();
    const paused = await rowOf(/폴더에서 빠진 방/);
    expect(pressed(paused)).toEqual(["정지:false", "제외:false"]);
    fireEvent.click(paused.getByRole("button", { name: /정지$/ }));
    await saved("4", "ENDED");
  });

  it("목록을 못 불러오면 빈 목록이라 하지 않고 다시 부를 수 있게 한다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })));
    show();
    expect(await screen.findByText("방 목록을 불러오지 못했습니다.")).toBeTruthy();
    expect(screen.queryByText("모으는 방이 없습니다")).toBeNull();
  });
});
