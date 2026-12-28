// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CampaignRow } from "@/lib/crm-types";
import { GroupedTableView, type GroupedTableViewProps } from "../grouped-table-view";

/** 판매 관리 테이블·타임라인(오너 승인 시안 2026-12-27). 날짜만 가짜로 고정한다. */
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 27, 12));
});
afterEach(() => vi.useRealTimers());

function row(id: string, over: Partial<CampaignRow>): CampaignRow {
  return {
    id,
    dealName: `상품 ${id}`,
    sellerName: `셀러 ${id}`,
    partnerName: "거래처",
    salesChannel: "SELLER_MALL",
    startDate: "2026-12-11",
    endDate: "2026-12-29",
    status: "ACTIVE",
    actualSales: 1000,
    netMarginRate: 8,
    roundNumber: 2,
    updatedAt: new Date(2026, 11, 26).toISOString(),
    ...over,
  } as unknown as CampaignRow;
}

const ROWS = [
  row("wait", { status: "SETTLEMENT_WAIT", startDate: "2026-12-12", endDate: "2026-12-19" }),
  row("late", { endDate: "2027-01-02", startDate: "2026-12-19", actualSales: 9000 }),
  row("early", { actualSales: null }),
  row("done", { status: "COMPLETED", startDate: "2026-10-01", endDate: "2026-10-05", depositReceivedAt: "2026-10-20" }),
  row("prep", { status: "PREPARATION", startDate: "2026-12-30", endDate: "2027-01-06", salesChannel: "UNSPECIFIED" }),
];

const props = (over: Partial<GroupedTableViewProps> = {}): GroupedTableViewProps => ({
  campaigns: ROWS,
  stageFilter: "PROGRESS",
  onRowOpen: vi.fn(),
  onRowDelete: vi.fn(),
  onRowDuplicate: vi.fn(),
  onStatusChange: vi.fn(),
  ...over,
});

const sellers = () => screen.getAllByRole("button", { name: /^셀러 / }).map((b) => b.textContent);
const rowOf = (seller: string) => screen.getByRole("button", { name: seller }).closest("tr") as HTMLElement;

