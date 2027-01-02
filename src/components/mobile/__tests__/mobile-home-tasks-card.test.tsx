// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const inbox = vi.hoisted(() => ({ count: 0, isError: false, calls: 0 }));
vi.mock("@/hooks/useApprovalInbox", () => ({
  useApprovalInbox: () => {
    inbox.calls += 1;
    return { count: inbox.count, isError: inbox.isError };
  },
}));

import { MobileHomeTasksCard } from "../mobile-home-tasks-card";
import type { DesktopDashboardData } from "@/lib/desktop-dashboard";

type Issue = DesktopDashboardData["dataIntegrityIssues"][number];
const NONE = { overdueReminders: 0, pendingApprovals: 0 };
const issue = (overrides: Partial<Issue> = {}): Issue => ({
  campaignId: "camp-1",
  campaignName: "비타민C 앰플 - 하늘맘",
  type: "MISSING_SALES",
  label: "종료됐으나 총거래액 미입력",
  productImageUrl: null,
  ...overrides,
});

describe("홈의 확인할 일", () => {
  beforeEach(() => {
    inbox.count = 0;
    inbox.isError = false;
    inbox.calls = 0;
  });

  it("할 일이 없으면 아무것도 없다", () => {
    const { container } = render(<MobileHomeTasksCard issues={[]} exceptions={NONE} isAdmin />);
    expect(container).toBeEmptyDOMElement();
  });

  it("종류별 건수를 보이고 0건인 종류는 없다. 결재 대기는 결재함, 영업은 영업 확인으로 간다", () => {
    inbox.count = 2;
    render(<MobileHomeTasksCard issues={[]} exceptions={{ overdueReminders: 3, pendingApprovals: 0 }} isAdmin />);
    expect(screen.getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["결재 대기2건", "/approvals"],
      ["리마인더 지연3건", "/outreach"],
    ]);
  });

  it("결재함을 못 읽으면 없는 것처럼 줄을 지우지 않는다", () => {
    inbox.isError = true;
    render(<MobileHomeTasksCard issues={[]} exceptions={NONE} isAdmin />);
    expect(screen.getByRole("link")).toHaveTextContent("결재 대기확인 못 함");
  });

  it("영업 전환 대기를 결재함의 결재 대기와 섞어 부르지 않는다", () => {
    render(<MobileHomeTasksCard issues={[]} exceptions={{ overdueReminders: 0, pendingApprovals: 1 }} isAdmin />);
    expect(screen.getByRole("link")).toHaveTextContent("전환 대기1건");
  });

  it("관리자가 아니면 결재함을 읽지 않는다", () => {
    inbox.count = 2;
    render(<MobileHomeTasksCard issues={[issue()]} exceptions={NONE} isAdmin={false} />);
    expect(screen.queryByText("결재 대기")).toBeNull();
    expect(inbox.calls).toBe(0);
  });

  it("점검 항목은 누르면 펼쳐져 캠페인이 모두 나오고 정산 상세로 간다", async () => {
    const issues = [1, 2, 3, 4, 5].map((n) => issue({ campaignId: `camp ${n}`, campaignName: `캠페인 ${n}` }));
    render(<MobileHomeTasksCard issues={issues} exceptions={NONE} isAdmin />);
    expect(screen.queryByText("캠페인 1")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /총거래액미입력\s*5건/ }));
    expect(screen.getAllByRole("link")).toHaveLength(5);
    expect(screen.getByText("캠페인 5").closest("a")).toHaveAttribute("href", "/settlement?campaign=camp%205");
  });
});
