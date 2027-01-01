"use client";
// 정산 단계의 「브랜드 주문내역」 업로드 — 브랜드가 정산 때 보내 준 주문 목록으로 매출 흐름·재구매를 본다.
// 설계 정본: docs/private/specs/2026-12-06-brand-order-upload-buyer-identity-design.md
// 화면에는 개수·합계만 보인다(구매자 개인정보는 서버가 암호화해 저장하고 응답에 싣지 않는다).
// 정산 금액(총거래액 등)은 바꾸지 않는다 — 업로드는 지표용이다.
import { HelpTip } from "@/components/crm/help-tip";
import { useCallback, useEffect, useRef, useState } from "react";
import { FileSpreadsheet, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { toast } from "@/lib/toast";

type Basis = "buyer" | "recipient" | "none";
type Summary = {
  rows: number;
  orders: number;
  quantity: number;
  amount: number;
  excludedRows: number;
  dateFrom: string;
  dateTo: string;
  basis: Basis;
};
type StoredSummary = Summary & { uploadedAt: string };
type Selection = {
  sheetName: string;
  headerRow: number;
  mapping: Partial<Record<string, number>>;
  returnSheets: string[];
};
type Preview = { selection: Selection; headers: string[]; skipped: number; summary: Summary & { byOption: { label: string; quantity: number }[] } };

/** 칸 대응을 고칠 수 있는 항목 — 화면 이름은 브랜드 파일에 흔히 쓰이는 말로. */
const COLUMN_LABELS: Array<[string, string]> = [
  ["orderedAt", "주문일"],
  ["orderKey", "주문번호"],
  ["product", "상품"],
  ["option", "옵션"],
  ["quantity", "수량"],
  ["amount", "금액"],
  ["status", "주문상태"],
  ["buyerName", "구매자"],
  ["buyerPhone", "구매자 연락처"],
  ["recipientName", "받는 사람"],
  ["recipientPhone", "받는 사람 연락처"],
  ["address", "주소"],
];

/** 서버의 고정 오류 코드 → 오너가 할 일이 보이는 문장. */
const ERROR_TEXT: Record<string, string> = {
  FILE_REQUIRED: "파일을 골라 주세요.",
  FILE_TOO_LARGE: "파일이 5MB보다 큽니다. 주문내역 시트만 남겨 다시 올려 주세요.",
  FILE_TYPE: "엑셀(xlsx·xls) 또는 CSV 파일만 올릴 수 있습니다.",
  FILE_UNREADABLE: "파일을 읽을 수 없습니다. 엑셀에서 다시 저장해 올려 주세요.",
  FILE_ENCRYPTED: "암호가 걸린 파일입니다. 엑셀에서 암호를 풀고 저장한 뒤 올려 주세요.",
  HEADER_NOT_FOUND: "주문내역을 찾지 못했습니다. 주문일·수량·상품(또는 옵션) 칸이 있는 시트가 필요합니다.",
  MAPPING_INCOMPLETE: "주문일·수량·상품(또는 옵션) 칸을 모두 골라 주세요.",
  TOO_MANY_ROWS: "주문이 5,000줄을 넘습니다. 이 캠페인 주문만 남겨 올려 주세요.",
  NO_ROWS: "읽을 주문 줄이 없습니다.",
  CAMPAIGN_ORDER_LINKED: "주문관리에 연동된 캠페인은 주문이 이미 들어오므로 올릴 수 없습니다.",
  SAVE_FAILED: "저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.",
};
const errorText = (code: unknown) => (typeof code === "string" && ERROR_TEXT[code]) || "처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.";

const fmt = (n: number) => n.toLocaleString("ko-KR");
const dateRange = (s: Summary) => (s.dateFrom === s.dateTo ? s.dateFrom : `${s.dateFrom} ~ ${s.dateTo.slice(5)}`);
/** 반영 시각(UTC ISO) → KST 날짜 yy-mm-dd. slice 만 하면 KST 오전 업로드가 전날로 찍힌다. */
const kstShortDate = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3_600_000).toISOString().slice(2, 10);

function BasisNote({ basis }: { basis: Basis }) {
  if (basis === "buyer") return null;
  return (
    <p className="text-xs text-muted-foreground">
      {basis === "recipient"
        ? "이 파일에는 구매자 칸이 없어 받는 사람 정보로 같은 고객을 찾습니다. 선물 주문은 다른 사람으로 셀 수 있습니다."
        : "이 파일에는 연락처·주소 칸이 없어 재구매 고객을 찾을 수 없습니다. 매출 흐름만 반영됩니다."}
    </p>
  );
}

