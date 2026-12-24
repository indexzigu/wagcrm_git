// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ChannelPricePanel, ChannelPriceSummary } from "../channel-price-panel";
import type { ChannelPriceRecordView } from "@/lib/price-monitor/channel-prices";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/toast", () => ({ toast }));

const record = (over: Partial<ChannelPriceRecordView>): ChannelPriceRecordView => ({
  id: "r1", dealId: "d", channel: "coupang", source: "MANUAL", mall: null, price: 9_000, shippingFee: 0, url: null,
  observedAt: new Date().toISOString(), ...over,
});
const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
const onChanged = vi.fn(async () => {});
const fetchMock = vi.fn();

function show(records: ChannelPriceRecordView[] = []) {
  render(
    <ChannelPricePanel
      dealId="d" searchQuery="가상 상품" ourTotalPrice={10_000} records={records} officialMallUrl={null}
      isLoading={false} hasLoadError={false} onChanged={onChanged}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(cleanup);

describe("ChannelPricePanel", () => {
  it("검색을 누르면 그 채널이 입력 칸에 골라지고, 적은 가격을 저장한다", async () => {
    show();
    const link = screen.getByRole("link", { name: "쿠팡에서 검색 (새 창)" });
    expect(link.getAttribute("href")).toContain(encodeURIComponent("가상 상품"));
    fireEvent.click(link);
    fireEvent.change(screen.getByLabelText("상품가"), { target: { value: "12,900원" } });
    fireEvent.click(screen.getByRole("button", { name: "가격 저장" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      dealId: "d", channel: "coupang", price: 12_900, shippingFee: null,
    });
  });

  it("배송비가 숫자가 아니면 모름으로 저장하지 않고 알린다", () => {
    show();
    fireEvent.click(screen.getByRole("link", { name: "쿠팡에서 검색 (새 창)" }));
    fireEvent.change(screen.getByLabelText("상품가"), { target: { value: "9000" } });
    fireEvent.change(screen.getByLabelText("배송비 (선택)"), { target: { value: "조건부" } });
    fireEvent.click(screen.getByRole("button", { name: "가격 저장" }));
    expect(toast.error).toHaveBeenCalledWith("배송비를 숫자로 적어 주세요.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("비교 결과를 나눠 보이고, 자동 기록에는 지우기를 두지 않는다", () => {
    show([
      record({ id: "a", mall: "싼곳" }),
      record({ id: "b", channel: "11st", shippingFee: null }),
      record({ id: "c", channel: "ssg", observedAt: old }),
      record({ id: "d", channel: "nutrione", source: "OFFICIAL", price: 20_000 }),
    ]);
    expect(screen.getByText("위반")).toBeTruthy();
    expect(screen.getByText("검토")).toBeTruthy();
    expect(screen.getByText("재확인")).toBeTruthy();
    expect(screen.getByRole("button", { name: "쿠팡 싼곳 가격 지우기" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "뉴트리원 공식몰 가격 지우기" })).toBeNull();
  });

  it("접힌 줄은 최근 기록만 센다", () => {
    render(<ChannelPriceSummary ourTotalPrice={10_000} records={[record({}), record({ id: "x", observedAt: old })]} />);
    expect(screen.getByText(/채널 가격 1곳 확인/)).toBeTruthy();
    expect(screen.getByText(/우리보다 싼 곳 1곳/)).toBeTruthy();
  });
});
