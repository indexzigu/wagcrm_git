// @vitest-environment jsdom
import { useLayoutEffect } from "react";
import { renderToString } from "react-dom/server";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calendarViewMock = vi.fn();
/** 화면에 반영될 때마다(effect 로 조회가 시작되기 전) 그 순간의 달과 화면 글자를 남긴다. */
const commits: { month: string; text: string }[] = [];

// 페이지가 예비 일정 생성 후 공백 브리핑 갱신에 useRouter().refresh()를 쓴다.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/components/crm/calendar-view", () => ({
  CalendarLegendTip: () => null,
  CalendarView: (props: { campaigns: unknown; month: string }) => {
    calendarViewMock(props);
    useLayoutEffect(() => {
      commits.push({ month: props.month, text: document.body.textContent ?? "" });
    });
    return <div data-testid="calendar-view-stub" />;
  },
}));

import { CalendarPageClient } from "./calendar-page-client";

describe("CalendarPageClient", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    calendarViewMock.mockClear();
    commits.length = 0;
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("passes the API campaigns envelope to the calendar view", async () => {
    const campaigns = [
      {
        id: "campaign-1",
        dealName: "콜라겐",
        sellerName: "셀러",
        sellerId: "seller-1",
        startDate: "2026-07-01T00:00:00.000Z",
        endDate: "2026-07-07T00:00:00.000Z",
        status: "ACTIVE",
        // 대금 금액은 응답 스키마에서 **필수**다(값을 모르면 null 을 명시한다) —
        // 빠뜨리면 파서가 캠페인을 통째로 걷어내 화면이 빈다. 그 침묵을 막으려고
        // 일부러 `.optional()` 을 빼 뒀다(`calendar-page-client.tsx` 스키마 주석).
        settlementSales: null,
        actualPayoutAmount: null,
        settlementGoodsCost: null,
        actualSales: null,
        sellerExpense: null,
      },
    ];
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ campaigns }),
    });

    render(<CalendarPageClient />);

    await waitFor(() => {
      expect(calendarViewMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ campaigns }),
      );
    });
  });

  /**
   * 완료된 대금 칸은 **실제로 오간 날**에 선다(`resolveMoneySlotEffectiveDate`). 그 날짜가
   * 스키마에 없으면 `.parse()` 가 말없이 걷어내고 화면은 완료 건을 예정일에 그대로 그린다
   * — 고치기 전 동작으로 조용히 되돌아가는 형태라 크래시로 드러나지 않는다.
   */
  it("실제 완료일 3종이 파서를 통과해 캘린더로 넘어간다", async () => {
    const campaign = {
      id: "campaign-2",
      dealName: "콜라겐",
      sellerName: "셀러",
      sellerId: "seller-1",
      startDate: "2026-07-01T00:00:00.000Z",
      endDate: "2026-07-07T00:00:00.000Z",
      status: "ACTIVE",
      settlementSales: null,
      actualPayoutAmount: null,
      settlementGoodsCost: null,
      actualSales: null,
      sellerExpense: null,
      expectedPayoutDate: "2026-07-20T00:00:00.000Z",
      depositReceivedAt: "2026-07-08T00:00:00.000Z",
      payoutCompletedAt: "2026-07-15T00:00:00.000Z",
      supplierPayoutCompletedAt: "2026-07-11T00:00:00.000Z",
      isPayoutCompleted: true,
    };
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ campaigns: [campaign] }),
    });

    render(<CalendarPageClient />);

    await waitFor(() => {
      expect(calendarViewMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ campaigns: [campaign] }),
      );
    });
  });

  /**
   * 조회는 첫 화면이 그려진 **뒤** effect 에서 시작한다. 종전에는 그 사이가 「조회 중 아님 +
   * 캠페인 0건」이라 자료가 도착하기도 전에 「캠페인 없음」이라고 말했다. `render()` 뒤에 보면
   * effect 가 이미 돌아 구별되지 않으므로, 서버가 내보내는 첫 HTML 과 화면 반영 순간을 본다.
   */
  describe("자료가 오기 전에는 「캠페인 없음」이라고 말하지 않는다", () => {
    const EMPTY = "이 달에 진행되는 캠페인 없음";
    const LOADING = "캠페인 불러오는 중";

    it("서버가 내보내는 첫 HTML 부터 불러오는 중이라고 말한다", () => {
      const html = renderToString(<CalendarPageClient />);
      expect(html).not.toContain(EMPTY);
      expect(html).toContain(LOADING);
    });

    it("응답이 오지 않은 동안 첫 화면부터 계속 불러오는 중이다", () => {
      fetchMock.mockReturnValue(new Promise(() => {}));
      render(<CalendarPageClient />);

      expect(commits.length).toBeGreaterThan(0);
      for (const { text } of commits) {
        expect(text).not.toContain(EMPTY);
        expect(text).toContain(LOADING);
      }
      expect(screen.getByRole("status")).toHaveTextContent(LOADING);
    });

    it("빈 달에서 다음 달로 넘기는 순간에도 새 달이 비었다고 말하지 않는다", async () => {
      fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ campaigns: [] }) });
      fetchMock.mockReturnValue(new Promise(() => {}));
      render(<CalendarPageClient />);
      await screen.findByText(EMPTY);
      const firstMonth = commits[0].month;

      fireEvent.click(screen.getByRole("button", { name: "다음 달" }));

      const nextMonth = commits.filter((c) => c.month !== firstMonth);
      expect(nextMonth.length).toBeGreaterThan(0);
      for (const { text } of nextMonth) {
        expect(text).not.toContain(EMPTY);
        expect(text).toContain(LOADING);
      }
    });

    it("늦게 온 옛 달 응답은 새 달의 「불러오는 중」을 거두지 않는다", async () => {
      let resolveFirst!: (value: unknown) => void;
      fetchMock.mockReturnValueOnce(new Promise((resolve) => (resolveFirst = resolve)));
      fetchMock.mockReturnValue(new Promise(() => {}));
      render(<CalendarPageClient />);
      fireEvent.click(screen.getByRole("button", { name: "다음 달" }));

      resolveFirst({ ok: true, json: async () => ({ campaigns: [] }) });
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(screen.queryByText(EMPTY)).toBeNull();
      expect(screen.getByRole("status")).toHaveTextContent(LOADING);
    });

    it("조회에 실패하면 불러오는 중을 거두고 실패만 말한다", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
      render(<CalendarPageClient />);

      await screen.findByRole("alert");
      expect(screen.queryByText(LOADING)).toBeNull();
      expect(screen.queryByText(EMPTY)).toBeNull();
    });

    it("실패한 달에서 다음 달로 넘기면 실패 대신 불러오는 중이라고 말한다", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
      fetchMock.mockReturnValue(new Promise(() => {}));
      render(<CalendarPageClient />);
      await screen.findByRole("alert");

      fireEvent.click(screen.getByRole("button", { name: "다음 달" }));

      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("status")).toHaveTextContent(LOADING);
    });
  });
});
