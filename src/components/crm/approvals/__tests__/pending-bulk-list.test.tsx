// @vitest-environment jsdom
/**
 * 결재함 대기 탭 묶음 목록 (`pending-bulk-list.tsx`) — 허브에 스텁 훅을 주입해 검증한다
 * (`approval-hub.test.tsx` 와 같은 관례, 네트워크 없음).
 *
 * ① 같은 종류끼리 묶고, 정산이 맨 위 · 메모가 맨 아래다
 * ② 줄에는 이름과 바뀌는 값만 있고, 누르면 전체 내용이 펼쳐진다. 가격이 든 기안은 처음부터 펼쳐져 있다
 * ③ 확인 창: 종류별 건수 · CRM 데이터 변경 경고 ④ 취소하면 아무것도 보내지 않는다
 * ⑤ 승인하면 화면 순서대로 id 를 넘기고, 진행률을 보이고, 끝나면 결과 요약(실행·실패·건너뜀)
 * ⑥ 일괄 승인 훅이 없는 스텁은 종전 카드 화면을 그린다
 * ⑦ 돈이 오가거나 금액이 바뀌는 기안은 묶음 승인에 들어가지 않는다
 */
import { render, screen, fireEvent, within, waitFor, act } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
  } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { ApprovalHub } from "../approval-hub";
import type { ApprovalHubHooks } from "../approval-hub";
import type { ApprovalInboxItem } from "../approval-cards";
import type { BulkApproveFn } from "../approval-hub-types";
import type { BulkApproveResponse } from "@/lib/action-proposal-bulk";
import { summarizeByAction } from "../pending-bulk-list";
import { canApproveInGroup } from "../proposal-line";

function makeProposal(overrides: Partial<ApprovalInboxItem> = {}): ApprovalInboxItem {
  return {
    id: "p1",
    title: "판매 조건에 메모 추가",
    status: "PENDING_APPROVAL",
    kind: "WRITE",
    targetEntityType: "DEAL",
    targetEntityId: "deal-1",
    targetEntityName: "테스트 판매 조건",
    payload: { action: "add_entity_memo", args: { content: "재입고 확인" } },
    createdBy: "AGENT_WORKER",
    createdAt: "2026-10-08T05:30:00Z",
    errorMessage: null,
    ...overrides,
  };
}

const ITEMS: ApprovalInboxItem[] = [
  makeProposal({ id: "m1", title: "메모 1", payload: { action: "add_entity_memo", args: { content: "메모 하나" } } }),
  makeProposal({ id: "p1", title: "거래처 등록: 새 브랜드", payload: { action: "create_partner", args: { name: "새 브랜드" } } }),
  makeProposal({ id: "m2", title: "메모 2", payload: { action: "add_entity_memo", args: { content: "메모 둘" } } }),
  makeProposal({ id: "m3", title: "메모 3", payload: { action: "add_entity_memo", args: { content: "메모 셋" } } }),
];

function makeHooks(items: ApprovalInboxItem[], approveMany?: BulkApproveFn): ApprovalHubHooks {
  const base = { isLoading: false, isError: false, refetch: vi.fn() };
  return {
    useTab: () => "pending",
    useApprovalInbox: () => ({
      ...base,
      items,
      count: items.length,
      approve: vi.fn().mockResolvedValue({}),
      reject: vi.fn().mockResolvedValue({}),
      ...(approveMany ? { approveMany } : {}),
      loadMore: vi.fn(),
      isLoadingMore: false,
      hasMore: false,
    }),
    useReadRecords: () => ({ ...base, items: [], count: 0, loadMore: vi.fn(), isLoadingMore: false, hasMore: false }),
    useAgentJobs: () => ({ ...base, items: [], loadMore: vi.fn(), isLoadingMore: false, hasMore: false }),
  };
}

const groupNames = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
const group = (name: RegExp) => screen.getByRole("region", { name });

const settlement = makeProposal({
  id: "s1",
  title: "캠페인 「가상 캠페인」 정산 셀러 지급 처리",
  targetEntityType: "CAMPAIGN",
  targetEntityName: "가상 캠페인",
  payload: { action: "confirm_settlement", args: { target: "payout" } },
  argLabels: { seller: null, deal: null, settlement: { slotLabel: "셀러 지급", amountKrw: 1200000, memberCount: 1 } },
});

