/**
 * 비용 장부(`/ledger`) 판정 SSOT(client-safe 순수) — 통장 내역 읽기, 중복 식별값, 분류 추천, 장부 행·분개.
 *
 * ⛔ 추천은 추천일 뿐이다. 오너가 확인한 줄(`confirmed`)만 합계와 내려받는 장부에 들어간다.
 * ⛔ 거래처 실명을 규칙에 적지 말 것(공개 레포) — 사람·회사별 분류는 오너가 확인한 줄에서 배운다.
 */
import { toKstYmd } from "@/lib/date-utils";
import { WITHHOLDING_RATE } from "@/lib/seller-tax-utils";
import { splitVatIncluded } from "@/lib/vat";

type Kind = "income" | "expense" | "excluded";

interface CategoryDef {
  label: string;
  kind: Kind;
  /** 2026년 간편장부의 신고서 항목 */
  simpleItem: string;
  /** 2027년 통합장부의 거래유형(수입) · 계정과목(비용) */
  doubleAccount: string;
  /** 증빙이 있을 때 부가세를 나눠 적는가. 접대·교통·차량처럼 공제받지 못하는 것은 false */
  vat: boolean;
}

export const LEDGER_CATEGORIES = {
  SALES: { label: "상품 판매", kind: "income", simpleItem: "매출액", doubleAccount: "공동구매", vat: true },
  COMMISSION: { label: "공구 수수료 수입", kind: "income", simpleItem: "매출액", doubleAccount: "위탁·중개수수료", vat: true },
  GOODS: { label: "상품 대금", kind: "expense", simpleItem: "당기 상품매입액", doubleAccount: "상품매입(원가)", vat: true },
  SELLER_FEE: { label: "셀러 수수료", kind: "expense", simpleItem: "지급수수료", doubleAccount: "셀러정산·수수료", vat: true },
  SERVICE_FEE: { label: "프로그램·이용료", kind: "expense", simpleItem: "지급수수료", doubleAccount: "지급수수료(PG·플랫폼·API·SaaS)", vat: true },
  AD: { label: "광고비", kind: "expense", simpleItem: "광고선전비", doubleAccount: "광고선전비", vat: true },
  SHIPPING: { label: "배송비", kind: "expense", simpleItem: "운반비", doubleAccount: "운반비·택배비", vat: true },
  TELECOM: { label: "통신비", kind: "expense", simpleItem: "기타", doubleAccount: "통신비·인터넷", vat: true },
  SUPPLIES: { label: "소모품", kind: "expense", simpleItem: "소모품비", doubleAccount: "소모품비", vat: true },
  RENT: { label: "임차료·관리비", kind: "expense", simpleItem: "지급임차료", doubleAccount: "임차료·관리비", vat: true },
  ENTERTAIN: { label: "거래처 식사·선물", kind: "expense", simpleItem: "기업업무추진비", doubleAccount: "접대비·회의비", vat: false },
  TRAVEL: { label: "출장·교통", kind: "expense", simpleItem: "여비교통비", doubleAccount: "기타비용", vat: false },
  VEHICLE: { label: "차량 유지", kind: "expense", simpleItem: "차량유지비", doubleAccount: "차량유지비", vat: false },
  INSURANCE: { label: "보험료", kind: "expense", simpleItem: "기타", doubleAccount: "보험료", vat: false },
  TAX: { label: "사업용 세금·공과금", kind: "expense", simpleItem: "제세공과금", doubleAccount: "세금과공과", vat: false },
  INTEREST: { label: "대출 이자", kind: "expense", simpleItem: "지급이자", doubleAccount: "지급이자(할부·대출이자)", vat: false },
  OTHER: { label: "그 밖의 비용", kind: "expense", simpleItem: "기타", doubleAccount: "기타비용", vat: true },
  PERSONAL: { label: "개인 지출·이체", kind: "excluded", simpleItem: "", doubleAccount: "인출금", vat: false },
  VAT_PAID: { label: "부가세 납부", kind: "excluded", simpleItem: "", doubleAccount: "부가세예수금", vat: false },
  WITHHOLDING_PAID: { label: "원천세 납부", kind: "excluded", simpleItem: "", doubleAccount: "예수금", vat: false },
  LOAN: { label: "대출·할부 원금", kind: "excluded", simpleItem: "", doubleAccount: "차입금", vat: false },
} as const satisfies Record<string, CategoryDef>;

