/** 가벼운 AI 분류의 방어선 — 정해 둔 지출 분류만 받고, 실패하면 비우고 알린다. */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/agent/gemini-usage", async (original) => ({ ...(await original<object>()), recordGeminiFailure: vi.fn() }));

import { askCategories } from "@/lib/ledger-ai";

const answer = (value: unknown) =>
  vi.fn(async (..._args: Parameters<typeof fetch>) =>
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] })),
  );

describe("askCategories", () => {
  it("목록에 없는 분류와 수입 분류는 비우고, 빠진 답은 답을 못 받은 것으로 본다", async () => {
    const fetchImpl = answer([{ id: 0, category: "AD" }, { id: 1, category: "없는분류" }, { id: 2, category: "SALES" }, "깨진 줄", { id: 9, category: "AD" }]);
    expect(await askCategories(["가", "나", "다", "라"], [], { apiKey: "k", fetchImpl })).toEqual({
      categories: ["AD", null, null, undefined],
      failed: true,
    });
  });

  it("가게 이름과 이미 고른 분류만 보낸다", async () => {
    const fetchImpl = answer([]);
    await askCategories(["새상점"], [{ counterparty: "가나광고", category: "AD" }], { apiKey: "k", fetchImpl });
    const prompt = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body)).contents[0].parts[0].text;
    expect(prompt).toContain('이미 고른 분류: [{"name":"가나광고","category":"AD"}]');
    expect(prompt).toContain('나눌 가게: [{"id":0,"name":"새상점"}]');
  });

  it("쓴 곳을 알아야 정해지는 분류는 오너가 고른 적이 있을 때만 받는다", async () => {
    const ask = (examples: Parameters<typeof askCategories>[1]) =>
      askCategories(["새카페"], examples, { apiKey: "k", fetchImpl: answer([{ id: 0, category: "ENTERTAIN" }]) });
    expect((await ask([])).categories).toEqual([null]);
    expect((await ask([{ counterparty: "옛카페", category: "ENTERTAIN" }])).categories).toEqual(["ENTERTAIN"]);
  });

  it("마흔 곳이 넘으면 나눠 묻고, 답을 받지 못하면 비우고 알린다", async () => {
    const fetchImpl = answer([{ id: 0, category: "AD" }]);
    const { categories } = await askCategories(Array.from({ length: 41 }, (_, i) => `상점${i}`), [], { apiKey: "k", fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect([categories[0], categories[1], categories[40]]).toEqual(["AD", undefined, "AD"]);

    const down = vi.fn(async () => new Response("no", { status: 400 }));
    expect(await askCategories(["가"], [], { apiKey: "k", fetchImpl: down })).toEqual({ categories: [undefined], failed: true });
  });
});