describe("테이블 — 칸반과 같은 상태 순서로 묶는다", () => {
  it("묶음 순서·건수와 묶음 안 기본 순서(시작일 이른 순)", () => {
    render(<GroupedTableView {...props()} />);
    expect(screen.getAllByRole("button", { name: /건 접기$/ }).map((b) => b.textContent)).toEqual([
      "세팅대기1",
      "판매중2",
      "판매마감0",
      "정산대기1",
      "정산중0",
      "정산완료1",
    ]);
    expect(sellers()).toEqual(["셀러 prep", "셀러 early", "셀러 late", "셀러 wait", "셀러 done"]);
  });

  it("「다음 할 일」이 남은 날·기한과 빠진 것을 말한다", () => {
    render(<GroupedTableView {...props()} />);
    expect(within(rowOf("셀러 early")).getByText("판매마감 2일 남음").className).toContain("text-status-caution");
    expect(within(rowOf("셀러 early")).getByText("총거래액미입력")).toBeInTheDocument();
    expect(within(rowOf("셀러 late")).getByText("판매마감 6일 남음").className).not.toContain("text-status-caution");
    expect(within(rowOf("셀러 prep")).getByText("채널미지정")).toBeInTheDocument();
    expect(within(rowOf("셀러 wait")).getByText("정산확인 12.29")).toBeInTheDocument();
  });

  it("정산 묶음 표에만 입금일·지급일·회계마감 칸이 있다", () => {
    render(<GroupedTableView {...props()} />);
    const heads = (name: string) =>
      within(screen.getByRole("table", { name })).getAllByRole("columnheader").map((h) => h.textContent);
    expect(heads("진행 캠페인")).toEqual(["셀러판매 조건", "다음 할 일", "시작일", "종료일", "총거래액", "순수수료율"]);
    expect(heads("정산 캠페인")).toEqual(expect.arrayContaining(["입금일", "지급일", "회계마감"]));
    expect(within(rowOf("셀러 done")).getByText("10.20")).toBeInTheDocument();
  });

  it("정렬은 묶음 안에서만 적용되고 세 번째 누르면 기본 순서로 돌아온다", async () => {
    const user = userEvent.setup();
    render(<GroupedTableView {...props()} />);
    const table = screen.getByRole("table", { name: "진행 캠페인" });
    const sales = within(table).getByRole("button", { name: "총거래액" });
    await user.click(sales);
    await user.click(sales);
    expect(sales.closest("th")).toHaveAttribute("aria-sort", "descending");
    expect(sellers().slice(0, 4)).toEqual(["셀러 prep", "셀러 late", "셀러 early", "셀러 wait"]);
    await user.click(sales);
    expect(sales.closest("th")).not.toHaveAttribute("aria-sort");
    expect(sellers().slice(1, 3)).toEqual(["셀러 early", "셀러 late"]);
  });

  it("날짜가 없는 줄은 오름차순·내림차순 모두 맨 아래에 온다", async () => {
    const user = userEvent.setup();
    const unset = row("unset", { status: "ACTIVE", periodUnset: true });
    render(<GroupedTableView {...props({ campaigns: [unset, ROWS[1], ROWS[2]] })} />);
    const start = () => screen.getAllByRole("button", { name: /시작일/ })[0];
    await user.click(start());
    expect(sellers().at(-1)).toBe("셀러 unset");
    await user.click(start());
    expect(sellers().at(-1)).toBe("셀러 unset");
  });

  it("입금일 오름차순은 아직 입금되지 않은 줄을 맨 위에 둔다", async () => {
    const user = userEvent.setup();
    const unpaid = row("unpaid", { status: "COMPLETED", startDate: "2026-09-01", endDate: "2026-09-05" });
    render(<GroupedTableView {...props({ campaigns: [ROWS[3], unpaid] })} />);
    await user.click(screen.getByRole("button", { name: /입금일/ }));
    expect(sellers()).toEqual(["셀러 unpaid", "셀러 done"]);
  });

  it("위아래 표의 시작일부터 금액까지가 같은 순서로 끝난다(같은 자리에 온다)", () => {
    render(<GroupedTableView {...props()} />);
    const tail = (name: string) =>
      within(screen.getByRole("table", { name })).getAllByRole("columnheader").slice(-4).map((h) => h.textContent);
    expect(tail("정산 캠페인")).toEqual(tail("진행 캠페인"));
  });

  it("걸러진 목록에서는 0건 묶음과 빈 표를 숨긴다", () => {
    render(<GroupedTableView {...props({ campaigns: [ROWS[1]], hideEmptyGroups: true })} />);
    expect(screen.getAllByRole("button", { name: /건 접기$/ }).map((b) => b.textContent)).toEqual(["판매중1"]);
    expect(screen.queryByRole("table", { name: "정산 캠페인" })).toBeNull();
  });

  it("단계를 고정하지 않으면 8개 상태가 빠짐없이 나온다", () => {
    render(<GroupedTableView {...props({ stageFilter: "ALL", campaigns: [] })} />);
    expect(screen.getAllByRole("button", { name: /0건 접기$/ })).toHaveLength(8);
  });
});

