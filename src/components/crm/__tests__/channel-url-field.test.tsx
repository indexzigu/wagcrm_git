// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ChannelUrlField } from "../channel-url-field";

afterEach(cleanup);

const MOVED = { name: /채널을 옮겼어요/ };

function setup(snsType: string, address: string) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
  global.fetch = fetchMock as never;
  const onInfoApplied = vi.fn();
  render(<ChannelUrlField initialUrl="" sellerId="s1" snsType={snsType} onInfoApplied={onInfoApplied} />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: address } });
  const save = async () => {
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
    await waitFor(() => expect(onInfoApplied).toHaveBeenCalled());
    return JSON.parse(String(fetchMock.mock.calls[0][1].body));
  };
  return { save, onInfoApplied };
}

describe("ChannelUrlField — 아는 채널이 아닌 주소", () => {
  it("그냥 저장하면 주소만 바뀌고 채널 종류와 아이디는 남는다", async () => {
    const { save, onInfoApplied } = setup("INSTAGRAM", "https://linktr.ee/demo");
    expect(await save()).toEqual({ channelUrl: "https://linktr.ee/demo" });
    expect(onInfoApplied).toHaveBeenCalledWith({ channelUrl: "https://linktr.ee/demo" });
  });

  it("채널을 옮겼다고 고르면 종류와 아이디도 바뀐다", async () => {
    const { save } = setup("INSTAGRAM", "https://www.tiktok.com/@demo");
    fireEvent.click(screen.getByRole("checkbox", MOVED));
    expect(await save()).toEqual({
      channelUrl: "https://www.tiktok.com/@demo",
      snsType: "OTHER",
      snsHandle: "tiktok.com/@demo",
    });
  });

  it("이미 기타 채널이거나 아는 채널 주소면 묻지 않고 함께 바꾼다", async () => {
    const other = setup("OTHER", "https://www.tiktok.com/@demo2");
    expect(screen.queryByRole("checkbox", MOVED)).toBeNull();
    expect(await other.save()).toMatchObject({ snsType: "OTHER", snsHandle: "tiktok.com/@demo2" });
    cleanup();
    const blog = setup("INSTAGRAM", "https://blog.naver.com/demo");
    expect(screen.queryByRole("checkbox", MOVED)).toBeNull();
    expect(await blog.save()).toMatchObject({ snsType: "BLOG", snsHandle: "demo" });
  });
});