export type LedgerCategory = keyof typeof LEDGER_CATEGORIES;
export const LEDGER_CATEGORY_KEYS = Object.keys(LEDGER_CATEGORIES) as [LedgerCategory, ...LedgerCategory[]];

/**
 * `vat` = 비용일 때 공제받을 부가세가 들어 있다고 보고 나눈다.
 * `salesVat` = 수입일 때 나눈다 — 판매 부가세는 증빙을 끊지 않았어도 내야 해서 비용과 기준이 다르다.
 */
export const LEDGER_EVIDENCES = {
  TAX_INVOICE: { label: "세금계산서", vat: true, salesVat: true },
  CARD: { label: "사업용카드", vat: true, salesVat: true },
  CASH_RECEIPT: { label: "현금영수증", vat: true, salesVat: true },
  PLATFORM: { label: "플랫폼 정산", vat: true, salesVat: true },
  OVERSEAS: { label: "해외 결제", vat: false, salesVat: false },
  EXEMPT: { label: "면세 계산서", vat: false, salesVat: false },
  WITHHOLDING: { label: "원천징수", vat: false, salesVat: false },
  SIMPLE: { label: "간이영수증", vat: false, salesVat: true },
  NONE: { label: "증빙 없음", vat: false, salesVat: true },
} as const;

export type LedgerEvidence = keyof typeof LEDGER_EVIDENCES;
export const LEDGER_EVIDENCE_KEYS = Object.keys(LEDGER_EVIDENCES) as [LedgerEvidence, ...LedgerEvidence[]];

export function needsEvidence(category: LedgerCategory): boolean {
  return LEDGER_CATEGORIES[category].kind !== "excluded";
}

export interface BankRow {
  bankKey: string;
  occurredAt: Date;
  /** 들어온 돈은 양수, 나간 돈은 음수 */
  amount: number;
  balance: number;
  counterparty: string;
  method: string;
}

export interface LedgerRow {
  id: string;
  date: string;
  amount: number;
  counterparty: string;
  method: string;
  category: LedgerCategory | null;
  evidence: LedgerEvidence | null;
}

/** 수집 경로마다 빈칸을 「+」로, 괄호를 전각으로 적는 차이를 지운다. */
export function normalizeCounterparty(name: string): string {
  return name.replace(/（/g, "(").replace(/）/g, ")").replace(/[+\s]+/g, " ").trim();
}

const parseMoney = (text: string | undefined): number | null => {
  const compact = (text ?? "").replace(/[,\s원]/g, "");
  if (compact === "") return 0;
  return /^-?\d+$/.test(compact) ? Number(compact) : null;
};

/**
 * 「은행DB」 탭을 복사해 붙인 글(탭 구분)을 읽는다. 열 순서: 날짜·시간·출금·입금·잔액·거래내용·거래구분·거래점·적요.
 * 식별값(날짜·시간·출금·입금·잔액)은 시트 스크립트와 같은 기준이라, 같은 날 같은 금액의 서로 다른 거래는 둘 다 남는다.
 */
