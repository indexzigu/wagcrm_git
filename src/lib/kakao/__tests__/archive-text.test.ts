import { describe, expect, it } from "vitest";
import { toKstYmd } from "@/lib/date-utils";
import { extractFiles, extractLinks, kstDay, kstMonthRange, readableMasks, searchWords, snippet, splitText } from "../archive-text";

describe("extractFiles", () => {
  it.each([
    ["단가표 수정본 (2).xlsx", ["단가표 수정본 (2).xlsx"]],
    ["파일: 시안.pdf", ["시안.pdf"]],
    ["[14:05] 가나상사: 발주서 1차.XLSX", ["발주서 1차.XLSX"]],
    ["어제 보낸 시안.pdf 봐 주세요", ["시안.pdf"]],
    ["a.jpg\nb.jpg\na.jpg", ["a.jpg", "b.jpg"]],
    ["https://example.com/files/a.pdf", []],
    ["1.5배로 해 주세요", []],
    ["example.airport 로 와 주세요", []],
  ])("%s", (text, expected) => expect(extractFiles(text)).toEqual(expected));
});

it("링크 끝에 붙은 문장 부호는 뺀다", () => {
  expect(extractLinks("(https://example.com/a?b=1) https://example.com/c.")).toEqual(["https://example.com/a?b=1", "https://example.com/c"]);
});

it("가린 자리를 우리말로 적고 모르는 표시는 그대로 둔다", () => {
  expect(readableMasks("[PHONE_MASKED] / [ACCOUNT_MASKED] / [ETC_MASKED]")).toBe("(전화번호 가림) / (계좌번호 가림) / [ETC_MASKED]");
});

describe("splitText", () => {
  it("링크와 찾은 말을 나누고, 이어 붙이면 원문이다", () => {
    const text = "단가 확인 https://example.com/단가. 단가표";
    const parts = splitText(text, ["단가"]);
    expect(parts.filter((part) => part.hit).length).toBe(2);
    expect(parts.find((part) => part.href)?.href).toBe("https://example.com/단가");
    expect(parts.map((part) => part.text).join("")).toBe(text);
  });
  it("주소까지 가려진 링크는 글자로만 두고 가린 자리를 우리말로 적는다", () => {
    const text = "https://example.com/products/1[PHONE_MASKED] 확인";
    expect(splitText(text)).toEqual([{ text: "https://example.com/products/1(전화번호 가림)" }, { text: " 확인" }]);
    expect(extractLinks(text)).toEqual([]);
  });
  it("특수 문자를 글자 그대로 찾는다", () => {
    expect(splitText("10% (부가세)", ["(부가세"])).toEqual([{ text: "10% " }, { text: "(부가세", hit: true }, { text: ")" }]);
  });
});

it("주소 안의 괄호를 닫는 부호는 남긴다", () => {
  expect(extractLinks("(https://example.com/wiki/a_(b)). https://example.com/c)")).toEqual(["https://example.com/wiki/a_(b)", "https://example.com/c"]);
});

it("괄호가 아주 많아도 금방 끝난다", () => {
  expect(extractLinks(`https://example.com/a${")".repeat(50_000)}`)).toEqual(["https://example.com/a"]);
});

it("찾는 말은 띄어쓰기로 나누고 하나도 버리지 않는다", () => {
  expect(searchWords("  샘플  단가 샘플 ")).toEqual(["샘플", "단가"]);
  expect(searchWords("a b c d e f")).toHaveLength(6);
});

describe("snippet", () => {
  it("찾은 말이 있는 줄만 남긴다", () => expect(snippet("첫 줄\n샘플 단가입니다\n끝", ["단가"])).toBe("샘플 단가입니다"));
  it("긴 줄은 찾은 말 둘레를 남긴다", () => {
    const cut = snippet(`${"가".repeat(300)}단가${"나".repeat(300)}`, ["단가"], 60);
    expect(cut).toContain("단가");
    expect(cut.length).toBeLessThanOrEqual(62);
    expect(cut.startsWith("…") && cut.endsWith("…")).toBe(true);
  });
});

it("날짜 표기가 공용 함수와 같다", () => {
  for (const iso of ["2026-12-31T14:59:59Z", "2026-12-31T15:00:00Z", "2024-02-29T01:00:00Z"]) {
    expect(kstDay(new Date(iso))).toBe(toKstYmd(new Date(iso)));
  }
});

it("한 달은 한국 시간으로 자른다", () => {
  expect(kstMonthRange("2026-12")).toEqual({ gte: new Date("2026-11-30T15:00:00Z"), lt: new Date("2026-12-31T15:00:00Z") });
});
