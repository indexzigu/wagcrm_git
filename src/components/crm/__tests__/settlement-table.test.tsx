// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { SettlementTable } from "../settlement-table";
import type { CampaignRow } from "@/lib/crm-types";

/**
 * 정산 단계를 **접근 가능한 이름**으로 찾아 단계 요소(`<li>`)를 돌려준다.
 *
 * 보이는 글자는 축약(「공급 지급」, `aria-hidden`)이고 전체 이름은 `sr-only` 가 진다. ⛔ 잡힌 노드의
 * className 을 바로 단언하지 말 것 — `sr-only` span 이라 무의미한 초록이 된다. 막대·글자는 아래 도우미로 본다.
 */
function step(accessibleName: string): HTMLElement {
  const item = screen.getByText(accessibleName).closest("li");
  if (!item) throw new Error(`단계 요소를 찾지 못했다: ${accessibleName}`);
  return item;
}
const bar = (item: HTMLElement) => item.children[0] as HTMLElement;
const face = (item: HTMLElement) => item.children[1] as HTMLElement;
const nameLine = (item: HTMLElement) => face(item).children[0].textContent;
const dateLine = (item: HTMLElement) => face(item).children[1].textContent;

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const campaign: CampaignRow = {
  id: "camp-1",
  dealId: "deal-1",
  sellerId: "seller-1",
  campaignName: null,
  salesCode: null,
  dealName: "글로우 앰플 4차",
  partnerName: "코링코",
  sellerName: "미나",
  snsType: "INSTAGRAM",
  snsHandle: "@mina",
  startDate: "2026-01-01",
  endDate: "2026-01-31",
  periodUnset: false,
  salesChannel: "OWN_MALL",
  baseNaverLink: "",
  generatedTrackingLink: "",
  actualSales: 500000,
  settlementSales: 300000,
  operatingProfit: 120000,
  totalMarginRate: 30,
  sellerMarginRate: 10,
  netMarginRate: 20,
  status: "SETTLEMENT_IN_PROGRESS",
  isManualMargin: false,
  assignedTo: null,
  updatedAt: "2026-01-10T00:00:00Z",
  deal: {
    brandName: "브랜드A",
    costPrice: 1000,
    sellingPrice: 2000,
  },
  followerHistory: [],
  activityHistory: [],
  notes: [],
};

describe("SettlementTable", () => {
  it("판매 조건과 셀러를 한 단추로 보이고 브랜드·수수료매출을 목록에서 바로 보인다", () => {
    render(
      <SettlementTable
        campaigns={[campaign]}
        onSelectCampaign={vi.fn()}
        onRefresh={vi.fn(async () => {})}
        loading={false}
        selectedIds={[]}
        onToggleRow={vi.fn()}
        onToggleAll={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: /글로우 앰플 4차.*미나/ })).toBeInTheDocument();
    expect(screen.getByText("브랜드A")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "수수료매출" })).toBeInTheDocument();
  });

  it("캠페인 칸은 두 줄뿐이다 — 이름은 말줄임, 회차와 기간은 줄어들지 않는다(오너 지적 2026-12-28)", () => {
    const longName = "아주 긴 판매 조건 이름이 이어지는 유산균 3개월분 대용량 세트";
    renderTable([{ ...campaign, dealName: longName, roundNumber: 3 }]);
    const button = screen.getByRole("button", { name: new RegExp(longName) });
    const lines = button.lastElementChild!;
    expect(lines.children).toHaveLength(2);
    expect(lines.children[0].className).toContain("truncate");
    expect(button.innerHTML).not.toContain("line-clamp");
    expect(screen.getByText("(3차)").className).toContain("shrink-0");
    expect(screen.getByText("01.01 ~ 01.31").className).toContain("shrink-0");
    // 잘린 이름 전체와 연도는 호버로 볼 수 있다.
    expect(button.title).toBe(`${longName} - 미나 (3차) · 26-01-01 ~ 26-01-31`);
  });

  it("단계 하나는 이름 한 줄과 날짜 한 줄이고 줄바꿈하지 않는다(오너 지적 2026-12-28)", () => {
    renderTable([{ ...campaign, supplierInvoiceIssuedAt: "2026-12-26" }]);
    const items = Array.from(document.querySelectorAll("tbody li")) as HTMLElement[];
    expect(items).toHaveLength(4);
    for (const item of items) {
      expect(face(item).children).toHaveLength(2);
      expect(face(item).className).toContain("whitespace-nowrap");
      // 이름은 「상대 2자 + 행위 2자」를 넘지 않는다 — 넘으면 칸(57px)을 벗어나 가로 스크롤이 생긴다.
      expect(nameLine(item)!.length).toBeLessThanOrEqual(5);
      expect(dateLine(item)!.length).toBeLessThanOrEqual(8);
    }
  });
});

