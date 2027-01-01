// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useStoredView } from "../use-stored-view";

const VIEWS = ["board", "table"] as const;
const KEY = "test:view";

beforeEach(() => window.localStorage.clear());

describe("useStoredView", () => {
  it("저장된 값이 없으면 첫 보기로 연다", () => {
    expect(renderHook(() => useStoredView(KEY, VIEWS)).result.current[0]).toBe("board");
  });

  it("고른 보기는 화면을 나갔다 와도 남는다", () => {
    const first = renderHook(() => useStoredView(KEY, VIEWS));
    act(() => first.result.current[1]("table"));
    expect(first.result.current[0]).toBe("table");
    first.unmount();
    expect(renderHook(() => useStoredView(KEY, VIEWS)).result.current[0]).toBe("table");
  });

  it("모르는 값이 저장돼 있으면 첫 보기로 연다", () => {
    window.localStorage.setItem(KEY, "gone");
    expect(renderHook(() => useStoredView(KEY, VIEWS)).result.current[0]).toBe("board");
  });
});
