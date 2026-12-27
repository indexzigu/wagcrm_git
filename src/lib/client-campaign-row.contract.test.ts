/** 주민등록번호는 캠페인 행에 실려 브라우저로 나가지 않는다 — `client-campaign-row.ts` 참고. */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { toClientCampaignRow } from "./client-campaign-row";

vi.mock("@/lib/campaign-row", () => ({
  toCampaignRow: () => ({ id: "c1", sellerName: "가상셀러", sellerResidentNumber: "900101-9234567", sellerRealName: "가상실명" }),
}));

/** 번호가 필요한 관리자 전용 신고 자료와 변환 자신. */
const DIRECT_USE = [
  "app/api/settlement/tax-filing-board/route.ts",
  "app/api/settlement/tax-invoice/route.ts",
  "app/api/settlement/withholding/route.ts",
  "lib/campaign-row.ts",
  "lib/client-campaign-row.ts",
  "lib/tax-invoice-board-data.ts",
];

describe("브라우저로 가는 캠페인 행", () => {
  it("주민등록번호와 실명 칸이 없다", () => {
    const row = toClientCampaignRow({} as never);
    expect(row).toEqual({ id: "c1", sellerName: "가상셀러" });
  });

  it("toCampaignRow 를 직접 부르는 곳은 정해진 파일뿐이다", () => {
    const root = join(process.cwd(), "src");
    const callers = readdirSync(root, { recursive: true, encoding: "utf8" })
      .map((file) => file.split("\\").join("/"))
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.|__tests__/.test(file))
      .filter((file) =>
        readFileSync(join(root, file), "utf8")
          .split("\n")
          .some((line) => !/^\s*(\*|\/\/|\/\*)/.test(line) && /\btoCampaignRow\b/.test(line)),
      );
    expect(callers.sort()).toEqual(DIRECT_USE);
  });
});
