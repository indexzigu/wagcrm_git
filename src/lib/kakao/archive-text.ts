/**
 * 카톡 대화 보관함 — 저장된 글(`WorkRecord.rawText`)을 화면에서 읽을 모양으로 푸는 순수 함수.
 * 화면과 서버가 함께 쓴다. 저장된 글은 고치지 않는다(해시가 바뀌면 재수집 때 중복된다 — `pii-mask.ts`).
 */
const FILE_EXTENSIONS = [
  "xlsx", "xls", "csv", "pdf", "docx", "doc", "pptx", "ppt", "hwpx", "hwp", "zip", "txt",
  "psd", "ai", "jpg", "jpeg", "png", "gif", "webp", "heic", "mp4", "mov",
] as const;

/** DB 에서 파일이 나온 글을 추릴 때 쓰는 조각. 정확한 판정은 `extractFiles` 가 한다. */
export const FILE_NEEDLES: readonly string[] = FILE_EXTENSIONS.map((extension) => `.${extension}`);
export const LINK_NEEDLES: readonly string[] = ["http://", "https://"];

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}」』”’]$/;
/** 직접 올린 대화(`KAKAO_TXT`)는 줄마다 `[14:05] 이름: ` 이 붙는다(`txt-chunker.ts`). */
const LINE_HEAD = /^\[\d{2}:\d{2}\] [^:]+: /;
const FILE_LINE = new RegExp(`^(?:파일\\s*:\\s*)?(\\S.{0,199}\\.(?:${FILE_EXTENSIONS.join("|")}))$`, "i");
const FILE_WORD = new RegExp(`[^\\s/\\\\:*?"<>|]{1,200}\\.(?:${FILE_EXTENSIONS.join("|")})(?![A-Za-z0-9])`, "gi");

const MASK_LABELS: Readonly<Record<string, string>> = {
  RRN: "주민번호 가림",
  EMAIL: "이메일 가림",
  PHONE: "전화번호 가림",
  ACCOUNT: "계좌번호 가림",
  TRACKING: "송장번호 가림",
  ADDRESS: "주소 가림",
};

/** 수집할 때 지운 자리의 영문 표시를 우리말로 바꾼다. */
export function readableMasks(text: string): string {
  return text.replace(/\[([A-Z]+)_MASKED\]/g, (token, kind: string) => (MASK_LABELS[kind] ? `(${MASK_LABELS[kind]})` : token));
}

function cleanUrl(raw: string): string {
  // 주소 안에서 열린 괄호를 닫는 `)` 는 주소의 일부다. 짝 없이 남은 `)` 만 뗀다.
  let unpaired = raw.split(")").length - raw.split("(").length;
  let end = raw.length;
  while (end > 0 && TRAILING_PUNCTUATION.test(raw[end - 1])) {
    if (raw[end - 1] === ")" && unpaired-- <= 0) break;
    end -= 1;
  }
  const url = raw.slice(0, end);
  return url.endsWith("_MASKED") ? `${url}]` : url;
}

/** 주소 안의 숫자까지 가려진 링크. 열 수 없으므로 글자로만 보여 준다. */
const isMaskedUrl = (url: string) => url.includes("_MASKED]");

export function extractLinks(text: string): string[] {
  return [...new Set((text.match(URL_PATTERN) ?? []).map(cleanUrl).filter((url) => !isMaskedUrl(url)))];
}

/** 글에 나온 파일 이름. 한 줄이 통째로 파일 이름이면 띄어쓰기까지 이름으로 본다. */
export function extractFiles(text: string): string[] {
  const names = text.split("\n").flatMap((line) => {
    const plain = line.replace(LINE_HEAD, "").replace(URL_PATTERN, " ").trim();
    const whole = FILE_LINE.exec(plain);
    return whole ? [whole[1]] : (plain.match(FILE_WORD) ?? []);
  });
  return [...new Set(names.map((name) => readableMasks(name.normalize("NFC"))))];
}

export type TextPart = { text: string; href?: string; hit?: boolean };

/** 찾는 말을 띄어쓰기로 나눈다. 모두 들어 있는 글만 찾는다. */
export function searchWords(query: string): string[] {
  return [...new Set(query.normalize("NFC").trim().split(/\s+/).filter(Boolean))];
}

/** 저장된 글을 링크와 찾은 말로 나누고 가린 자리를 우리말로 적는다. 링크 안의 찾은 말은 표시하지 않는다. */
export function splitText(text: string, words: readonly string[] = []): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const href = cleanUrl(match[0]);
    parts.push(...markWords(text.slice(last, match.index), words), isMaskedUrl(href) ? { text: readableMasks(href) } : { text: href, href });
    last = match.index + href.length;
  }
  parts.push(...markWords(text.slice(last), words));
  return parts;
}

function markWords(text: string, words: readonly string[]): TextPart[] {
  if (!text) return [];
  text = readableMasks(text);
  if (words.length === 0) return [{ text }];
  const pattern = new RegExp(`(${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return text
    .split(pattern)
    .map((piece, i) => (i % 2 === 1 ? { text: piece, hit: true } : { text: piece }))
    .filter((part) => part.text !== "");
}

/** 긴 글에서 찾은 말이 있는 줄 둘레만 남긴다. */
export function snippet(text: string, words: readonly string[], max = 120): string {
  const lower = text.toLowerCase();
  const at = Math.min(...words.map((word) => lower.indexOf(word.toLowerCase())).filter((index) => index >= 0), text.length);
  const lineStart = at === text.length ? 0 : text.lastIndexOf("\n", at) + 1;
  const start = at - lineStart > max / 2 && at < text.length ? at - Math.floor(max / 3) : lineStart;
  const lineEnd = text.indexOf("\n", Math.max(at, start));
  const end = Math.min(lineEnd === -1 ? text.length : lineEnd, start + max);
  return `${start > lineStart ? "…" : ""}${text.slice(start, end)}${end < (lineEnd === -1 ? text.length : lineEnd) ? "…" : ""}`;
}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** `toKstYmd` 와 같은 값. 한 번에 만 건 넘게 부르므로 날짜 서식기를 새로 만들지 않고 더해서 구한다. */
export const kstDay = (date: Date) => new Date(date.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
export const kstMonth = (date: Date) => kstDay(date).slice(0, 7);

/** KST 한 달의 시작과 다음 달 시작. */
export function kstMonthRange(month: string): { gte: Date; lt: Date } {
  const [year, value] = month.split("-").map(Number);
  const next = value === 12 ? `${year + 1}-01` : `${year}-${String(value + 1).padStart(2, "0")}`;
  return { gte: new Date(`${month}-01T00:00:00+09:00`), lt: new Date(`${next}-01T00:00:00+09:00`) };
}