export function parseBankPaste(text: string): { rows: BankRow[]; repeated: number; unreadable: string[] } {
  const byKey = new Map<string, BankRow>();
  let repeated = 0;
  const unreadable: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split("\t").map((cell) => cell.trim());
    const hasContent = cells.slice(0, 9).some((cell) => cell !== "" && cell !== "0");
    if (!hasContent || cells[0] === "거래일자" || cells[0] === "날짜") continue;

    const day = /^(\d{2}|\d{4})[-./](\d{1,2})[-./](\d{1,2})$/.exec(cells[0] ?? "");
    const clock = /^(\d{1,2}):(\d{1,2}):(\d{1,2})$/.exec(cells[1] ?? "");
    const [out, deposit, balance] = [parseMoney(cells[2]), parseMoney(cells[3]), parseMoney(cells[4])];
    if (!day || !clock || out == null || deposit == null || balance == null || !cells[4] || out === deposit) {
      unreadable.push(line);
      continue;
    }
    const two = (part: string) => part.padStart(2, "0");
    const ymd = `${day[1].length === 2 ? `20${day[1]}` : day[1]}-${two(day[2])}-${two(day[3])}`;
    const time = clock.slice(1, 4).map(two).join(":");
    const occurredAt = new Date(`${ymd}T${time}+09:00`);
    if (Number.isNaN(occurredAt.getTime()) || toKstYmd(occurredAt) !== ymd) {
      unreadable.push(line);
      continue;
    }
    const bankKey = [ymd, time, out, deposit, balance].join("|");
    if (byKey.has(bankKey)) {
      repeated += 1;
      continue;
    }
    byKey.set(bankKey, {
      bankKey,
      occurredAt,
      amount: deposit - out,
      balance,
      counterparty: normalizeCounterparty(cells[8] || cells[5] || "") || "이름 없음",
      method: cells[6] ?? "",
    });
  }
  return { rows: [...byKey.values()], repeated, unreadable };
}

const KEYWORDS: { deposit: boolean; words: RegExp; category: LedgerCategory; evidence?: LedgerEvidence }[] = [
  { deposit: true, words: /네이버파이낸셜|스마트스토어|^\(주\)카카오/, category: "SALES", evidence: "PLATFORM" },
  { deposit: false, words: /약국|병원|의원|치과|한의원|안경|네일|헤어|미용실/, category: "PERSONAL" },
  { deposit: false, words: /택시|티머니|코레일|한국철도/, category: "TRAVEL" },
  { deposit: false, words: /주유|주차|하이패스|도로공사|충전소/, category: "VEHICLE" },
  { deposit: false, words: /우체국|우편|택배|대한통운/, category: "SHIPPING" },
  { deposit: false, words: /텔레콤|통신|유플러스/, category: "TELECOM" },
  { deposit: false, words: /보험/, category: "INSURANCE" },
  { deposit: false, words: /OPENAI|ANTHROPIC|CLAUDE|VERCEL|SUPABASE|CLOUDFLARE|SLACK|NOTION|FIGMA/i, category: "SERVICE_FEE", evidence: "OVERSEAS" },
];

export interface LedgerGroup {
  key: string;
  counterparty: string;
  deposit: boolean;
  rows: LedgerRow[];
  total: number;
  category: LedgerCategory | null;
  evidence: LedgerEvidence | null;
  /** 추천의 근거 — 같은 거래처를 앞서 확인한 분류(`history`)인가, 이름으로 짐작한 것(`name`)인가 */
  suggestedBy: "history" | "name" | null;
}

const groupKey = (row: LedgerRow) => `${row.amount >= 0 ? "in" : "out"}|${row.counterparty}`;

