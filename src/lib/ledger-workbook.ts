import {
  LEDGER_CATEGORIES,
  LEDGER_EVIDENCES,
  doubleAccountOf,
  isCard,
  toBookLines,
  toJournal,
  type BookLine,
  type LedgerRow,
} from "@/lib/ledger-book";

/** 이 해부터 복식부기 의무자다(2026년 귀속까지는 간편장부). */
export const DOUBLE_ENTRY_FROM_YEAR = 2027;

type Cell = string | number | null;

const evidenceLabel = (line: BookLine) => (line.row.evidence ? LEDGER_EVIDENCES[line.row.evidence].label : "");
/** 신고 전에 사람이 봐야 하는 줄에 붙는 말. */
function noteOf(line: BookLine): string {
  if (line.withheld !== 0) return `원천세 ${line.withheld.toLocaleString("ko-KR")}원을 떼기 전 금액`;
  if (line.kind === "income" && line.row.evidence === "PLATFORM") return "수수료를 뺀 입금액 · 신고 전 판매 총액으로 바꾸기";
  return "";
}
const monthLabel = (date: string) => `${Number(date.slice(5, 7))}월`;

/** 내려받을 표의 내용. 2026년까지는 국세청 간편장부 순서, 2027년부터는 통합장부 탭과 같은 열 순서다. */
export function buildLedgerSheets(year: number, rows: LedgerRow[]): { name: string; rows: Cell[][] }[] {
  const lines = toBookLines(rows);
  if (year < DOUBLE_ENTRY_FROM_YEAR) {
    return [
      {
        name: "간편장부",
        rows: [
          ["일자", "계정과목", "거래내용", "거래처", "수입 금액", "수입 부가세", "비용 금액", "비용 부가세", "고정자산 증감 금액", "고정자산 증감 부가세", "비고", "신고서 항목"],
          ...lines
            .filter((line) => line.kind !== "excluded")
            .map((line): Cell[] => {
              const { label, simpleItem } = LEDGER_CATEGORIES[line.category];
              const money = [line.supply, line.vat];
              const none = [null, null];
              return [
                line.row.date, label, line.row.method, line.row.counterparty,
                ...(line.kind === "income" ? [...money, ...none] : [...none, ...money]),
                ...none, [evidenceLabel(line), noteOf(line)].filter(Boolean).join(" · "), simpleItem,
              ];
            }),
        ],
      },
    ];
  }
  return [
    {
      name: "2_매출장",
      rows: [
        ["일자", "월", "거래유형", "거래처", "캠페인 / 품목명", "증빙유형", "공급가액", "부가세", "합계", "입금계좌", "입금상태", "비고"],
        ...lines
          .filter((line) => line.kind === "income")
          .map((line): Cell[] => [
            line.row.date, monthLabel(line.row.date), doubleAccountOf(line), line.row.counterparty, "", evidenceLabel(line),
            line.supply, line.vat, line.total, "사업용계좌", "완료", noteOf(line),
          ]),
      ],
    },
    {
      name: "3_매입_비용장",
      rows: [
        ["일자", "월", "계정과목", "거래처", "증빙유형", "결제수단", "공급가액", "부가세 (매입세액)", "합계", "부가세 공제여부", "경비 인정여부", "지급상태", "비고"],
        ...lines
          .filter((line) => line.kind === "expense")
          .map((line): Cell[] => [
            line.row.date, monthLabel(line.row.date), doubleAccountOf(line), line.row.counterparty, evidenceLabel(line),
            isCard(line.row) ? "사업용카드" : "사업용계좌",
            line.supply, line.vat, line.supply + line.vat, line.vat !== 0 ? "공제" : "불공제", "인정", "완료", noteOf(line),
          ]),
      ],
    },
    {
      name: "분개장",
      rows: [
        ["일자", "거래처", "계정", "차변", "대변"],
        ...toJournal(lines).map((line): Cell[] => [line.date, line.counterparty, line.account, line.debit, line.credit]),
      ],
    },
  ];
}

export async function buildLedgerWorkbook(year: number, rows: LedgerRow[]): Promise<Uint8Array<ArrayBuffer>> {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  for (const sheet of buildLedgerSheets(year, rows)) {
    const target = workbook.addWorksheet(sheet.name, { views: [{ state: "frozen", ySplit: 1 }] });
    target.addRows(sheet.rows);
    target.getRow(1).font = { bold: true };
    target.columns.forEach((column) => {
      column.width = 16;
      column.numFmt = "#,##0";
    });
  }
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
