// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ inbox: { count: 0, isSuccess: true, isError: false } }));
vi.mock("@/hooks/useApprovalInbox", () => ({ useApprovalInbox: () => state.inbox }));

import { MobileHomeApprovalsCard } from "../mobile-home-approvals-card";

describe("MobileHomeApprovalsCard", () => {
  beforeEach(() => {
    state.inbox = { count: 0, isSuccess: true, isError: false };
  });

  it("대기 건수와 함께 결재함을 연다", () => {
    state.inbox.count = 3;
    render(<MobileHomeApprovalsCard />);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/approvals");
    expect(screen.getByRole("link")).toHaveTextContent("승인대기3건");
  });

  it("모르는 건수를 「없음」으로 적지 않는다", () => {
    state.inbox = { count: 0, isSuccess: false, isError: true };
    render(<MobileHomeApprovalsCard />);
    expect(screen.getByRole("link")).toHaveTextContent(/^결재함$/);
  });
});
