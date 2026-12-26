/** 가벼운 AI 분류의 방어선 — 정해 둔 분류만, 돈 방향에 맞는 것만 받고, 실패하면 비운다. */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/agent/gemini-usage", async (original) => ({ ...(await original<object>()), recordGeminiFailure: vi.fn() }));

import { askCategories, mayBePerson } from "@/lib/ledger-ai";

const answer = (value: unknown) =>
  vi.fn(async (..._args: Parameters<typeof fetch>) =>
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] })),
  );
const out = (counterparty: string) => ({ counterparty, method: "체크", deposit: false });

describe("askCategories", () => {
  it("목록에 없는 분류, 방향이 다른 분류, 빠진 답은 비운다", async () => {
    const fetchImpl = answer([
      { id: 0, category: "AD" },
      { id: 1, category: "없는분류" },
      { id: 2, category: "SALES" },
      { id: 9, category: "AD" },
    ]);
    const rows = [out("가"), out("나"), out("다"), out("라")];
    expect(await askCategories(rows, [], { apiKey: "k", fetchImpl })).toEqual(["AD", null, null, null]);
  });

  it("이미 고른 분류를 보기로 주고, 금액과 잔액은 보내지 않는다", async () => {
    const fetchImpl = answer([]);
    await askCategories([out("새상점")], [{ counterparty: "가나광고", deposit: false, category: "AD", evidence: "CARD" }], { apiKey: "k", fetchImpl });
    const prompt = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body)).contents[0].parts[0].text;
    expect(prompt).toContain('{"name":"가나광고","deposit":false,"category":"AD"}');
    expect(prompt).toContain('{"id":0,"name":"새상점","deposit":false,"method":"체크"}');
  });

  it("마흔 곳이 넘으면 나눠 묻고, 부르지 못하면 모두 비운다", async () => {
    const many = Array.from({ length: 41 }, (_, i) => out(`상점${i}`));
    const fetchImpl = answer([{ id: 0, category: "AD" }]);
    const picked = await askCategories(many, [], { apiKey: "k", fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect([picked[0], picked[1], picked[40]]).toEqual(["AD", null, "AD"]);

    const down = vi.fn(async () => new Response("no", { status: 400 }));
    expect(await askCategories([out("가")], [], { apiKey: "k", fetchImpl: down })).toEqual([null]);
  });
});

it("카드 결제가 아닌 짧은 한글 이름은 사람일 수 있다고 본다", () => {
  expect(mayBePerson({ counterparty: "홍길동", method: "인터넷" })).toBe(true);
  expect(mayBePerson({ counterparty: "홍길동", method: "체크" })).toBe(false);
  expect(mayBePerson({ counterparty: "사무실 관리비", method: "인터넷" })).toBe(false);
});
