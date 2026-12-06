/**
 * Buyer identity normalization (pure). Channels format the same person differently
 * (`010-1234-5678` vs `+82 10 1234 5678`, `서울특별시` vs `서울`), so match keys are
 * built from these canonical forms. Returns null when the value cannot identify anyone
 * (masked `****`, empty, junk) — such values must never produce a key.
 */

const MOBILE = /^01[016789]\d{7,8}$/;
const LANDLINE = /^0[2-9]\d{7,9}$/;

export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = String(raw);
  if (text.includes("*")) return null;
  let digits = text.replace(/\D/g, "");
  if (digits.startsWith("82") && digits.length >= 11) {
    const rest = digits.slice(2);
    digits = rest.startsWith("0") ? rest : `0${rest}`;
  }
  // Excel stores phone columns as numbers and drops the leading 0 (010… → 10…).
  if (/^1[016789]\d{7,8}$/.test(digits)) digits = `0${digits}`;
  // Placeholders such as 010-0000-0000 / 02-1111-1111: the subscriber part is one repeated digit.
  const subscriber = digits.startsWith("02") ? digits.slice(2) : digits.slice(3);
  if (/^(\d)\1+$/.test(subscriber)) return null;
  // 050x = virtual "safe numbers" assigned per order; they identify no one across orders.
  if (digits.startsWith("050")) return null;
  if (MOBILE.test(digits) || LANDLINE.test(digits)) return digits;
  return null;
}

export function normalizeName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const name = String(raw).normalize("NFC").replace(/\s+/g, "");
  return name.length > 0 && !name.includes("*") ? name : null;
}

/** Long official province names → the short form most channels print. */
const PROVINCE_ALIASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^서울특별시/, "서울"],
  [/^부산광역시/, "부산"],
  [/^대구광역시/, "대구"],
  [/^인천광역시/, "인천"],
  [/^광주광역시/, "광주"],
  [/^대전광역시/, "대전"],
  [/^울산광역시/, "울산"],
  [/^세종특별자치시/, "세종"],
  [/^경기도/, "경기"],
  [/^강원특별자치도|^강원도/, "강원"],
  [/^충청북도/, "충북"],
  [/^충청남도/, "충남"],
  [/^전북특별자치도|^전라북도/, "전북"],
  [/^전라남도/, "전남"],
  [/^경상북도/, "경북"],
  [/^경상남도/, "경남"],
  [/^제주특별자치도|^제주도/, "제주"],
];

export function normalizeAddress(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let text = String(raw).normalize("NFC").trim().replace(/\([^)]*\)/g, "");
  for (const [pattern, short] of PROVINCE_ALIASES) {
    if (pattern.test(text)) {
      text = text.replace(pattern, short);
      break;
    }
  }
  const compact = text.replace(/[\s,]+/g, "");
  return compact.length > 0 && !compact.includes("*") ? compact : null;
}
