import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";

vi.mock("@/lib/api-auth", () => ({
  requireAuth: vi.fn().mockResolvedValue({ authenticated: true, context: { role: "admin" } }),
}));
const findUnique = vi.fn();
vi.mock("@/lib/prisma", () => ({
  getPrisma: () => ({ salesCampaign: { findUnique: (...a: unknown[]) => findUnique(...a) } }),
}));
const replace = vi.fn();
const summary = vi.fn();
vi.mock("@/lib/external-orders/store", () => ({
  replaceCampaignExternalOrders: (...a: unknown[]) => replace(...a),
  getExternalOrderSummary: (...a: unknown[]) => summary(...a),
}));

const ORIGINAL_KEY = process.env.ENCRYPTION_KEY;
beforeAll(() => {
  process.env.ENCRYPTION_KEY = "test-key-for-buyer-identity-0000";
});
afterAll(() => {
  if (ORIGINAL_KEY === undefined) delete process.env.ENCRYPTION_KEY;
  else process.env.ENCRYPTION_KEY = ORIGINAL_KEY;
});
beforeEach(() => {
  findUnique.mockReset().mockResolvedValue({ id: "c1" });
  replace.mockReset().mockResolvedValue({ uploadId: "u", lines: 1 });
  summary.mockReset().mockResolvedValue({ rows: 1 });
});

// Synthetic values only.
function xlsxFile(rows: unknown[][], name = "orders.xlsx"): File {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "주문");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new File([new Uint8Array(buf)], name);
}
const ROWS = [
  ["주문번호", "주문일", "옵션", "수량", "구매자", "구매자연락처", "주소"],
  ["O-1", "2026-09-01", "옵션A", 2, "가나다", "010-1111-2222", "서울 테스트로 1"],
];
function post(form: FormData) {
  return new Request("http://localhost/x", { method: "POST", body: form });
}
const ctx = { params: Promise.resolve({ id: "c1" }) };

describe("POST preview", () => {
  it("returns mapping and a summary without personal data", async () => {
    const { POST } = await import("./preview/route");
    const form = new FormData();
    form.set("file", xlsxFile(ROWS));
    const res = await POST(post(form), ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.selection.mapping).toMatchObject({ orderKey: 0, orderedAt: 1, option: 2, quantity: 3, buyerPhone: 5 });
    expect(body.summary).toMatchObject({ rows: 1, orders: 1, quantity: 2, basis: "buyer" });
    const text = JSON.stringify(body);
    expect(text).not.toContain("가나다");
    expect(text).not.toContain("010-1111-2222");
    expect(text).not.toContain("테스트로");
    expect(replace).not.toHaveBeenCalled();
  });

  it("rejects unsupported extensions and unknown campaigns with codes only", async () => {
    const { POST } = await import("./preview/route");
    const form = new FormData();
    form.set("file", xlsxFile(ROWS, "orders.pdf"));
    expect(await (await POST(post(form), ctx)).json()).toEqual({ code: "FILE_TYPE" });
    findUnique.mockResolvedValue(null);
    const res = await POST(post(form), ctx);
    expect(res.status).toBe(404);
  });

  it("refuses uploads for campaigns already linked to order management", async () => {
    const { POST } = await import("./preview/route");
    const form = new FormData();
    form.set("file", xlsxFile(ROWS));
    findUnique.mockResolvedValue({ id: "c1", orderCampaignId: "oc1" });
    const res = await POST(post(form), ctx);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ code: "CAMPAIGN_ORDER_LINKED" });
  });

  it("reports HEADER_NOT_FOUND for a file without order columns", async () => {
    const { POST } = await import("./preview/route");
    const form = new FormData();
    form.set("file", xlsxFile([["판매상품", "총 금액"], ["상품", 1000]]));
    expect(await (await POST(post(form), ctx)).json()).toEqual({ code: "HEADER_NOT_FOUND" });
  });
});

describe("POST save", () => {
  it("rejects a selection that points past the header row", async () => {
    const { POST } = await import("./route");
    const form = new FormData();
    form.set("file", xlsxFile(ROWS));
    form.set("selection", JSON.stringify({ sheetName: "주문", headerRow: 0, mapping: { orderedAt: 1, option: 2, quantity: 99 }, returnSheets: [] }));
    const res = await POST(post(form), ctx);
    expect(await res.json()).toEqual({ code: "MAPPING_INCOMPLETE" });
    expect(replace).not.toHaveBeenCalled();
  });

  it("saves with the owner-confirmed selection", async () => {
    const { POST } = await import("./route");
    const form = new FormData();
    form.set("file", xlsxFile(ROWS));
    form.set("selection", JSON.stringify({ sheetName: "주문", headerRow: 0, mapping: { orderedAt: 1, option: 2, quantity: 3 }, returnSheets: [] }));
    const res = await POST(post(form), ctx);
    expect(res.status).toBe(200);
    expect(replace).toHaveBeenCalledTimes(1);
    const [campaignId, lines] = replace.mock.calls[0];
    expect(campaignId).toBe("c1");
    expect(lines).toHaveLength(1);
    // orderKey column was unmapped by the owner, so the key is synthesized.
    expect(lines[0].orderKey).toMatch(/^row-/);
  });

  it("rejects a malformed selection", async () => {
    const { POST } = await import("./route");
    const form = new FormData();
    form.set("file", xlsxFile(ROWS));
    form.set("selection", JSON.stringify({ sheetName: "주문", headerRow: 0, mapping: { bogus: 1 }, returnSheets: [] }));
    expect(await (await POST(post(form), ctx)).json()).toEqual({ code: "MAPPING_INCOMPLETE" });
    expect(replace).not.toHaveBeenCalled();
  });
});
