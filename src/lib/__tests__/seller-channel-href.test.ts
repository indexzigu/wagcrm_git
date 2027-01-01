import { describe, expect, it } from "vitest";
import { sellerChannelHref } from "../channel-url";

describe("sellerChannelHref", () => {
  it("저장된 채널 주소를 먼저 쓴다", () => {
    expect(
      sellerChannelHref({ snsType: "INSTAGRAM", snsHandle: "demo", channelUrl: "https://www.instagram.com/other" }),
    ).toBe("https://www.instagram.com/other");
  });

  it("주소가 없으면 아이디로 만든다", () => {
    expect(sellerChannelHref({ snsType: "INSTAGRAM", snsHandle: "@demo.id" })).toBe("https://www.instagram.com/demo.id");
    expect(sellerChannelHref({ snsType: "YOUTUBE", snsHandle: "demo" })).toBe("https://www.youtube.com/@demo");
    expect(sellerChannelHref({ snsType: "YOUTUBE", snsHandle: "UCabc" })).toBe("https://www.youtube.com/channel/UCabc");
  });

  it("웹 주소가 아니거나 만들 수 없으면 링크를 걸지 않는다", () => {
    expect(sellerChannelHref({ snsType: "OTHER", snsHandle: "demo", channelUrl: "javascript:alert(1)" })).toBeNull();
    expect(sellerChannelHref({ snsType: "INSTAGRAM", snsHandle: null })).toBeNull();
  });
});