describe("결재함 대기 탭 — 묶음 목록", () => {
  it("① 같은 종류끼리 묶고 정산을 맨 위, 메모를 맨 아래에 둔다", () => {
    render(<ApprovalHub hooks={makeHooks([...ITEMS, settlement], vi.fn())} />);

    expect(groupNames()).toEqual(["정산 확정1", "거래처 등록1", "메모 추가3"]);
    expect(within(group(/메모 추가/)).getAllByRole("listitem")).toHaveLength(3);
  });

  it("② 줄에는 바뀌는 값만 있고 누르면 전체가 펼쳐진다", () => {
    const status = makeProposal({
      id: "d1",
      payload: { action: "change_deal_status", args: { newStatus: "NEGOTIATING" } },
      argLabels: { seller: null, deal: null, dealStatus: "SOURCING" },
    });
    render(<ApprovalHub hooks={makeHooks([status], vi.fn())} />);

    const row = within(group(/판매 조건 상태 변경/));
    expect(row.getByText("발굴")).toBeInTheDocument();
    expect(row.getByText("협의")).toBeInTheDocument();
    const toggle = row.getByRole("button", { name: "테스트 판매 조건" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(row.queryByText("어시스턴트")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(row.getByRole("link", { name: "판매 조건에 메모 추가" })).toHaveAttribute("href", "/approvals/d1");
  });

  it("②-b 가격이 든 기안은 처음부터 펼쳐 둔다 — 감춘 가격을 못 본 채 승인하지 않게", () => {
    const deal = makeProposal({
      id: "c1",
      payload: { action: "create_deal", args: { mainDeal: { dealName: "가상 상품", sellingPrice: 12000 } } },
    });
    render(<ApprovalHub hooks={makeHooks([deal], vi.fn())} />);
    expect(screen.getByText("12,000원")).toBeVisible();
  });

  it("⑦ 정산 확정·금액 수정·입금완료 기록은 여러 건이어도 묶음 승인 버튼이 없다", () => {
    const amount = (id: string) =>
      makeProposal({
        id,
        targetEntityType: "CAMPAIGN",
        payload: { action: "update_settlement_amount", args: { field: "actualSales", expectedCurrentKrw: 1000, newAmountKrw: 2000 } },
      });
    const deposit = (id: string) =>
      makeProposal({
        id,
        targetEntityType: "CAMPAIGN",
        payload: {
          action: "update_record",
          args: { entityType: "CAMPAIGN", changes: { isDepositReceived: true }, expected: { isDepositReceived: false } },
        },
      });
    render(
      <ApprovalHub
        hooks={makeHooks([settlement, { ...settlement, id: "s2" }, amount("a1"), amount("a2"), deposit("r1"), deposit("r2")], vi.fn())}
      />,
    );
    expect(screen.queryByRole("button", { name: /건 (모두 )?승인/ })).toBeNull();
    expect(screen.getAllByText("되돌릴 수 없음")).toHaveLength(2);
    expect(screen.getAllByText("셀러 지급 1,200,000원")).toHaveLength(2);
  });

  it("⑦-b 1건뿐인 묶음에는 묶음 버튼이 없고, 금액 기록이 섞이면 가벼운 것만 센다", () => {
    const record = (id: string, field: string, next: string | boolean) =>
      makeProposal({
        id,
        targetEntityType: "CAMPAIGN",
        payload: { action: "update_record", args: { entityType: "CAMPAIGN", changes: { [field]: next }, expected: { [field]: null } } },
      });
    render(
      <ApprovalHub
        hooks={makeHooks([ITEMS[1], record("r1", "endDate", "2027-01-01"), record("r2", "startDate", "2027-01-01"), record("r3", "isPayoutCompleted", true)], vi.fn())}
      />,
    );
    expect(within(group(/거래처 등록/)).queryByRole("button", { name: /건 (모두 )?승인/ })).toBeNull();
    expect(within(group(/기록 수정/)).getByRole("button", { name: "2건 승인" })).toBeInTheDocument();
  });

  it("⑦ 도는 캠페인의 매출·부가 항목을 바꾸는 기안도 한 건씩만 승인한다", () => {
    const of = (action: string) => canApproveInGroup(makeProposal({ payload: { action, args: {} } }));
    for (const action of ["confirm_settlement", "update_settlement_amount", "apply_statement_payment", "update_campaign_items", "add_campaign_items", "upsert_product_mappings"]) {
      expect(of(action), action).toBe(false);
    }
    expect(of("add_entity_memo")).toBe(true);
  });

  it("③ 확인 창은 종류별 건수와 CRM 데이터 변경 경고를 보여 준다 · ④ 취소하면 보내지 않는다", async () => {
    const approveMany = vi.fn();
    render(<ApprovalHub hooks={makeHooks(ITEMS, approveMany)} />);

    fireEvent.click(screen.getByRole("button", { name: "3건 모두 승인" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("기안 3건 승인")).toBeInTheDocument();
    expect(within(dialog).getByText(/CRM 데이터가 바뀝니다/)).toBeInTheDocument();
    const kinds = within(dialog).getByRole("list", { name: "승인할 기안 종류" });
    const rows = within(kinds).getAllByRole("listitem").map((row) => row.textContent);
    expect(rows).toEqual(["메모 추가3건"]);
    expect(within(dialog).queryByText(/정산 확정/)).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(approveMany).not.toHaveBeenCalled();
  });

  it("⑤ 승인하면 화면 순서대로 id 를 넘기고, 진행률을 보이고, 끝나면 결과 요약을 보여 준다", async () => {
    let resolveRun: (value: BulkApproveResponse) => void = () => {};
    let reportProgress: ((done: number, total: number) => void) | undefined;
    const approveMany = vi.fn<BulkApproveFn>((_ids, options) => {
      reportProgress = options?.onProgress;
      return new Promise<BulkApproveResponse>((resolve) => {
        resolveRun = resolve;
      });
    });
    render(<ApprovalHub hooks={makeHooks(ITEMS, approveMany)} />);

    fireEvent.click(screen.getByRole("button", { name: "3건 모두 승인" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "3건 승인" }));

    await waitFor(() => expect(approveMany).toHaveBeenCalledTimes(1));
    expect(approveMany.mock.calls[0][0]).toEqual(["m1", "m2", "m3"]);

    const progress = await screen.findByRole("progressbar", { name: "일괄 승인 진행" });
    expect(progress).toHaveAttribute("aria-valuenow", "0");
    expect(progress.parentElement).toBe(document.activeElement);
    act(() => reportProgress?.(2, 3));
    expect(progress).toHaveAttribute("aria-valuenow", "2");
    expect(screen.getByText("3건 중 2건 처리")).toBeInTheDocument();

    await act(async () => {
      resolveRun({
        results: [
          { id: "m1", ok: true, outcome: "executed", status: "EXECUTED" },
          { id: "m2", ok: false, outcome: "failed", status: "FAILED", error: "실행 실패: 대상 없음" },
          { id: "m3", ok: false, outcome: "skipped", status: "EXECUTED", error: "다른 요청이 먼저 처리했습니다." },
        ],
        counts: { total: 3, executed: 1, failed: 1, skipped: 1 },
      });
    });

    const resultDialog = await screen.findByRole("alertdialog");
    await within(resultDialog).findByText("일괄 승인 결과");
    expect(within(resultDialog).getByRole("status").textContent).toBe("승인·실행 1건 · 실패 1건 · 건너뜀 1건");
    // 실패·건너뜀은 기안 제목과 사유를 함께 보여 준다(id 가 아니라).
    expect(within(resultDialog).getByText("메모 2")).toBeInTheDocument();
    expect(within(resultDialog).getByText(/실행 실패: 대상 없음/)).toBeInTheDocument();
    expect(within(resultDialog).getByText(/다른 요청이 먼저 처리했습니다/)).toBeInTheDocument();
    expect(within(resultDialog).getByRole("link", { name: "실패 탭" })).toHaveAttribute(
      "href",
      "/approvals?tab=failed"
    );

    // 누른 버튼이 사라진 뒤에도 초점이 창 안에 남는다(결과 단계 = 닫기 버튼).
    expect(document.activeElement).toBe(within(resultDialog).getByRole("button", { name: "닫기" }));

    fireEvent.click(within(resultDialog).getByRole("button", { name: "닫기" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("⑤-b 승인 뒤 목록이 비어도(전부 대기에서 빠짐) 결과 창이 남는다", async () => {
    const approveMany = vi.fn<BulkApproveFn>(async () => ({
      results: ITEMS.map((item) => ({ id: item.id, ok: true, outcome: "executed" as const, status: "EXECUTED" })),
      counts: { total: ITEMS.length, executed: ITEMS.length, failed: 0, skipped: 0 },
    }));
    const { rerender } = render(<ApprovalHub hooks={makeHooks(ITEMS, approveMany)} />);

    fireEvent.click(screen.getByRole("button", { name: "3건 모두 승인" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "3건 승인" }));
    await screen.findByText("일괄 승인 결과");

    // 무효화 뒤 다시 받은 대기 목록이 비었다.
    rerender(<ApprovalHub hooks={makeHooks([], approveMany)} />);

    expect(screen.getByText("일괄 승인 결과")).toBeInTheDocument();
    expect(within(screen.getByRole("alertdialog")).getByRole("status").textContent).toBe(
      "승인·실행 4건 · 실패 0건 · 건너뜀 0건"
    );
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByText("승인할 기안이 없습니다.")).toBeInTheDocument();
  });

  it("⑥ 일괄 승인 훅이 없는 스텁은 체크박스 없이 종전 대기 카드를 그린다", () => {
    render(<ApprovalHub hooks={makeHooks(ITEMS)} />);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getAllByRole("button", { name: "승인" })).toHaveLength(ITEMS.length);
  });
});

describe("summarizeByAction", () => {
  it("많은 순(같으면 라벨 가나다순)으로, 모르는 액션 코드와 payload 없는 기안은 둘 다 「알 수 없음」으로 센다(영문 코드를 내지 않는다)", () => {
    expect(
      summarizeByAction([
        makeProposal({ id: "1", payload: { action: "create_deal" } }),
        makeProposal({ id: "2", payload: { action: "brand_new_action" } }),
        makeProposal({ id: "3", payload: { action: "create_deal" } }),
        makeProposal({ id: "4", payload: null }),
      ])
    ).toEqual([
      { label: "알 수 없음", count: 2 },
      { label: "판매 조건 등록", count: 2 },
    ]);
  });
});
