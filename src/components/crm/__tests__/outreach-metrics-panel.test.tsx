// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { OutreachMetricsPanel, useOutreachMetricsOpen } from "@/components/crm/outreach-metrics-panel";
import type { OutreachMetricsTask } from "@/lib/outreach-metrics";

const NOW_MS = Date.parse("2026-06-30T00:00:00.000Z");
const KEY = "crm_outreach_metrics_open";

function finished(id: string, converted: number, dropped: number): OutreachMetricsTask[] {
  const make = (status: string): OutreachMetricsTask => ({
    status,
    dealId: id,
    dealName: `조건 ${id}`,
    sellerId: "one-seller",
    sellerName: "가상 셀러",
    proposedAt: "2026-03-01T00:00:00.000Z",
    acceptedAt: status === "CONVERTED" ? "2026-03-13T00:00:00.000Z" : null,
  });
  return [
    ...Array.from({ length: converted }, () => make("CONVERTED")),
    ...Array.from({ length: dropped }, () => make("DROPPED")),
  ];
}

const rows = (name: string) =>
  within(screen.getByRole("list", { name })).getAllByRole("listitem").map((li) => li.textContent);

afterEach(cleanup);

describe("OutreachMetricsPanel", () => {
  it("전환율은 건수와 함께, 끝난 건이 없는 창은 「자료 부족」으로 쓴다", () => {
    render(<OutreachMetricsPanel tasks={finished("a", 1, 1)} nowMs={NOW_MS} />);
    const terms = screen.getAllByRole("term").map((dt) => `${dt.textContent} ${dt.nextElementSibling?.textContent}`);
    expect(terms).toEqual([
      "전체 50% (2건 중 1건)",
      "최근 30일 자료 부족",
      "전체 평균 12일",
      "최근 30일 자료 부족",
    ]);
  });

  it("전환이 0건이어도 끝난 건이 있으면 0% 다 — 「자료 부족」이 아니다", () => {
    render(<OutreachMetricsPanel tasks={finished("a", 0, 3)} nowMs={NOW_MS} />);
    expect(screen.getAllByRole("term")[0].nextElementSibling).toHaveTextContent("0% (3건 중 0건)");
  });

  it("순위에 오를 건이 없으면 두 목록 모두 이유를 말한다", () => {
    render(<OutreachMetricsPanel tasks={[]} nowMs={NOW_MS} />);
    expect(screen.getAllByText("아직 비교할 만큼 끝난 건이 없습니다")).toHaveLength(2);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("6개까지는 높은 순으로 한 번씩 모두 보인다", () => {
    const tasks = [1, 2, 3, 4, 5, 6].flatMap((n) => finished(String(n), n, 6 - n + 1));
    render(<OutreachMetricsPanel tasks={tasks} nowMs={NOW_MS} />);
    const deals = rows("판매 조건별 전환율");
    expect(deals).toHaveLength(6);
    expect(deals[0]).toBe("조건 686% (7건 중 6건)");
    expect(deals[5]).toBe("조건 114% (7건 중 1건)");
    expect(rows("셀러별 전환율")).toHaveLength(1);
  });

  it("7개부터는 위 3 · 아래 3 과 생략한 개수를 보인다", () => {
    const tasks = [1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => finished(String(n), n, 9 - n));
    render(<OutreachMetricsPanel tasks={tasks} nowMs={NOW_MS} />);
    expect(rows("판매 조건별 전환율")).toEqual([
      "조건 889% (9건 중 8건)",
      "조건 778% (9건 중 7건)",
      "조건 667% (9건 중 6건)",
      "가운데 2개 생략",
      "조건 333% (9건 중 3건)",
      "조건 222% (9건 중 2건)",
      "조건 111% (9건 중 1건)",
    ]);
  });

  it("긴 이름은 잘리되 전체 이름을 title 로 읽을 수 있다", () => {
    render(<OutreachMetricsPanel tasks={finished("a", 2, 0)} nowMs={NOW_MS} />);
    expect(screen.getByTitle("조건 a")).toHaveClass("truncate");
  });
});

describe("useOutreachMetricsOpen", () => {
  function Probe() {
    const { open, toggle } = useOutreachMetricsOpen();
    return <button aria-expanded={open} onClick={toggle}>토글</button>;
  }
  beforeEach(() => window.localStorage.clear());

  it("기본은 접힘이고, 펼친 상태는 다시 열어도 남는다", () => {
    const first = render(<Probe />);
    const button = () => screen.getByRole("button");
    expect(button()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(button());
    expect(button()).toHaveAttribute("aria-expanded", "true");
    first.unmount();
    render(<Probe />);
    expect(button()).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(button());
    expect(window.localStorage.getItem(KEY)).toBe("false");
  });

  it("펼침이 저장돼 있어도 서버 그림은 접힘이다(하이드레이션 어긋남 방지)", () => {
    window.localStorage.setItem(KEY, "true");
    expect(renderToString(<Probe />)).toContain('aria-expanded="false"');
  });
});
