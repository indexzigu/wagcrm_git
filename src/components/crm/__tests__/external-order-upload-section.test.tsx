// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ExternalOrderUploadSection } from "../external-order-upload-section";

vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const summary = { rows: 4, orders: 3, quantity: 5, amount: 50000, excludedRows: 1, dateFrom: "2026-09-01", dateTo: "2026-09-03", basis: "recipient" as const };
const previewBody = {
  selection: { sheetName: "주문", headerRow: 0, mapping: { orderedAt: 0, quantity: 1, option: 2 }, returnSheets: [] },
  headers: ["결제일", "수량", "옵션"],
  skipped: 0,
  summary: { ...summary, byOption: [] },
};
const json = (body: unknown, ok = true, status = 200) => Promise.resolve({ ok, status, json: () => Promise.resolve(body) });

function pick() {
  const input = screen.getByLabelText("주문내역 파일 고르기") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(["x"], "orders.xlsx")] } });
}

describe("ExternalOrderUploadSection", () => {
  it("파일을 고르면 미리보기 요약이 뜨고, 반영하면 저장 후 onSaved 를 부른다", async () => {
    const onSaved = vi.fn();
    global.fetch = vi.fn((url: string, init?: RequestInit) => {
      if (!init) return json({ summary: null });
      if (url.endsWith("/preview")) return json(previewBody);
      return json({ summary: { ...summary, uploadedAt: "2026-12-06T00:00:00.000Z" }, skipped: 0 });
    }) as unknown as typeof fetch;
    render(<ExternalOrderUploadSection campaignId="c1" grossSales={45000} onSaved={onSaved} />);
    pick();
    expect(await screen.findByText(/미리보기 · 주문 시트/)).toBeInTheDocument();
    expect(screen.getByText("3건")).toBeInTheDocument();
    expect(screen.getByText(/총거래액보다 5,000원 많습니다/)).toBeInTheDocument();
    expect(screen.getByText(/받는 사람 정보로 같은 고객을 찾습니다/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "반영하기" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/반영됨 · 2026-12-06/)).toBeInTheDocument();
  });

  it("서버 오류 코드는 오너가 할 일을 말하는 문장으로 보인다", async () => {
    global.fetch = vi.fn((_url: string, init?: RequestInit) =>
      init ? json({ code: "FILE_ENCRYPTED" }, false, 400) : json({ summary: null }),
    ) as unknown as typeof fetch;
    render(<ExternalOrderUploadSection campaignId="c1" grossSales={0} onSaved={vi.fn()} />);
    pick();
    expect(await screen.findByRole("alert")).toHaveTextContent("암호가 걸린 파일입니다");
  });
});
