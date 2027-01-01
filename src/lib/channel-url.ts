export type ParsedChannelInfo = {
  snsType: "INSTAGRAM" | "YOUTUBE" | "X";
  snsHandle: string;
};

/**
 * Parse a channel URL and extract minimal seller identifiers.
 * Supports Instagram and YouTube-style channel URLs.
 */
export function parseChannelUrl(url: string): ParsedChannelInfo | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase();

  if (hostname.includes("instagram.com")) {
    const pathSegments = parsed.pathname
      .split("/")
      .filter((segment) => segment.length > 0);
    const firstSegment = pathSegments[0];
    if (!firstSegment) return null;
    const snsHandle = firstSegment.replace(/^@/, "");
    if (!snsHandle) return null;

    return {
      snsType: "INSTAGRAM",
      snsHandle,
    };
  }

  if (hostname.includes("youtube.com") || hostname.includes("youtu.be")) {
    const pathSegments = parsed.pathname
      .split("/")
      .filter((segment) => segment.length > 0);

    let snsHandle: string | undefined;
    const firstSegment = pathSegments[0];

    if (firstSegment) {
      if (firstSegment.startsWith("@")) {
        snsHandle = firstSegment.slice(1);
      } else if (firstSegment === "channel" && pathSegments[1]) {
        snsHandle = pathSegments[1];
      } else if (firstSegment === "c" && pathSegments[1]) {
        snsHandle = pathSegments[1];
      } else if (firstSegment === "user" && pathSegments[1]) {
        snsHandle = pathSegments[1];
      } else {
        snsHandle = firstSegment;
      }
    }

    if (!snsHandle) return null;

    return {
      snsType: "YOUTUBE",
      snsHandle,
    };
  }

  if (hostname.includes("x.com") || hostname.includes("twitter.com")) {
    const pathSegments = parsed.pathname
      .split("/")
      .filter((segment) => segment.length > 0);
    const firstSegment = pathSegments[0];
    if (!firstSegment) return null;
    const snsHandle = firstSegment.replace(/^@/, "");
    if (!snsHandle) return null;

    return {
      snsType: "X",
      snsHandle,
    };
  }

  return null;
}

/**
 * 셀러 채널을 새 창으로 열 주소. 저장된 채널 주소를 먼저 쓰고, 없으면 아이디로 만든다.
 * 웹 주소(http·https)가 아닌 값은 링크로 걸지 않는다. 만들 수 없으면 null.
 */
export function sellerChannelHref(seller: {
  snsType: string;
  snsHandle?: string | null;
  channelUrl?: string | null;
}): string | null {
  const saved = seller.channelUrl?.trim();
  if (saved && /^https?:\/\//i.test(saved)) return saved;
  const handle = seller.snsHandle?.trim().replace(/^@/, "");
  if (!handle) return null;
  if (seller.snsType === "INSTAGRAM") return `https://www.instagram.com/${encodeURIComponent(handle)}`;
  if (seller.snsType === "X") return `https://x.com/${encodeURIComponent(handle)}`;
  if (seller.snsType === "YOUTUBE") {
    return handle.startsWith("UC")
      ? `https://www.youtube.com/channel/${encodeURIComponent(handle)}`
      : `https://www.youtube.com/@${encodeURIComponent(handle)}`;
  }
  return null;
}