describe("타임라인", () => {
  it("보기를 바꿔도 왼쪽 이름 칸·접힘·정렬이 그대로 남는다(오른쪽만 바뀐다)", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<GroupedTableView {...props()} />);
    await user.click(screen.getByRole("button", { name: "정산대기 1건 접기" }));
    const name = screen.getByRole("button", { name: "셀러 early" });
    rerender(<GroupedTableView {...props({ mode: "timeline" })} />);
    expect(screen.getByRole("button", { name: "셀러 early" })).toBe(name);
    expect(screen.getByRole("button", { name: "정산대기 1건 펼치기" })).toBeInTheDocument();
    expect(sellers()).toEqual(["셀러 prep", "셀러 early", "셀러 late"]);
  });

  it("타임라인 머리에 없는 정렬(금액)은 타임라인에 적용하지 않는다", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<GroupedTableView {...props()} />);
    const sales = within(screen.getByRole("table", { name: "진행 캠페인" })).getByRole("button", { name: "총거래액" });
    await user.click(sales);
    await user.click(sales);
    expect(sellers().slice(1, 3)).toEqual(["셀러 late", "셀러 early"]);
    rerender(<GroupedTableView {...props({ mode: "timeline" })} />);
    expect(sellers().slice(1, 3)).toEqual(["셀러 early", "셀러 late"]);
  });

  it("막대·남은 날·정산확인일 점·범례를 그리고, 정산 뒤 캠페인은 테이블에 있다고 알린다", () => {
    render(<GroupedTableView {...props({ mode: "timeline" })} />);
    const early = rowOf("셀러 early");
    expect(early.querySelector('[data-slot="timeline-elapsed"]')).not.toBeNull();
    expect(early).toHaveTextContent("12.29 종료 · 2일 남음");
    expect(within(early).getByText(/판매 기간 12\.11부터 12\.29까지/).className).toContain("sr-only");
    const wait = rowOf("셀러 wait");
    expect(wait.querySelector('[data-slot="timeline-marker"]')).not.toBeNull();
    expect(wait).toHaveTextContent("정산확인 12.29");
    expect(screen.queryByRole("button", { name: "셀러 done" })).toBeNull();
    expect(screen.getByText("정산중·정산완료 1건은 테이블에서 볼 수 있습니다.")).toBeInTheDocument();
    expect(screen.getByText("오늘 12.27")).toBeInTheDocument();
  });

  it("키보드로 셀러명에 오면 미리보기가 열리고, Enter 는 상세를 한 번만 열며 미리보기를 닫는다", async () => {
    const user = userEvent.setup();
    const onRowOpen = vi.fn();
    render(<GroupedTableView {...props({ mode: "timeline", campaigns: [ROWS[1]], onRowOpen })} />);
    const name = screen.getByRole("button", { name: "셀러 late" });
    while (document.activeElement !== name) await user.tab();
    await waitFor(() => expect(document.querySelector('[data-slot="hover-card-content"]')).not.toBeNull());
    const card = document.querySelector<HTMLElement>('[data-slot="hover-card-content"]')!;
    expect(card).toHaveTextContent("9,000원");
    expect(card).toHaveTextContent("셀러몰");
    expect(card).toHaveTextContent("판매마감 6일 남음");
    await user.keyboard("{Enter}");
    expect(onRowOpen).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(document.querySelector('[data-slot="hover-card-content"]')).toBeNull());
  });

  it("미리보기가 뜨기 전에 줄을 누르면 상세만 열리고 미리보기는 뒤늦게 뜨지 않는다", async () => {
    const user = userEvent.setup();
    const onRowOpen = vi.fn();
    render(<GroupedTableView {...props({ mode: "timeline", campaigns: [ROWS[1]], onRowOpen })} />);
    await user.hover(rowOf("셀러 late"));
    await user.click(rowOf("셀러 late"));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(onRowOpen).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-slot="hover-card-content"]')).toBeNull();
    // 나갔다가 다시 올리면 정상으로 열린다.
    await user.unhover(rowOf("셀러 late"));
    await user.hover(rowOf("셀러 late"));
    await waitFor(() => expect(document.querySelector('[data-slot="hover-card-content"]')).not.toBeNull());
  });

  it("테이블에서는 미리보기를 열지 않는다", async () => {
    const user = userEvent.setup();
    render(<GroupedTableView {...props({ campaigns: [ROWS[1]] })} />);
    await user.hover(rowOf("셀러 late"));
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(document.querySelector('[data-slot="hover-card-content"]')).toBeNull();
  });

  it("테이블에서 마우스가 지나간 줄은 타임라인으로 바꿔도 미리보기가 저절로 열리지 않는다", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<GroupedTableView {...props()} />);
    for (const seller of ["셀러 late", "셀러 early"]) {
      await user.hover(rowOf(seller));
      await new Promise((resolve) => setTimeout(resolve, 350));
      await user.unhover(rowOf(seller));
    }
    rerender(<GroupedTableView {...props({ mode: "timeline" })} />);
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(document.querySelector('[data-slot="hover-card-content"]')).toBeNull();
    // 타임라인에서 새로 올리면 정상으로 열린다.
    await user.hover(rowOf("셀러 late"));
    await waitFor(() => expect(document.querySelectorAll('[data-slot="hover-card-content"]')).toHaveLength(1));
  });
});
