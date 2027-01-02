"use client";

import { FormDialogFrame } from "./form-dialog-frame";
import { useEffect, useState } from "react";
import { ExternalLink, X } from "lucide-react";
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
import { sellerChannelHref, formatSnsHandle } from "@/lib/channel-url";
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

  // 닫혀 있을 때는 듣지 않는다 — 목록 옆 정보 칸의 Esc 와 겹친다.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // 안쪽 메뉴·창이 먼저 처리한 Esc(기본 동작이 막힌 것)는 그것만 닫는다.
      if (event.key === "Escape" && !event.defaultPrevented) onOpenChange(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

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
          aria-describedby={undefined}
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
              <DrawerDescription className="sr-only">
                셀러의 채널 주소나 이름을 적어 등록합니다.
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
  const channelHref = sellerChannelHref({ ...seller, snsHandle: sellerHandle });
  const channelLabel = sellerHandle ? formatSnsHandle(seller.snsType, sellerHandle) : channelHref ? "채널 열기" : null;
  const sellerMeta = (
    <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="shrink-0">{displayLabel(snsTypeLabels, seller.snsType)}</span>
      {channelLabel ? (
        <>
          <span aria-hidden="true">·</span>
          {channelHref ? (
            <a
              href={channelHref}
              target="_blank"
              rel="noopener noreferrer"
              title="새 창으로 채널 열기"
              className="relative inline-flex min-h-6 min-w-0 items-center gap-1 rounded-sm pointer-coarse:after:absolute pointer-coarse:after:-inset-x-2 pointer-coarse:after:-inset-y-2.5 font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <span className="truncate">{channelLabel}</span>
              <ExternalLink className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
            </a>
          ) : (
            <span className="truncate">{channelLabel}</span>
          )}
        </>
      ) : null}
      {seller.category ? (
        <>
          <span aria-hidden="true">·</span>
          <span className="truncate">{seller.category}</span>
        </>
      ) : null}
    </p>
  );

  return isDesktop ? (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        style={{ width: "min(640px, 96vw)", maxWidth: "min(640px, 96vw)" }}
        className="flex flex-col gap-0 overflow-hidden border-l border-border bg-card p-0"
      >
        <SheetHeader className="shrink-0 border-b border-border px-6 py-5">
          <SheetTitle className="break-words pr-8">{sellerTitle}</SheetTitle>
          {sellerMeta}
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
          <div className="min-w-0">
            <DrawerTitle className="break-words text-left">{sellerTitle}</DrawerTitle>
            {sellerMeta}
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
