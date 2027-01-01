// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { DealLinkSection } from "../deal-link-section";

function mockDeals(names: Record<string, { dealName: string; brandName?: string }>) {
  global.fetch = vi.fn().mockImplementation((url: string) => {
    const id = url.replace("/api/deals/", "");
    const body = names[id];
    return Promise.resolve({ ok: Boolean(body), json: () => Promise.resolve(body ?? {}) });
  }) as unknown as typeof fetch;
}

describe("DealLinkSection — 품목으로 함께 파는 판매 조건", () => {
  it("다른 판매 조건을 건수에 더하고 이름·브랜드를 보인다", async () => {
    mockDeals({ b: { dealName: "상품B", brandName: "브랜드B" } });
    const { findByText, getByText } = render(
      <DealLinkSection dealId="a" dealName="상품A" brandName={null} dealStatus={null} extraDealIds={["b"]} />,
    );
    expect(getByText("모두 2건")).toBeTruthy();
    expect(await findByText("상품B")).toBeTruthy();
    expect(await findByText("브랜드B")).toBeTruthy();
  });

  it("셋을 넘으면 나머지는 더 보기로 접는다", async () => {
    mockDeals({
      b: { dealName: "상품B" },
      c: { dealName: "상품C" },
      d: { dealName: "상품D" },
      e: { dealName: "상품E" },
    });
    const { findByText, queryByText } = render(
      <DealLinkSection
        dealId="a"
        dealName="상품A"
        brandName={null}
        dealStatus={null}
        extraDealIds={["b", "c", "d", "e"]}
      />,
    );
    const more = await findByText("외 1건 더 보기");
    expect(queryByText("상품E")).toBeNull();
    fireEvent.click(more);
    expect(await findByText("상품E")).toBeTruthy();
  });

  it("다른 캠페인으로 넘어가면 앞 캠페인의 판매 조건을 보이지 않는다", async () => {
    mockDeals({ b: { dealName: "상품B" } });
    const { findByText, rerender, queryByText } = render(
      <DealLinkSection dealId="a" dealName="상품A" brandName={null} dealStatus={null} extraDealIds={["b"]} />,
    );
    expect(await findByText("상품B")).toBeTruthy();
    global.fetch = vi.fn().mockReturnValue(new Promise(() => {})) as unknown as typeof fetch;
    rerender(
      <DealLinkSection dealId="x" dealName="상품X" brandName={null} dealStatus={null} extraDealIds={["y"]} />,
    );
    expect(queryByText("상품B")).toBeNull();
  });

  it("다른 판매 조건이 없으면 건수를 보이지 않고 요청도 없다", () => {
    global.fetch = vi.fn() as unknown as typeof fetch;
    const { getByText, queryByText } = render(
      <DealLinkSection dealId="a" dealName="상품A" brandName={null} dealStatus={null} />,
    );
    expect(getByText("상품A")).toBeTruthy();
    expect(queryByText(/모두 \d+건/)).toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