/** 같은 거래처·같은 방향끼리 묶는다. 금액이 큰 묶음이 먼저 온다. */
export function groupUnconfirmed(rows: LedgerRow[]): LedgerGroup[] {
  const learned = new Map<string, LedgerRow>();
  for (const row of rows) {
    const known = learned.get(groupKey(row));
    if (row.category && (!known || known.date <= row.date)) learned.set(groupKey(row), row);
  }
  const groups = new Map<string, LedgerRow[]>();
  for (const row of rows) {
    if (row.category) continue;
    const key = groupKey(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups]
    .map(([key, members]): LedgerGroup => {
      const { counterparty, amount } = members[0];
      const deposit = amount >= 0;
      const before = learned.get(key);
      const guess = before ? undefined : KEYWORDS.find((rule) => rule.deposit === deposit && rule.words.test(counterparty));
      const category = before?.category ?? guess?.category ?? null;
      const card = members.every((row) => row.method === "체크") ? ("CARD" as const) : null;
      return {
        key,
        counterparty,
        deposit,
        rows: members,
        total: members.reduce((sum, row) => sum + row.amount, 0),
        category,
        evidence: before?.evidence ?? guess?.evidence ?? card,
        suggestedBy: before ? "history" : guess ? "name" : null,
      };
    })
    .sort((a, b) => Math.abs(b.total) - Math.abs(a.total) || a.key.localeCompare(b.key));
}

export interface BookLine {
  row: LedgerRow;
  category: LedgerCategory;
  kind: Kind;
  /** 부가세를 뺀 금액. 비용 환불과 매출 취소는 음수다 */
  supply: number;
  vat: number;
  /** 거래처 몫에서 떼어 둔 원천세. `supply` 는 떼기 전 금액이다 */
  withheld: number;
  /** 통장에서 실제로 움직인 금액 */
  total: number;
}

/** 확인한 줄만 장부 행으로 바꾼다. */
export function toBookLines(rows: LedgerRow[]): BookLine[] {
  return rows
    .flatMap((row): BookLine[] => {
      if (!row.category) return [];
      const def = LEDGER_CATEGORIES[row.category];
      const total = def.kind === "income" ? row.amount : -row.amount;
      if (def.kind === "expense" && row.evidence === "WITHHOLDING") {
        const supply = Math.round(total / (1 - WITHHOLDING_RATE.total));
        return [{ row, category: row.category, kind: def.kind, supply, vat: 0, withheld: supply - total, total }];
      }
      const proof = row.evidence && LEDGER_EVIDENCES[row.evidence];
      const split = def.vat && proof && (def.kind === "income" ? proof.salesVat : proof.vat);
      const supply = split ? splitVatIncluded(total).supplyAmount : total;
      // 세액은 뺄셈으로 맞춘다 — 따로 반올림하면 합계가 통장 금액과 1원 어긋날 수 있다.
      return [{ row, category: row.category, kind: def.kind, supply, vat: total - supply, withheld: 0, total }];
    })
    .sort((a, b) => a.row.date.localeCompare(b.row.date));
}

export function summarizeBook(lines: BookLine[]) {
  const sum = (kind: Kind) => lines.reduce((total, line) => (line.kind === kind ? total + line.supply : total), 0);
  return { income: sum("income"), expense: sum("expense") };
}

export function doubleAccountOf(line: BookLine): string {
  if (line.category === "SELLER_FEE" && line.row.evidence === "WITHHOLDING") return `인건비·프리랜서(${WITHHOLDING_RATE.label})`;
  return LEDGER_CATEGORIES[line.category].doubleAccount;
}

export interface JournalLine {
  date: string;
  counterparty: string;
  account: string;
  debit: number;
  credit: number;
}

/** 통장 거래 한 건을 차변·대변으로 푼다. 음수 금액은 반대편에 양수로 적는다. */
export function toJournal(lines: BookLine[]): JournalLine[] {
  return lines.flatMap((line) => {
    const { date, counterparty } = line.row;
    const entry = (account: string, debit: number): JournalLine[] =>
      debit === 0 ? [] : [{ date, counterparty, account, debit: Math.max(debit, 0), credit: Math.max(-debit, 0) }];
    if (line.kind === "income") {
      return [...entry("보통예금", line.total), ...entry("매출", -line.supply), ...entry("부가세예수금", -line.vat)];
    }
    return [
      ...entry(doubleAccountOf(line), line.supply),
      ...entry("부가세대급금", line.vat),
      ...entry("예수금", -line.withheld),
      ...entry("보통예금", -line.total),
    ];
  });
}
