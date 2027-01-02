// @vitest-environment jsdom
/** 목록 옆 정보 칸 — Esc 닫기, 포커스 되돌리기, 단계 이동의 두 번 누름 방지. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CampaignRow } from "@/lib/crm-types";
import { CampaignQuickPane } from "../campaign-quick-pane";
import { DockedPane } from "../docked-pane";

const pane = (onClose: () => void) => (
  <DockedPane label="정보" photo={null} title="제목" onClose={onClose} footer={null}>
    <p>내용</p>
  </DockedPane>
);

describe("DockedPane", () => {
  it("Esc 로 닫고 지금 고른 줄의 단추로 포커스를 돌려준다", () => {
    const onClose = vi.fn();
    render(
      <>
        <button type="button">처음 누른 줄</button>
        <div aria-current="true">
          <input type="checkbox" aria-label="고르기" />
          <button type="button">지금 줄</button>
        </div>
        {pane(onClose)}
      </>,
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "지금 줄" })).toHaveFocus();
  });

  it("키보드로 연 줄이면 칸으로 포커스를 옮기고, 그 밖에서는 그대로 둔다", () => {
    const row = (current: boolean) => (
      <div aria-current={current || undefined}>
        <button type="button">줄</button>
      </div>
    );
    const { rerender, unmount } = render(row(true));
    const button = screen.getByRole("button", { name: "줄" });
    // jsdom 은 「키보드로 온 포커스」를 구분하지 못한다 — 브라우저가 줄 답을 흉내 낸다.
    button.matches = (selector: string) => selector === ":focus-visible" || Element.prototype.matches.call(button, selector);
    button.focus();
    rerender(
      <>
        {row(true)}
        {pane(vi.fn())}
      </>,
    );
    expect(screen.getByRole("complementary", { name: "정보" })).toHaveFocus();
    unmount();

    render(
      <>
        {row(true)}
        <input aria-label="검색" autoFocus />
        {pane(vi.fn())}
      </>,
    );
    expect(screen.getByRole("textbox", { name: "검색" })).toHaveFocus();
  });

  it("글자를 쓰는 칸의 Esc 에는 닫히지 않는다", () => {
    const onClose = vi.fn();
    render(
      <>
        <input aria-label="검색" />
        {pane(onClose)}
      </>,
    );
    fireEvent.keyDown(screen.getByRole("textbox", { name: "검색" }), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("안쪽 창이 먼저 처리한 Esc 에는 닫히지 않는다", () => {
    const onClose = vi.fn();
    render(pane(onClose));
    const event = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    event.preventDefault();
    window.dispatchEvent(event);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("CampaignQuickPane 다음 단계 단추", () => {
  afterEach(() => vi.useRealTimers());
  const campaign = (over: Partial<CampaignRow> = {}) =>
    ({
      id: "c1",
      dealName: "데모 세럼",
      sellerName: "데모 셀러",
      status: "PREPARATION",
      salesChannel: "OWN_MALL",
      startDate: "2026-01-05",
      endDate: "2026-01-12",
      periodUnset: false,
      netMarginRate: 7,
      ...over,
    }) as CampaignRow;
  const view = (row: CampaignRow, onStatusChange: (id: string, status: string) => Promise<void>) => (
    <CampaignQuickPane campaign={row} onClose={vi.fn()} onOpenFull={vi.fn()} onStatusChange={onStatusChange} />
  );

  it("빠르게 두 번 눌러도 한 단계만 옮긴다", async () => {
    vi.useFakeTimers();
    const change = vi.fn(async () => {});
    const { rerender } = render(view(campaign(), change));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "판매중으로" })));
    expect(change).toHaveBeenCalledWith("c1", "ACTIVE");
    rerender(view(campaign({ status: "ACTIVE" }), change));
    fireEvent.click(screen.getByRole("button", { name: "판매마감으로" }));
    expect(change).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTime(1000));
    expect(screen.getByRole("button", { name: "판매마감으로" })).toBeEnabled();
  });

  it("정산을 시작하는 단계와 기간 미정 캠페인에는 단추가 없다", () => {
    const change = vi.fn(async () => {});
    const { rerender } = render(view(campaign({ status: "SETTLEMENT_WAIT" }), change));
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["", "전체 정보"]);
    rerender(view(campaign({ periodUnset: true }), change));
    expect(screen.queryByRole("button", { name: "판매중으로" })).toBeNull();
  });
});
