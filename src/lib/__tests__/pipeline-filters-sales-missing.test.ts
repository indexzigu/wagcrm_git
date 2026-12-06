import { describe, expect, it } from "vitest";
import type { CampaignRow } from "../crm-types";
import { matchesSavedView } from "../pipeline-filters";

const row = (status: CampaignRow["status"], actualSales: number | null) =>
  ({ id: status, status, actualSales }) as unknown as CampaignRow;

describe("파이프라인 저장 필터 MISSING_SALES", () => {
  it("판매중·판매마감에서 실매출이 빈 캠페인만 고른다(오너 확정 2026-12-06)", () => {
    expect(matchesSavedView(row("ACTIVE", null), "MISSING_SALES")).toBe(true);
    expect(matchesSavedView(row("CLOSED", null), "MISSING_SALES")).toBe(true);
    expect(matchesSavedView(row("ACTIVE", 1000), "MISSING_SALES")).toBe(false);
    for (const status of ["PREPARATION", "SETTLEMENT_WAIT", "DROPPED"] as const) {
      expect(matchesSavedView(row(status, null), "MISSING_SALES")).toBe(false);
    }
  });
});
