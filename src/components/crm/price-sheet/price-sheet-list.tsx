"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AssetSectionShell } from "@/components/crm/asset-section-shell";
import { Button } from "@/components/ui/button";
import { DataLoadError } from "@/components/ui/empty";
import { SearchableDropdown } from "@/components/crm/searchable-dropdown";
import { PriceSheetStatusBadge } from "./status-badge";
import { PaperclipIcon, FileSpreadsheetIcon, ImageIcon, FileTextIcon, PresentationIcon } from "lucide-react";
import { ListSkeleton } from "@/components/crm/list-skeleton";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const NONE_PARTNER_OPTION = { id: "__none__", name: "지정 안 함" };

type PriceSheetListItem = {
  id: string;
  partnerId: string | null;
  partner?: { id: string; name: string } | null;
  sourceFormat: string;
  extractPath: string;
  status: string;
  detectedTables: number;
  createdAt: string;
};

type PartnerOption = { id: string; name: string };

const FORMAT_ICON: Record<string, React.ElementType> = {
  XLSX: FileSpreadsheetIcon,
  CSV: FileSpreadsheetIcon,
  PPTX: PresentationIcon,
  PDF: FileTextIcon,
  IMAGE: ImageIcon,
};

const FORMAT_LABEL: Record<string, string> = {
  XLSX: "엑셀",
  CSV: "CSV",
  PPTX: "PPT",
  PDF: "PDF",
  IMAGE: "이미지",
};

const ACCEPTED_EXTENSIONS = ".xlsx,.xls,.csv,.pptx,.pdf,.png,.jpg,.jpeg,.webp";

export function PriceSheetList() {
  const router = useRouter();
  const [sheets, setSheets] = React.useState<PriceSheetListItem[]>([]);
  const [partners, setPartners] = React.useState<PartnerOption[]>([]);
  const [selectedPartnerId, setSelectedPartnerId] = React.useState<string>("__none__");
  const [loading, setLoading] = React.useState(true);
  const [uploading, setUploading] = React.useState(false);
  const [dragActive, setDragActive] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // 목록 조회 실패 — 업로드 오류(`error`)와 별개다. 실패를 「업로드된 가격표가 없습니다」로
  // 그리면 올린 가격표가 사라진 것으로 오판한다(interfaces 점검 #9).
  const [loadFailed, setLoadFailed] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const loadSheets = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/price-sheets");
      // ⚠️ 상태코드를 보지 않으면 오류 응답의 `priceSheets` 부재가 `[]` 로 떨어져 빈 목록이 된다.
      if (!res.ok) throw new Error(`가격표 목록 조회 실패 (${res.status})`);
      const data = await res.json();
      setSheets(data.priceSheets ?? []);
      setLoadFailed(false);
    } catch (loadError) {
      console.error("[price-sheets] 목록 조회 실패:", loadError);
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    loadSheets();
    fetch("/api/partners")
      .then((res) => res.json())
      .then((data) => setPartners(data.partners ?? []))
      .catch(() => setPartners([]));
  }, [loadSheets]);

  const handleUpload = React.useCallback(
    async (file: File) => {
      setError(null);
      setUploading(true);
      try {
        const formData = new FormData();
        formData.append("file", file);
        if (selectedPartnerId !== "__none__") {
          formData.append("partnerId", selectedPartnerId);
        }
        const res = await fetch("/api/price-sheets", { method: "POST", body: formData });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error ?? "업로드에 실패했습니다.");
          return;
        }
        router.push(`/assets/price-sheets/${data.priceSheet.id}`);
      } catch {
        setError("업로드 중 오류가 발생했습니다.");
      } finally {
        setUploading(false);
      }
    },
    [selectedPartnerId, router]
  );

  const onDrop = React.useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragActive(false);
      const file = e.dataTransfer.files?.[0];
      if (file) handleUpload(file);
    },
    [handleUpload]
  );

  return (
    <AssetSectionShell>
      <div className="px-5 py-5 md:px-8">
        {/* 카드 어디에 파일을 놓아도 올라간다. 놓는 자리를 따로 크게 두지 않는다. */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragActive(false);
          }}
          onDrop={onDrop}
          className={cn(
            "overflow-clip rounded-2xl border bg-card shadow-ambient transition-colors",
            dragActive ? "border-primary ring-2 ring-primary/20" : "border-panel-edge",
          )}
        >
          <div data-testid="price-sheet-toolbar" className="flex min-h-12 flex-wrap items-center justify-end gap-2 border-b border-border px-5 py-2">
            <span className="mr-auto text-xs text-muted-foreground" aria-live="polite">
              {uploading ? "업로드 중..." : dragActive ? "여기에 놓으면 올라갑니다" : loading || loadFailed ? "" : `${sheets.length}건`}
            </span>
            <span className="text-xs text-muted-foreground">올릴 거래처</span>
            <div className="w-48">
              <SearchableDropdown
                items={[NONE_PARTNER_OPTION, ...partners]}
                value={selectedPartnerId}
                onValueChange={setSelectedPartnerId}
                getSearchableText={(partner) => partner.name}
                getLabel={(partner) => partner.name}
                getValue={(partner) => partner.id}
                placeholder="거래처 선택 (미지정 가능)"
                emptyMessage="검색 결과 없음"
                triggerClassName="h-9 py-0 text-xs"
              />
            </div>
            <Button
              type="button"
              className="h-9 px-4 text-xs"
              disabled={uploading}
              title="엑셀, CSV, PPT, PDF, 이미지 (최대 20MB). 파일을 이 화면에 끌어다 놓아도 됩니다."
              onClick={() => {
                fileInputRef.current?.click();
              }}
            >
              <PaperclipIcon aria-hidden />
              파일 선택
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPTED_EXTENSIONS}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleUpload(file);
                e.target.value = "";
              }}
            />
          </div>
          {error && <p className="border-b border-border px-5 py-2 text-xs text-destructive">{error}</p>}
          {loadFailed ? (
            <DataLoadError
              title="가격표 목록을 불러오지 못했습니다."
              onRetry={() => void loadSheets()}
              retrying={loading}
            />
          ) : loading ? (
            <div className="p-5">
              <ListSkeleton label="가격표 목록 불러오는 중" rows={6} rowClassName="h-10" />
            </div>
          ) : sheets.length === 0 ? (
            <p className="px-5 py-10 text-center text-xs text-muted-foreground">업로드된 가격표 없음</p>
          ) : (
            <ul className="divide-y divide-border/60">
              {sheets.map((sheet) => {
                const Icon = FORMAT_ICON[sheet.sourceFormat] ?? FileTextIcon;
                return (
                  <li key={sheet.id}>
                    <Link
                      href={`/assets/price-sheets/${sheet.id}`}
                      className="flex h-11 items-center gap-3 px-5 text-xs transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
                    >
                      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                        {sheet.partner?.name ?? "거래처 미지정"}
                      </span>
                      <span className="w-16 shrink-0 text-muted-foreground">{FORMAT_LABEL[sheet.sourceFormat] ?? "파일"}</span>
                      <span className="w-16 shrink-0 text-right tabular-nums text-muted-foreground">
                        표 {sheet.detectedTables}개
                      </span>
                      <span className="w-24 shrink-0 text-right tabular-nums text-muted-foreground">
                        {formatDate(sheet.createdAt)}
                      </span>
                      <span className="flex w-24 shrink-0 justify-end">
                        <PriceSheetStatusBadge status={sheet.status} />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </AssetSectionShell>
  );
}
