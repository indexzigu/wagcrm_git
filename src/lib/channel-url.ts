export type ParsedChannelInfo = {
  snsType: "INSTAGRAM" | "YOUTUBE" | "X" | "BLOG";
  snsHandle: string;
};

/** 팔로워·이름을 자동으로 불러올 수 있는 채널. 블로그와 기타 채널은 직접 적는다. */
export function canCollectChannelInfo(snsType: string): boolean {
  return snsType === "INSTAGRAM" || snsType === "YOUTUBE" || snsType === "X";
}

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

  // 부분 일치로 보면 wix.com 같은 남의 주소가 X 로 읽힌다.
  if (/(^|\.)(x|twitter)\.com$/.test(hostname)) {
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

  if (hostname === "blog.naver.com" || hostname === "m.blog.naver.com") {
    // blog.naver.com/아이디 와 blog.naver.com/PostList.naver?blogId=아이디 두 꼴이 있다.
    const firstSegment = parsed.pathname.split("/").find((segment) => segment.length > 0);
    const snsHandle =
      parsed.searchParams.get("blogId") ??
      (firstSegment && !/\.(naver|nhn)$/i.test(firstSegment) ? firstSegment : null);
    return snsHandle ? { snsType: "BLOG", snsHandle } : null;
  }

  return null;
}

/**
 * 셀러 등록 창에 적은 주소를 읽는다. `https://` 를 빼고 적어도 받고, 아는 채널이 아니면
 * 「기타 채널」로 등록할 수 있게 주소에서 호스트와 경로를 아이디로 쓴다. 주소가 아니면 null.
 */
export function parseSellerChannelInput(
  input: string,
): { channelUrl: string; snsType: ParsedChannelInfo["snsType"] | "OTHER"; snsHandle: string } | null {
  const trimmed = input.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const channelUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(channelUrl);
  } catch {
    return null;
  }
  if (!/\.[a-z]{2,}$/i.test(url.hostname)) return null;
  // 「@아이디」는 주소가 아니다(점이 든 아이디가 https://아이디 로 읽힌다).
  if (trimmed.startsWith("@")) return null;
  const known = parseChannelUrl(channelUrl);
  if (known) return { channelUrl, ...known };
  const host = url.hostname.toLowerCase().replace(/^(www|m)\./, "");
  // 아는 채널의 첫 화면 주소(계정이 없는 주소)는 기타 채널로 넘기지 않는다.
  if (/(^|\.)(instagram\.com|youtube\.com|youtu\.be|twitter\.com|blog\.naver\.com)$/.test(host) || host === "x.com") {
    return null;
  }
  const path = url.pathname.replace(/\/+$/, "");
  // 계정이 물음표 뒤에 있는 주소(profile.php?id=…)는 그 값까지 있어야 서로 다른 셀러로 남는다.
  const ids = [...url.searchParams].filter(([key]) => /id$/i.test(key) && !/(clid|igshid|^utm_id)$/i.test(key));
  const query = ids.length > 0 ? `?${ids.map(([key, value]) => `${key}=${value}`).join("&")}` : "";
  return { channelUrl, snsType: "OTHER", snsHandle: `${host}${decodePath(path)}${query}` };
}

function decodePath(path: string): string {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

/** 채널 아이디 표기. 기타 채널의 아이디는 주소라서 `@` 를 붙이지 않는다. */
export function formatSnsHandle(snsType: string | null | undefined, snsHandle: string): string {
  return snsType === "OTHER" ? snsHandle : `@${snsHandle}`;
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
  if (seller.snsType === "BLOG") return `https://blog.naver.com/${encodeURIComponent(handle)}`;
  return null;
}
