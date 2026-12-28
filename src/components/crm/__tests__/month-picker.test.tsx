// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MonthPicker } from "../month-picker";

const onChange = vi.fn();
beforeEach(() => onChange.mockReset());
const show = (month: string) => render(<MonthPicker month={month} today="2026-12-29" disabled={false} onChange={onChange} />);

describe("달 고르기", () => {
  it("달을 누르면 열리고, 다른 해의 달을 고른다", async () => {
    const user = userEvent.setup();
    show("2026-12");
    await user.click(screen.getByRole("button", { name: "2026년 12월" }));
    expect(screen.getByRole("button", { name: "다음 해" })).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("button", { name: "앞 해" }));
    await user.click(screen.getByRole("button", { name: "8월" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("2025-08");
    expect(screen.queryByRole("button", { name: "8월" })).toBeNull();
  });

  it("거래가 있을 수 없는 달은 누를 수 없고, 보고 있는 달을 다시 골라도 불러오지 않는다", async () => {
    const user = userEvent.setup();
    show("2024-11");
    await user.click(screen.getByRole("button", { name: "2024년 11월" }));
    expect(screen.getByRole("button", { name: "앞 해" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "10월" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "11월" }));
    expect(onChange).not.toHaveBeenCalled();
  });
});
