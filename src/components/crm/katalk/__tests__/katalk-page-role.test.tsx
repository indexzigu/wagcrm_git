// @vitest-environment jsdom
/**
 * 화면단 역할 분기 — 서버 게이트의 짝이다.
 *
 * 미들웨어만 막으면 operator 는 눌러도 실패하는 「방 관리」 탭을 보게 된다. 여기서 고정하는 것은 "막힌 곳으로 나가는 입구를 아예 안 그린다"
 * 이지 권한 경계가 아니다 — 경계는 `middleware-role-gate.test.ts` 가 담당한다.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ROLE_COOKIE } from "@/lib/auth-roles";

// CrmShell 은 머리 없는 스크롤 틀이다(오너 디자인 방침 2026-10-21) — 본문만 통과시킨다. 옛 대역은
// title·actions 를 그려 줬으나 그 속성은 이제 없다.
vi.mock("@/components/crm/crm-shell", () => ({
  CrmShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

// 업로드 탭은 파일 입력·드래그 영역이라 이 테스트의 관심사가 아니다 — 대신 「귀속 대상
// 지정」 권한이 어떻게 전달되는지만 관찰할 수 있게 대역을 세운다.
vi.mock("../upload-tab", () => ({
  KatalkUploadTab: () => <div data-testid="upload-tab" />,
}));
vi.mock("../archive-tab", () => ({
  KatalkArchiveTab: () => <div data-testid="archive-tab" />,
}));
vi.mock("../files-tab", () => ({
  KatalkFilesTab: () => <div data-testid="files-tab" />,
}));
vi.mock("../manage-tab", () => ({
  KatalkManageTab: () => <div data-testid="manage-tab" />,
}));

const { KatalkPage } = await import("../katalk-page");

const renderPage = () => render(<QueryClientProvider client={new QueryClient()}><KatalkPage /></QueryClientProvider>);

function setRoleCookie(value: string | null) {
  if (value === null) {
    document.cookie = `${ROLE_COOKIE}=; max-age=0; path=/`;
    return;
  }
  document.cookie = `${ROLE_COOKIE}=${value}; path=/`;
}

afterEach(() => {
  cleanup();
  setRoleCookie(null);
});

describe("KatalkPage — operator", () => {
  it("대화와 업로드는 보이고 방 관리 탭만 뺀다", async () => {
    setRoleCookie("operator");
    renderPage();

    await waitFor(() => expect(screen.queryByText("방 관리")).toBeNull());
    expect(screen.getByTestId("archive-tab")).toBeTruthy();
    expect(screen.getByText("업로드")).toBeTruthy();
    expect(screen.getByText("캠페인 자료")).toBeTruthy();
    expect(screen.queryByTestId("manage-tab")).toBeNull();
  });
});

describe("KatalkPage — admin", () => {
  it("역할 쿠키가 admin 이면 대화 보관함부터 연다", async () => {
    setRoleCookie("admin");
    renderPage();

    expect(await screen.findByTestId("archive-tab")).toBeTruthy();
    expect(screen.getByText("방 관리")).toBeTruthy();
    expect(screen.getByText("캠페인 자료")).toBeTruthy();
  });

  it("「캠페인 자료」 링크는 탭줄(첫 도구줄) 오른쪽에 있고 페이지 머리는 없다", async () => {
    setRoleCookie("admin");
    renderPage();

    const toolbar = await screen.findByTestId("katalk-toolbar");
    const link = screen.getByRole("link", { name: /캠페인 자료/ });
    expect(toolbar.contains(link)).toBe(true);
    expect(toolbar.contains(screen.getByText("방 관리"))).toBe(true);
    expect(toolbar.lastElementChild).toBe(link);
    expect(link.getAttribute("href")).toBe("/assets/archive");
    expect(document.querySelector("header, h1")).toBeNull();
    expect(screen.queryByText("카톡 기록")).toBeNull();
  });

  it("역할 쿠키가 없어도 기존 화면 그대로다 (미들웨어를 못 거친 경로 폴백)", async () => {
    renderPage();

    expect(await screen.findByText("방 관리")).toBeTruthy();
    expect(screen.getByText("캠페인 자료")).toBeTruthy();
  });
});