export function ExternalOrderUploadSection({
  campaignId,
  grossSales,
  onSaved,
}: {
  campaignId: string;
  /** 정산에 입력된 총거래액 — 파일 금액 합계와 나란히 보여 차이를 확인한다(비교만, 고치지 않음). */
  grossSales: number;
  onSaved: () => void;
}) {
  const [stored, setStored] = useState<StoredSummary | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/campaigns/${campaignId}/external-orders`)
      .then((res) => (res.ok ? res.json() : { summary: null }))
      .then((json: { summary: StoredSummary | null }) => {
        if (!cancelled) setStored(json.summary);
      })
      .catch(() => {
        if (!cancelled) setStored(null);
      });
    return () => {
      cancelled = true;
    };
  }, [campaignId]);

  const send = useCallback(
    async (path: "preview" | "save", target: File, selection?: Selection) => {
      const body = new FormData();
      body.append("file", target);
      if (selection) body.append("selection", JSON.stringify(selection));
      const url = `/api/campaigns/${campaignId}/external-orders${path === "preview" ? "/preview" : ""}`;
      const res = await fetch(url, { method: "POST", body });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(errorText((json as { code?: unknown }).code));
      return json;
    },
    [campaignId],
  );

  const runPreview = async (target: File, selection?: Selection) => {
    setBusy(true);
    setError(null);
    try {
      setPreview((await send("preview", target, selection)) as Preview);
    } catch (err) {
      setPreview(null);
      setError(err instanceof Error ? err.message : errorText(null));
    } finally {
      setBusy(false);
    }
  };

  const onPick = (picked: File | undefined) => {
    if (!picked) return;
    setFile(picked);
    void runPreview(picked);
  };

  const onMappingChange = (column: string, value: string) => {
    if (!file || !preview) return;
    const mapping = { ...preview.selection.mapping };
    if (value === "") delete mapping[column];
    else mapping[column] = Number(value);
    void runPreview(file, { ...preview.selection, mapping });
  };

  const reset = () => {
    setFile(null);
    setPreview(null);
    setError(null);
    if (inputRef.current) inputRef.current.value = "";
  };

  const save = async () => {
    if (!file || !preview) return;
    setBusy(true);
    setError(null);
    try {
      const json = (await send("save", file, preview.selection)) as { summary: StoredSummary | null };
      setStored(json.summary);
      reset();
      toast.success("주문내역을 반영했습니다.");
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : errorText(null));
    } finally {
      setBusy(false);
    }
  };

  const shown = preview?.summary ?? stored;
  const amountGap = shown && shown.amount > 0 && grossSales > 0 ? shown.amount - grossSales : null;

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-1">
            <h3 className="text-sm font-semibold text-foreground">브랜드 주문내역</h3>
            <HelpTip
              label="브랜드 주문내역"
              text="정산 때 받은 주문내역을 올리면 매출 흐름과 재구매 고객이 이 화면에 나옵니다. 정산에 입력한 금액은 바뀌지 않습니다."
              className="-my-1"
            />
          </div>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          className="sr-only"
          aria-label="주문내역 파일 고르기"
          onChange={(e) => onPick(e.target.files?.[0])}
        />
        {!preview && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => inputRef.current?.click()}>
            <Upload className="size-3.5" aria-hidden />
            {stored ? "다시 올리기" : "파일 올리기"}
          </Button>
        )}
      </div>

      {error && (
        <p role="alert" className="text-xs text-status-urgent-text">
          {error}
        </p>
      )}

      {shown && (
        <div className="rounded-xl border border-border bg-muted/40 p-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
            <FileSpreadsheet className="size-3.5" aria-hidden />
            {preview ? `미리보기 · ${preview.selection.sheetName} 시트` : `반영됨 · ${stored ? kstShortDate(stored.uploadedAt) : ""}`}
            {shown.dateFrom && ` · 주문 ${dateRange(shown)}`}
          </div>
          <dl className="grid grid-cols-3 gap-x-4 gap-y-1.5 text-xs">
            <div>
              <dt className="text-muted-foreground">주문</dt>
              <dd className="text-sm font-semibold tabular-nums text-foreground">{fmt(shown.orders)}건</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">수량</dt>
              <dd className="text-sm font-semibold tabular-nums text-foreground">{fmt(shown.quantity)}개</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">금액 합계</dt>
              <dd className="text-sm font-semibold tabular-nums text-foreground">
                {shown.amount > 0 ? `${fmt(shown.amount)}원` : "금액 칸 없음"}
              </dd>
            </div>
          </dl>
          {preview && preview.summary.byOption.length > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">
              옵션별 수량 ·{" "}
              {preview.summary.byOption
                .slice(0, 5)
                .map((o) => `${o.label} ${fmt(o.quantity)}개`)
                .join(" · ")}
              {preview.summary.byOption.length > 5 && ` 외 ${preview.summary.byOption.length - 5}개`}
            </p>
          )}
          <div className="mt-2 space-y-1">
            {shown.excludedRows > 0 && (
              <p className="text-xs text-muted-foreground">취소·반품 {fmt(shown.excludedRows)}줄은 빼고 셉니다.</p>
            )}
            {preview && preview.skipped > 0 && (
              <p className="text-xs text-muted-foreground">주문일·수량을 읽지 못한 {fmt(preview.skipped)}줄은 건너뜁니다.</p>
            )}
            {amountGap !== null && amountGap !== 0 && (
              <p className="text-xs text-foreground">
                정산에 입력한 총거래액보다 <span className="font-medium tabular-nums">{fmt(Math.abs(amountGap))}원</span>{" "}
                {amountGap > 0 ? "많습니다" : "적습니다"}. 배송비·할인 포함 여부를 확인해 보세요.
              </p>
            )}
            <BasisNote basis={shown.basis} />
          </div>
        </div>
      )}

      {preview && (
        <details className="rounded-xl border border-border p-3">
          <summary className="cursor-pointer text-xs font-medium text-foreground">읽은 칸 확인 · 고치기</summary>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {COLUMN_LABELS.map(([column, label]) => (
              <label key={column} className="flex items-center justify-between gap-2 text-xs">
                <span className="text-muted-foreground">{label}</span>
                <select
                  className="h-8 w-40 rounded-xl border border-key-edge bg-card px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring shadow-key"
                  value={preview.selection.mapping[column] ?? ""}
                  disabled={busy}
                  onChange={(e) => onMappingChange(column, e.target.value)}
                >
                  <option value="">선택 안 함</option>
                  {preview.headers.map((header, index) => (
                    <option key={index} value={index}>
                      {header || `${index + 1}번째 칸`}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </details>
      )}

      {preview && (
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" disabled={busy} onClick={reset}>
            취소
          </Button>
          <Button size="sm" disabled={busy || preview.summary.orders === 0} onClick={() => void save()}>
            {stored ? "이 파일로 바꾸기" : "반영하기"}
          </Button>
        </div>
      )}
    </div>
  );
}
