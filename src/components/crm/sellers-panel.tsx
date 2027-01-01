"use client";

import { FormDialogFrame } from "./form-dialog-frame";
import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Dialog } from "@/components/ui/dialog";
import type { SellerSummary } from "@/lib/crm-types";
import { SellerCreationForm } from "./seller-creation-form";
import { snsTypeLabels } from "@/lib/crm-types";
import { displayLabel } from "@/lib/display-label";
import { filterNotionTemp } from "@/lib/notion-temp-filter";
import { SellerDetailContent } from "./seller-detail-content";

export type SellerPanelData = SellerSummary;

export type SellersPanelProps = {
  seller: SellerPanelData | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated?: (seller: SellerPanelData) => void;
  onCreated?: (seller: SellerPanelData) => void;
  onDeleted?: (sellerId: string) => void;
  mode?: "view" | "create";
};

function useDesktop() {
  const [isDesktop, setIsDesktop] = useState(true);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 768px)");
    const sync = () => setIsDesktop(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  return isDesktop;
}

export function SellersPanel({
  seller,
  open,
  onOpenChange,
  onUpdated,
  onCreated,
  onDeleted,
  mode = "view",
}: SellersPanelProps) {
  const isDesktop = useDesktop();

  // ESC key handler
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // 안쪽 메뉴·창이 먼저 처리한 Esc(기본 동작이 막힌 것)는 그것만 닫는다.
      if (event.key === "Escape" && !event.defaultPrevented) onOpenChange(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onOpenChange]);

  if (mode === "create") {
    const createBody = (
      <SellerCreationForm
        onCreated={onCreated}
        onSuccess={() => onOpenChange(false)}
        onCancel={() => onOpenChange(false)}
      />
    );

    return isDesktop ? (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <FormDialogFrame
          title="신규 셀러 등록"
          description="캠페인명과 영업 큐에서 사용할 셀러 식별 정보를 등록합니다."
        >
          {createBody}
        </FormDialogFrame>
      </Dialog>
    ) : (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent className="max-h-[88vh] px-5 pb-5 duration-300 ease-in-out">
          <DrawerHeader className="flex-row items-center justify-between px-0">
            <div>
              <DrawerTitle>신규 셀러 등록</DrawerTitle>
              <DrawerDescription>
                캠페인명과 영업 큐에서 사용할 셀러 식별 정보를 등록합니다.
              </DrawerDescription>
            </div>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => onOpenChange(false)}
              aria-label="닫기"
            >
              <X aria-hidden="true" />
            </Button>
          </DrawerHeader>
          <div className="overflow-y-auto">{createBody}</div>
        </DrawerContent>
      </Drawer>
    );
  }

  if (!seller) return null;

  const sellerTitle = filterNotionTemp(seller.name) || seller.alias || "이름 없는 셀러";
  const sellerHandle = filterNotionTemp(seller.snsHandle);
  const sellerMeta = [
    displayLabel(snsTypeLabels, seller.snsType),
    sellerHandle ? `@${sellerHandle}` : null,
    seller.category,
  ]
    .filter(Boolean)
    .join(" · ");

  return isDesktop ? (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        style={{ width: "min(640px, 96vw)", maxWidth: "min(640px, 96vw)" }}
        className="flex flex-col gap-0 overflow-hidden border-l border-border bg-card p-0"
      >
        <SheetHeader className="shrink-0 border-b border-border px-6 py-5">
          <SheetTitle className="break-words pr-8">{sellerTitle}</SheetTitle>
          <p className="truncate text-xs text-muted-foreground">{sellerMeta}</p>
          <SheetDescription className="sr-only">셀러 상세</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-hidden px-6 pb-5">
          <SellerDetailContent
            seller={seller}
            onUpdated={onUpdated}
            onDeleted={onDeleted}
            onClose={() => onOpenChange(false)}
          />
        </div>
      </SheetContent>
    </Sheet>
  ) : (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent className="max-h-[88vh] px-5 pb-5 duration-300 ease-in-out">
        <DrawerHeader className="flex-row items-center justify-between px-0">
          <div>
            <DrawerTitle className="break-words">{sellerTitle}</DrawerTitle>
            <p className="truncate text-xs text-muted-foreground">{sellerMeta}</p>
            <DrawerDescription className="sr-only">셀러 상세</DrawerDescription>
          </div>
          <Button variant="ghost" size="icon" onClick={() => onOpenChange(false)} aria-label="닫기">
            <X aria-hidden="true" />
          </Button>
        </DrawerHeader>
        <div className="min-h-0 flex-1 overflow-hidden">
          <SellerDetailContent
            seller={seller}
            onUpdated={onUpdated}
            onDeleted={onDeleted}
            onClose={() => onOpenChange(false)}
          />
        </div>
      </DrawerContent>
    </Drawer>
  );
}
