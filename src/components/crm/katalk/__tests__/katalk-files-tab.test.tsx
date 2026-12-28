// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ArchiveFile, ArchiveRoom } from "@/lib/kakao/archive-types";

vi.mock("@/components/crm/crm-shell", () => ({ CrmShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("../upload-tab", () => ({ KatalkUploadTab: () => <div>올리기 화면</div> }));
vi.mock("../manage-tab", () => ({ KatalkManageTab: () => <div>방 관리 화면</div> }));
vi.mock("../archive-tab", () => ({
  KatalkArchiveTab: ({ query, initial }: { query: string; initial?: object }) => <div data-testid="talk">{JSON.stringify({ query, initial })}</div>,
}));
const { KatalkPage } = await import("../katalk-page");

const room = (roomKey: string, entityName: string): ArchiveRoom => ({
  source: "KAKAO", roomKey, name: `${entityName} 방`, entityType: "PARTNER", entityId: roomKey, entityName, ended: false, lastAt: "", lastText: "", count: 1,
});
const file = (roomKey: string, name: string): ArchiveFile => ({ recordId: `rec-${name}`, source: "KAKAO", roomKey, sentAt: "2026-12-02T00:00:00Z", sender: null, name });
const rooms = [room("1", "가나상사"), room("2", "다라물산")];
let files: ArchiveFile[] | null;
const fetchMock = vi.fn(async (url: string) =>
  url.includes("/rooms") ? Response.json(rooms) : files ? Response.json({ files, more: false }) : Response.json({ error: "x" }, { status: 500 }),
);

beforeEach(() => {
  files = [file("1", "단가표.xlsx"), file("2", "시안.pdf")];
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const openTab = (name: string) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
async function openFiles() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } })}><KatalkPage /></QueryClientProvider>);
  openTab("파일");
}

it("파일을 누르면 받은 대화로 가고, 돌아오면 고른 업체가 남아 있다", async () => {
  await openFiles();
  fireEvent.click(await screen.findByRole("button", { name: /다라물산/ }));
  expect(screen.queryByText("단가표.xlsx")).toBeNull();
  fireEvent.click(screen.getByText("시안.pdf"));
  expect(screen.getByTestId("talk").textContent).toBe(JSON.stringify({ query: "", initial: { id: "KAKAO/2", recordId: "rec-시안.pdf" } }));
  openTab("파일");
  expect(screen.queryByText("단가표.xlsx")).toBeNull();
  openTab("대화");
  expect(screen.getByTestId("talk").textContent).toBe(JSON.stringify({ query: "" }));
});

it("방 관리나 업로드에서 돌아오면 목록을 새로 읽는다", async () => {
  await openFiles();
  await screen.findByText("시안.pdf");
  openTab("방 관리");
  files = [file("1", "단가표.xlsx")];
  openTab("파일");
  await waitFor(() => expect(screen.queryByText("시안.pdf")).toBeNull());
});

it("받은 파일이 없을 때와 불러오지 못했을 때를 가른다", async () => {
  files = [];
  await openFiles();
  expect(await screen.findByText("받은 파일 없음")).toBeTruthy();
  cleanup();
  files = null;
  await openFiles();
  expect(await screen.findByText("파일 목록을 불러오지 못했습니다.")).toBeTruthy();
});
