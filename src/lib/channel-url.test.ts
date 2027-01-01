import { describe, expect, it } from "vitest";
import { formatSnsHandle, parseChannelUrl, parseSellerChannelInput } from "./channel-url";

describe("parseChannelUrl", () => {
  it("parses instagram channel handle", () => {
    expect(parseChannelUrl("https://www.instagram.com/test_user/")).toEqual({
      snsType: "INSTAGRAM",
      snsHandle: "test_user",
    });
  });

  it("parses youtube @handle", () => {
    expect(parseChannelUrl("https://youtube.com/@creator")).toEqual({
      snsType: "YOUTUBE",
      snsHandle: "creator",
    });
  });

  it("parses youtube /channel path", () => {
    expect(
      parseChannelUrl("https://www.youtube.com/channel/UC1234567890"),
    ).toEqual({
      snsType: "YOUTUBE",
      snsHandle: "UC1234567890",
    });
  });

  it("parses X (Twitter) handle", () => {
    expect(parseChannelUrl("https://x.com/test_x_user")).toEqual({
      snsType: "X",
      snsHandle: "test_x_user",
    });
    expect(parseChannelUrl("https://twitter.com/test_twitter_user")).toEqual({
      snsType: "X",
      snsHandle: "test_twitter_user",
    });
  });

  it("returns null for unsupported host", () => {
    expect(parseChannelUrl("https://example.com/channel")).toBeNull();
  });

  it("returns null for invalid URL", () => {
    expect(parseChannelUrl("not-a-url")).toBeNull();
  });
});

describe("parseSellerChannelInput", () => {
  it.each([
    ["instagram.com/demo", "INSTAGRAM", "demo"],
    ["https://youtube.com/@demo", "YOUTUBE", "demo"],
    ["blog.naver.com/demo", "BLOG", "demo"],
    ["https://m.blog.naver.com/demo/1234", "BLOG", "demo"],
    ["https://blog.naver.com/PostList.naver?blogId=demo", "BLOG", "demo"],
    ["https://www.tiktok.com/@demo/", "OTHER", "tiktok.com/@demo"],
    ["https://www.facebook.com/profile.php?id=100&fbclid=x&igshid=y&utm_id=z", "OTHER", "facebook.com/profile.php?id=100"],
    ["https://brunch.co.kr/데모", "OTHER", "brunch.co.kr/데모"],
    // 부분 일치로 X 가 되던 주소
    ["https://demo.wix.com/shop", "OTHER", "demo.wix.com/shop"],
  ])("%s", (input, snsType, snsHandle) => {
    expect(parseSellerChannelInput(input)).toMatchObject({ snsType, snsHandle });
  });

  it.each(["", "demo", "@jane.doe", "두 단어", "https://instagram.com/", "https://blog.naver.com/"])("계정을 읽을 수 없으면 null: %s", (input) => {
    expect(parseSellerChannelInput(input)).toBeNull();
  });

  it("기타 채널의 아이디에는 @ 를 붙이지 않는다", () => {
    expect(formatSnsHandle("OTHER", "tiktok.com/@demo")).toBe("tiktok.com/@demo");
    expect(formatSnsHandle("INSTAGRAM", "demo")).toBe("@demo");
  });
});
