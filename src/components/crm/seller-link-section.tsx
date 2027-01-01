"use client";

// ---------------------------------------------------------------------------
import { Button } from "@/components/ui/button";
import { DefinitionRow } from "./definition-row";
import { SellerIdentityInfo } from "./seller-identity-info";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SellerLinkSectionProps = {
  sellerId: string | null;
  sellerName: string | null;
  snsType: string | null;
  snsHandle: string | null;
  currentFollowers: number | null;
  fitLevel?: string | null;
  onLinkSeller?: () => void;
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function SellerLinkSection({
  sellerId,
  sellerName,
  snsType,
  snsHandle,
  currentFollowers,
  fitLevel,
  onLinkSeller,
}: SellerLinkSectionProps) {
  return (
    <DefinitionRow
      label="셀러"
      action={
        onLinkSeller ? (
          <Button variant="ghost" size="sm" aria-label={sellerId ? "셀러 바꾸기" : "셀러 연결"} onClick={onLinkSeller}>
            {sellerId ? "바꾸기" : "연결"}
          </Button>
        ) : null
      }
    >
      {sellerId ? (
        <SellerIdentityInfo
          sellerName={sellerName}
          snsType={snsType}
          snsHandle={snsHandle}
          followers={currentFollowers}
          fitLevel={fitLevel}
          variant="compact"
        />
      ) : (
        <span className="text-muted-foreground">없음</span>
      )}
    </DefinitionRow>
  );
}
