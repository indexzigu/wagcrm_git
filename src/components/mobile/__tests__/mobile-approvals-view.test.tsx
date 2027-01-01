// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MobileApprovalsView } from "../mobile-approvals-view";
import type { ApprovalInboxItem } from "@/components/crm/approvals/approval-cards";
import type { ApprovalInboxHook } from "@/components/crm/approvals/approval-hub-types";

function makeItem(overrides: Partial<ApprovalInboxItem> = {}): ApprovalInboxItem {
  return {
    id: "p-1",
    title: "판매 조건에 메모 추가",
    status: "PENDING_APPROVAL",
    kind: "WRITE",
    targetEntityType: "DEAL",
    targetEntityId: "deal-1",
    targetEntityName: "테스트 딜",
    payload: { action: "add_entity_memo", args: { content: "재입고 확인" } },
    createdBy: "AGENT_WORKER",
    createdAt: "2026-09-22T05:30:00Z",
    ...overrides,
  };
}

const SETTLEMENT = makeItem({
  id: "p-2",
  targetEntityType: "CAMPAIGN",
  targetEntityName: "테스트 캠페인",
  payload: { action: "confirm_settlement", args: {} },
  argLabels: { settlement: { slotLabel: "셀러 지급", amountKrw: 120000, memberCount: 1 } } as ApprovalInboxItem["argLabels"],
});

type Inbox = ReturnType<ApprovalInboxHook>;
function inbox(byStatus: Partial<Record<string, Partial<Inbox>>>): ApprovalInboxHook {
  return (status) => {
    const part = byStatus[status] ?? {};
    return {
      items: [],
      count: part.items?.length ?? 0,
      isLoading: false,
      isError: false,
      approve: vi.fn(),
      reject: vi.fn(),
      refetch: vi.fn(),
      loadMore: vi.fn(),
      isLoadingMore: false,
      hasMore: false,
      ...part,
    };
  };
}

const show = (byStatus: Parameters<typeof inbox>[0], tab?: string) =>
  render(<MobileApprovalsView useInbox={inbox(byStatus)} useTab={() => tab} />);

describe("MobileApprovalsView — 휴대폰 결재함(보기 전용)", () => {
  it("대기 기안을 종류로 묶고 돈이 걸린 것을 먼저 보인다", () => {
    show({ PENDING_APPROVAL: { items: [makeItem(), SETTLEMENT] } });
    expect(screen.getAllByRole("region").map((el) => el.getAttribute("aria-label"))).toEqual(["정산 확정", "메모 추가"]);
    expect(screen.getByText(/셀러 지급 .*120,000/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "대기 2" })).toHaveAttribute("aria-current", "page");
  });

  it("줄을 누르면 내용이 열리고, 승인·반려 버튼은 어디에도 없다", () => {
    show({ PENDING_APPROVAL: { items: [makeItem()] } });
    fireEvent.click(screen.getByRole("button", { name: /테스트 딜/ }));
    const sheet = screen.getByRole("dialog", { name: "테스트 딜" });
    expect(within(sheet).getByText("재입고 확인")).toBeInTheDocument();
    expect(within(sheet).getByText("슬랙봇")).toBeInTheDocument();
    expect(within(sheet).getByText("승인과 반려는 PC 결재함에서 합니다.")).toBeInTheDocument();
    expect(within(sheet).getAllByRole("button").map((el) => el.textContent)).toEqual(["닫기"]);
  });

  it("실패 탭은 사유와 이미 반영된 건을 알린다", () => {
    show({ FAILED: { items: [makeItem({ status: "FAILED", errorMessage: "이미 지난 회차입니다.", alreadyApplied: true })] } }, "failed");
    expect(screen.getByText(/반영완료/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /테스트 딜/ }));
    expect(within(screen.getByRole("dialog")).getByText("이미 지난 회차입니다.")).toBeInTheDocument();
  });

  it("휴대폰에 없는 탭 주소는 대기로 연다", () => {
    show({ PENDING_APPROVAL: { items: [makeItem()] } }, "activity");
    expect(screen.getByRole("link", { name: "대기 1" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByText("봇 활동")).toBeNull();
  });

  it("빈 목록, 실패, 불러오는 중은 서로 다르게 보인다", () => {
    const { unmount } = show({});
    expect(screen.getByText("승인할 기안이 없습니다.")).toBeInTheDocument();
    unmount();
    const refetch = vi.fn();
    const failed = show({ PENDING_APPROVAL: { isError: true, refetch } });
    fireEvent.click(screen.getByRole("button"));
    expect(refetch).toHaveBeenCalled();
    failed.unmount();
    show({ PENDING_APPROVAL: { isLoading: true } });
    expect(screen.getByRole("status")).toHaveTextContent("불러오는 중");
  });

  it("다시 읽기가 실패해도 보던 목록과 열어 둔 상세를 지우지 않는다", () => {
    const { rerender } = show({ PENDING_APPROVAL: { items: [makeItem()] } });
    fireEvent.click(screen.getByRole("button", { name: /테스트 딜/ }));
    rerender(<MobileApprovalsView useInbox={inbox({ PENDING_APPROVAL: { items: [makeItem()], isError: true } })} useTab={() => undefined} />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("새로 불러오지 못해 이전 목록입니다.")).toBeInTheDocument();
    rerender(<MobileApprovalsView useInbox={inbox({})} useTab={() => undefined} />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("값 표를 그릴 수 없는 기안도 상세에서 내용을 보인다", () => {
    show({ PENDING_APPROVAL: { items: [makeItem({ title: "새로운 종류의 기안", payload: { action: "unknown_action", args: {} } })] } });
    fireEvent.click(screen.getByRole("button", { name: /테스트 딜/ }));
    expect(within(screen.getByRole("dialog")).getByText("새로운 종류의 기안")).toBeInTheDocument();
  });
});
