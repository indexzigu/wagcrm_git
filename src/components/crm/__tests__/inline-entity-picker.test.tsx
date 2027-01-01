// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InlineEntityPicker } from "../inline-entity-picker";

beforeEach(() => {
  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: () => Promise.resolve({ results: [{ id: "s1", name: "가온", snsType: "INSTAGRAM", snsHandle: "gaon" }] }),
  }) as never;
});
afterEach(cleanup);

function setup() {
  const onSelect = vi.fn();
  render(
    <>
      <InlineEntityPicker label="셀러" entityType="seller" onSelect={onSelect} />
      <button type="button">다음</button>
    </>,
  );
  const input = screen.getByRole("textbox", { name: /^셀러/ });
  fireEvent.focus(input);
  return { input, onSelect };
}
const list = () => screen.queryByRole("group", { name: "셀러 목록" });

describe("InlineEntityPicker", () => {
  it("한 번 누르면 고르고 목록이 접힌다", async () => {
    const { onSelect } = setup();
    fireEvent.click(await screen.findByText("가온"));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "s1" }));
    expect(list()).toBeNull();
  });

  it("Esc 는 목록만 닫고 바깥 창으로 전해지지 않는다", async () => {
    const { input } = setup();
    await screen.findByText("가온");
    const outer = vi.fn();
    document.addEventListener("keydown", outer, true);
    fireEvent.keyDown(input, { key: "Escape" });
    document.removeEventListener("keydown", outer, true);
    expect(outer).not.toHaveBeenCalled();
    await waitFor(() => expect(list()).toBeNull());
  });

  it("목록 줄에서 Esc 를 눌러도 다시 열리지 않는다", async () => {
    const { input } = setup();
    await screen.findByText("가온");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(list()).toBeNull();
  });

  it("마우스로 바깥을 누르면 클릭이 끝난 뒤에 접힌다", async () => {
    const { input } = setup();
    await screen.findByText("가온");
    const next = screen.getByRole("button", { name: "다음" });
    fireEvent.pointerDown(next);
    fireEvent.blur(input, { relatedTarget: next });
    expect(list()).not.toBeNull();
    fireEvent.click(next);
    expect(list()).toBeNull();
  });
});