// 기존 픽스처는 `sellerTaxType` 이 없어 **개인 셀러로 판정된다**(사업자번호가 없으면
// 개인 — `isIndividualSeller` 기본값). 법인 케이스는 별도 픽스처가 필요하다.
const businessCampaign: CampaignRow = {
  ...campaign,
  sellerTaxType: "BUSINESS",
  sellerCompanyBusinessNumber: "0000000000",
};

const renderTable = (rows: CampaignRow[]) =>
  render(
    <SettlementTable
      campaigns={rows}
      onSelectCampaign={vi.fn()}
      onRefresh={vi.fn(async () => {})}
      loading={false}
      selectedIds={[]}
      onToggleRow={vi.fn()}
      onToggleAll={vi.fn()}
    />,
  );

describe("SettlementTable 계산서 열", () => {
  it("채널별로 상대와 방향을 판정표에서 파생한다", () => {
    const own = renderTable([{ ...businessCampaign, salesChannel: "OWN_MALL" }]);
    expect(step("공급사 계산서 수취 미완료")).toBeInTheDocument();
    expect(step("셀러 계산서 수취 미완료")).toBeInTheDocument();
    own.unmount();

    const brand = renderTable([{ ...businessCampaign, salesChannel: "BRAND_MALL" }]);
    expect(step("공급사 계산서 발행 미완료")).toBeInTheDocument();
    expect(step("셀러 계산서 수취 미완료")).toBeInTheDocument();
    brand.unmount();

    renderTable([{ ...businessCampaign, salesChannel: "SELLER_MALL" }]);
    expect(step("공급사 계산서 수취 미완료")).toBeInTheDocument();
    expect(step("셀러 계산서 발행 미완료")).toBeInTheDocument();
  });

  it("처리된 슬롯만 완료 색을 받고 미처리는 무채색이다", () => {
    renderTable([
      {
        ...businessCampaign,
        salesChannel: "SELLER_MALL",
        supplierInvoiceIssuedAt: "2026-08-05",
        sellerInvoiceIssuedAt: null,
      },
    ]);

    const done = step("공급사 계산서 수취 완료");
    expect(bar(done).className).toContain("bg-status-success");
    expect(done.querySelector("svg")).not.toBeNull(); // 색 말고도 체크 표시가 완료를 말한다
    expect(dateLine(done)).toBe("08.05");
    const todo = step("셀러 계산서 발행 미완료");
    expect(bar(todo).className).not.toContain("status-success");
    expect(todo.querySelector("svg")).toBeNull();
  });

  it("개인 셀러의 셀러 칸은 「해당 없음」이고 사유가 이름과 title 양쪽에 실린다", () => {
    renderTable([{ ...campaign, salesChannel: "SELLER_MALL", sellerTaxType: "INDIVIDUAL" }]);

    // 2026-08-26 이후 두 가지가 강해졌다:
    // ① 상대가 살아났다 — 종전 표기는 맨 "해당 없음" 이라 **어느 쪽이** 해당 없는지 배지만
    //    봐서는 알 수 없었다(지금 배지는 「셀러」, 날짜 자리에 「해당없음」).
    // ② 사유가 **접근 가능한 이름**에 들어갔다 — 종전에는 `title` 로만 붙어 화면리더
    //    사용자에게 전달되는 경로가 아예 없었다.
    // ⛔ 사유를 이름에서 빼고 title 로만 되돌리지 말 것.
    const name = "셀러 계산서 발행 해당없음 개인 셀러(원천징수 대상)";
    const item = step(name);
    // title 은 `aria-hidden` 안쪽이 진다(바깥에 두면 이름 사본이 낭독된다).
    expect(face(item).getAttribute("aria-hidden")).toBe("true");
    expect(face(item).title).toBe(name);
    // 보이는 표기: 이름 줄은 상대만, 「해당없음」 낱말은 날짜 줄.
    expect(nameLine(item)).toBe("셀러");
    expect(dateLine(item)).toBe("해당없음");
    // 공급사 의무는 셀러 세무 유형과 무관하다 — 사라지면 안 된다.
    expect(step("공급사 계산서 수취 미완료")).toBeInTheDocument();
  });

  it("배지의 보이는 글자는 「상대 2자 + 행위 2자」 축약 라벨이다(2026-10-22 오너 확정)", () => {
    renderTable([{ ...businessCampaign, salesChannel: "BRAND_MALL" }]);
    // 보이는 축약은 `aria-hidden` 안쪽에 있다 — 화면리더는 전체 이름(sr-only)만 읽는다.
    const visible = (name: string) => nameLine(step(name));
    expect(visible("공급사 입금 미완료")).toBe("공급 입금");
    expect(visible("셀러 지급 미완료")).toBe("셀러 지급");
    expect(visible("공급사 계산서 발행 미완료")).toBe("공급 발행");
    expect(visible("셀러 계산서 수취 미완료")).toBe("셀러 수취");
    // 아이콘 시절 범례 줄은 없어졌다 — 글자가 곧 뜻이다.
    // 범례 항목은 낱말 하나짜리였다 — 배지 축약(「공급 수취」)과 정확 일치로 갈린다.
    for (const legendWord of ["공급사", "입금", "지급", "수취", "발행"]) {
      expect(screen.queryByText(legendWord)).toBeNull();
    }
  });

  it("⛔ 의무가 없어도 값이 있으면 날짜를 계속 보여준다", () => {
    // 2026-08-07 설계 §4-2 회귀 방어선 — 기록이 화면에서 사라지면 오너가 해제할
    // 경로도 없어진다. 프로덕션에 이런 레거시 행이 실재한다.
    renderTable([
      {
        ...campaign,
        salesChannel: "SELLER_MALL",
        sellerTaxType: "INDIVIDUAL",
        sellerInvoiceIssuedAt: "2026-08-06",
      },
    ]);

    expect(step("셀러 계산서 발행 해당없음 개인 셀러(원천징수 대상)")).toBeInTheDocument();
    expect(dateLine(step("셀러 계산서 발행 해당없음 개인 셀러(원천징수 대상)"))).toBe("08.06");
    // 날짜가 남은 레거시 행은 날짜 자리를 날짜가 쓴다 — 「해당없음」 낱말을 나란히 두지 않는다(열 폭).
    expect(screen.queryByText("해당없음")).toBeNull();
  });

  it("「다음 업무」 열이 사라지고 입금·지급 열은 심각도 축을 얹지 않는다", () => {
    // 종전에는 이 칸이 지연 경고를 소유했다. 2026-08-25 오너 결정으로 제거했다 —
    // 이 표의 모집단이 `endDate` 월 필터라 판정식과 축이 같아 과거 달에서는 전 행이
    // 켜졌고(변별력 0), 판정이 같은 칸의 예정일 대신 종료일+14 를 봤다. 정산 지연의
    // 정본은 `buildOverdueSettlementItems`(대시보드 아젠다) 하나다.
    // 아래는 그 재유입 방어선이다 — 임계를 확실히 넘긴 과거 종료일 + 입금·지급 미완이라
    // 구 판정이라면 반드시 켜졌을 행이다.
    renderTable([
      {
        ...businessCampaign,
        endDate: "2020-01-01",
        isDepositReceived: false,
        isPayoutCompleted: false,
      },
    ]);

    expect(screen.queryByText("다음 업무")).not.toBeInTheDocument();
    expect(screen.getByText("계산서")).toBeInTheDocument();

    const scheduleCell = step("공급사 지급 미완료").closest("td");
    expect(scheduleCell).not.toBeNull();
    expect(scheduleCell!.textContent).not.toMatch(/지연/);
    // 진행 축(지급 배지와 날짜)은 그대로 남는다 — 칸을 통째로 비운 것이 아니다.
    expect(step("셀러 지급 미완료").closest("td")).toBe(scheduleCell);
  });

  it("입금·지급 단계도 채널 슬롯에서 파생한다 — 자사몰은 지급 두 줄, 입금 줄 없음(#452)", () => {
    const own = renderTable([
      {
        ...businessCampaign,
        salesChannel: "OWN_MALL",
        expectedSupplierPayoutDate: "2026-08-21",
        expectedPayoutDate: "2026-08-22",
      },
    ]);
    expect(step("공급사 지급 미완료")).toBeInTheDocument();
    expect(step("셀러 지급 미완료")).toBeInTheDocument();
    // 이 계약이 지키는 것은 「자사몰 **행**에 입금 줄이 없다」이므로 배지의 접근 가능한 이름으로
    // 좁힌다(배지 이름은 항상 완료/미완료로 끝난다).
    expect(screen.queryByText(/입금\s+(완료|미완료)/)).not.toBeInTheDocument();
    // 공급사 줄은 전용 필드를, 셀러 줄은 기존 payout 필드를 읽는다(카드와 같은 매핑).
    expect(dateLine(step("공급사 지급 미완료"))).toBe("08.21 예정");
    expect(dateLine(step("셀러 지급 미완료"))).toBe("08.22 예정");
    own.unmount();

    const brand = renderTable([{ ...businessCampaign, salesChannel: "BRAND_MALL" }]);
    expect(step("공급사 입금 미완료")).toBeInTheDocument();
    expect(step("셀러 지급 미완료")).toBeInTheDocument();
    brand.unmount();

    renderTable([{ ...businessCampaign, salesChannel: "SELLER_MALL" }]);
    expect(step("셀러 입금 미완료")).toBeInTheDocument();
    expect(step("공급사 지급 미완료")).toBeInTheDocument();
  });

  it("자사몰 지급 단계의 완료 색은 각 레그의 플래그를 따로 따른다", () => {
    renderTable([
      {
        ...businessCampaign,
        salesChannel: "OWN_MALL",
        isSupplierPayoutCompleted: true,
        supplierPayoutCompletedAt: "2026-08-20",
        isPayoutCompleted: false,
      },
    ]);
    expect(bar(step("공급사 지급 완료")).className).toContain("bg-status-success");
    expect(bar(step("셀러 지급 미완료")).className).not.toContain("status-success");
  });

  it("완료일은 실제 완료일을, 미완료는 「예정」·「미완료」 낱말을 보인다(색만으로 전하지 않는다)", () => {
    renderTable([
      {
        ...businessCampaign,
        salesChannel: "OWN_MALL",
        isSupplierPayoutCompleted: true,
        expectedSupplierPayoutDate: "2026-08-18",
        supplierPayoutCompletedAt: "2026-08-20",
        isPayoutCompleted: false,
        expectedPayoutDate: null,
        payoutCompletedAt: null,
      },
    ]);
    expect(dateLine(step("공급사 지급 완료"))).toBe("08.20");
    expect(dateLine(step("셀러 지급 미완료"))).toBe("미완료");
    // 연도까지는 title 이 말한다(칸이 좁아 월·일만 보인다).
    expect(face(step("공급사 지급 완료")).title).toBe("공급사 지급 완료 · 2026-08-20");
  });

  it("다음 할 단계는 행마다 하나뿐이고 계산서가 돈보다 먼저다 — 판정은 「정산처리」 목록과 같다", () => {
    const current = () => Array.from(document.querySelectorAll('[aria-current="step"]')) as HTMLElement[];

    const first = renderTable([{ ...businessCampaign, supplierInvoiceIssuedAt: "2026-08-05" }]);
    expect(current()).toEqual([step("셀러 계산서 수취 미완료")]);
    expect(face(current()[0]).className).toContain("font-semibold");
    first.unmount();

    // 개인 셀러는 셀러 계산서가 해당 없음이라 건너뛰고 돈 단계로 넘어간다.
    const second = renderTable([
      { ...campaign, sellerTaxType: "INDIVIDUAL", supplierInvoiceIssuedAt: "2026-08-05" },
    ]);
    expect(current()).toEqual([step("공급사 지급 미완료")]);
    second.unmount();

    // 다 끝난 행에는 강조가 없다.
    renderTable([
      {
        ...campaign,
        sellerTaxType: "INDIVIDUAL",
        supplierInvoiceIssuedAt: "2026-08-05",
        isSupplierPayoutCompleted: true,
        isPayoutCompleted: true,
      },
    ]);
    expect(current()).toHaveLength(0);
  });

  it("계산서 열이 입금·지급 바로 왼쪽에 온다 — 일하는 순서다", () => {
    renderTable([businessCampaign]);

    const headers = Array.from(document.querySelectorAll("thead th")).map(
      (th) => th.textContent?.trim() ?? "",
    );
    expect(headers.indexOf("계산서")).toBeGreaterThan(-1);
    expect(headers.indexOf("입금·지급")).toBe(headers.indexOf("계산서") + 1);
    expect(headers.indexOf("총거래액")).toBe(headers.indexOf("입금·지급") + 1);

    // table-fixed 라 colgroup 개수가 열 개수와 어긋나면 폭이 통째로 밀린다.
    expect(document.querySelectorAll("colgroup col")).toHaveLength(headers.length);
  });

  it("⛔ 목록이 채널→상대 매핑을 손으로 다시 만들지 않는다", () => {
    // 행위 테스트로는 못 잡는다 — 하드코딩해도 화면은 똑같이 나온다. 판정은
    // tax-filing-board 의 표에서만 나와야 하고, 화면이 사본을 만들면 표를 고쳐도
    // 목록만 조용히 낡는다(이 레포가 세 번 겪은 부류).
    const source = readFileSync(
      path.join(process.cwd(), "src/components/crm/settlement-table.tsx"),
      "utf8",
    ).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ""); // 주석의 경고문이 자기 자신을 위반으로 잡는다

    expect(source).toContain("resolveCampaignInvoiceSlots");
    // 입금·지급 단계도 같은 규약이다(#452) — 입금/지급 하드코딩이 되살아나면 카드와 갈린다.
    expect(source).toContain("resolveCampaignMoneySlots");
    expect(source).not.toMatch(/OWN_MALL|BRAND_MALL|SELLER_MALL/);
    expect(source).not.toMatch(/"공급사 (수취|발행)"|"셀러 (수취|발행)"/);
    expect(source).not.toMatch(/expectedDepositDate|expectedPayoutDate/);
  });
});
