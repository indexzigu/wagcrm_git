import { describe, expect, it } from "vitest";
import { collectCancelledProductOrderIds, collectNaverIdentityCandidates } from "./naver-identity-sweep";
import type { PulseOrderLike, PulseSalesCampaignSource } from "@/lib/mobile-pulse-data";

// Synthetic values only.
const ms = (iso: string) => new Date(iso).getTime();
const source: PulseSalesCampaignSource = {
  id: "camp-1",
  dealName: "테스트상품",
  sellerName: "셀러",
  startMs: ms("2026-09-01T00:00:00+09:00"),
  endMs: ms("2026-09-30T23:59:59+09:00"),
  campaignDealIds: ["cd-1"],
  orderCampaign: {
    id: "oc-1",
    name: "테스트상품",
    productId: "P1",
    mappings: [{ productName: "테스트상품", optionName: null, price: 10000, campaignDealId: "cd-1" }],
  },
};
const order = (over: Record<string, unknown>): PulseOrderLike =>
  ({
    orderId: "O1",
    productOrderId: "PO1",
    productOrderStatus: "PAYED",
    productName: "테스트상품",
    productId: "P1",
    quantity: 1,
    totalPaymentAmount: 10000,
    paymentDate: "2026-09-05T10:00:00+09:00",
    ordererNo: "900000001",
    ordererName: "가나다",
    ordererTel: "010-1111-2222",
    shippingAddress: { name: "라마바", tel1: "010-3333-4444", baseAddress: "서울 테스트로 1", detailedAddress: "101호", zipCode: "01234" },
    ...over,
  }) as PulseOrderLike;

describe("collectNaverIdentityCandidates", () => {
  it("extracts identity fields from the flattened snapshot order", () => {
    const [c] = collectNaverIdentityCandidates([source], [order({})]);
    expect(c).toMatchObject({
      campaignId: "camp-1",
      productOrderId: "PO1",
      identity: {
        buyerName: "가나다",
        buyerPhone: "010-1111-2222",
        recipientName: "라마바",
        recipientPhone: "010-3333-4444",
        address: "서울 테스트로 1 101호",
        zipCode: "01234",
        naverMember: "900000001",
      },
    });
    expect(c.orderedAt.toISOString()).toBe("2026-09-05T01:00:00.000Z");
  });

  it("skips invalid statuses and de-duplicates the same product order", () => {
    const out = collectNaverIdentityCandidates(
      [source],
      [order({}), order({}), order({ productOrderId: "PO2", productOrderStatus: "CANCELED" })],
    );
    expect(out.map((c) => c.productOrderId)).toEqual(["PO1"]);
  });

  it("lists product orders that a snapshot shows as cancelled, so the sweep can drop them later", () => {
    const cancelled = collectCancelledProductOrderIds(
      [source],
      [order({}), order({ productOrderId: "PO2", productOrderStatus: "CANCELED" })],
    );
    expect([...cancelled]).toEqual(["PO2"]);
  });
});
