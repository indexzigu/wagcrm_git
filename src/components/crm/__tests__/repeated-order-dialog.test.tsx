// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import RepeatedOrderDialog from "../repeated-order-dialog";

describe("RepeatedOrderDialog", () => {
  it("어느 주문이 며칠 발주서에 있었는지와 할 일을 보여 주고, 확인으로 닫힌다", () => {
    const onClose = vi.fn();
    render(
      <RepeatedOrderDialog
        campaignName="테스트 캠페인"
        orders={[{ productOrderId: "1001", recipientName: "홍길동", optionName: "옵션 A", quantity: 2, issuedOn: "2026-12-05" }]}
        onClose={onClose}
      />,
    );
    expect(screen.getByRole("dialog", { name: /이미 발주한 주문 1건/ })).toBeInTheDocument();
    expect(screen.getByText("테스트 캠페인")).toBeInTheDocument();
    expect(screen.getByText("홍길동")).toBeInTheDocument();
    expect(screen.getByText("12월 5일 발주서부터 있음")).toBeInTheDocument();
    expect(screen.getByText(/1001/)).toBeInTheDocument();
    expect(screen.getByText(/네이버에 송장번호를 등록하세요/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "확인" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
