// 색 대비 계산·토큰 파싱 — 대비 계약 테스트들이 함께 쓴다.

/** `:root { ... }` 블록의 hex 토큰만 파싱한다(HSL 삼중항·rgba·var() 는 건너뜀). */
export function readRootTokens(css: string): Record<string, string> {
  const start = css.indexOf(":root {");
  if (start < 0) throw new Error(":root 블록 없음");
  const end = css.indexOf("\n}", start);
  const block = css.slice(start, end);
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)) out[m[1]] = m[2];
  return out;
}

export function luminance(hex: string): number {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
