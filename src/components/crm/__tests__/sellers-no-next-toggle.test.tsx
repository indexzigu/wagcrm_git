// @vitest-environment jsdom
/** 셀러 관리 「다음 캠페인 없는 셀러만」 토글 — 검색·보기·주소 조건과 함께 걸리고, 안 보이는 곳에서는 걸리지 않는다. */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SellerSummary } from "@/lib/crm-types";
import { hasNoNextCampaign } from "@/lib/seller-segment";

const state = vi.hoisted(() => ({ mobile: false, params: "", sellers: [] as unknown[] }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/sellers",
  useSearchParams: () => new URLSearchParams(state.params),
}));
vi.mock("@/hooks/use-filter-params", () => ({
  useFilterParams: () => ({ filters: { q: new URLSearchParams(state.params).get("q") ?? "" }, setFilter: vi.fn() }),
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => state.mobile }));
vi.mock("@/hooks/useSellers", () => ({
  useSellers: () => ({
    sellers: state.sellers,
    setSellers: vi.fn(),
    selectedSeller: null,
    setSelectedSeller: vi.fn(),
    sellerPanelMode: "view",
    setSellerPanelMode: vi.fn(),
  }),
}));
vi.mock("../crm-shell", () => ({ CrmShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("../sellers-panel", () => ({ SellersPanel: () => null }));
vi.mock("../seller-bulk-create-dialog", () => ({ SellerBulkCreateDialog: () => null }));
vi.mock("../referral-network-dialog", () => ({ ReferralNetworkDialog: () => null }));
vi.mock("@/components/mobile/mobile-sellers-view", () => ({
  MobileSellersView: ({ sellers }: { sellers: SellerSummary[] }) => <ul>{sellers.map((s) => <li key={s.id}>{s.name}</li>)}</ul>,
}));

import { SellersManagement } from "../sellers-management";

const base = { snsType: "INSTAGRAM", currentFollowers: 100, campaignCount: 2, runCount: 2, aiComposite: null, salesSpans: [] };
const make = (name: string, over: Partial<SellerSummary>) => ({ ...base, id: name, name, snsHandle: name, ...over }) as SellerSummary;
const IDLE = make("idle", { hasActiveCampaign: false, hasUpcomingCampaign: false });
const ACTIVE = make("selling", { hasActiveCampaign: true, hasUpcomingCampaign: false });
const BOOKED = make("booked", { hasActiveCampaign: false, hasUpcomingCampaign: true });
const PROSPECT = make("prospect", { campaignCount: 0, runCount: 0, hasActiveCampaign: false, hasUpcomingCampaign: false });
const UNKNOWN = make("unknown", {});
const ALL = [IDLE, ACTIVE, BOOKED, PROSPECT, UNKNOWN];

const names = () =>
  screen
    .getAllByRole("checkbox")
    .map((el) => el.getAttribute("aria-label")!.replace(" 비교에 담기", ""))
    .sort();
const toggle = () => screen.queryByRole("button", { name: "다음 캠페인 없는 셀러만" });
const pick = (label: string) => fireEvent.click(screen.getByRole("radio", { name: label }));

beforeEach(() => {
  localStorage.clear();
  Object.assign(state, { mobile: false, params: "", sellers: ALL });
});

describe("hasNoNextCampaign", () => {
  it("판매해 본 셀러 중 판매중·시작예정이 둘 다 확인된 없음일 때만", () => {
    expect(ALL.filter(hasNoNextCampaign).map((s) => s.name)).toEqual(["idle"]);
    expect(hasNoNextCampaign({ ...IDLE, runCount: undefined })).toBe(false);
    expect(hasNoNextCampaign({ ...IDLE, hasUpcomingCampaign: undefined })).toBe(false);
  });
});

describe("셀러 관리 — 다음 캠페인 없는 셀러만", () => {
  it("켜면 해당 셀러만, 다시 누르면 전체", () => {
    render(<SellersManagement initialSellers={[]} />);
    expect(names()).toHaveLength(5);
    fireEvent.click(toggle()!);
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    expect(names()).toEqual(["idle"]);
    fireEvent.click(toggle()!);
    expect(names()).toHaveLength(5);
  });

  it("검색어·주소 조건과 함께 걸린다", () => {
    state.sellers = [...ALL, make("idle-big", { hasActiveCampaign: false, hasUpcomingCampaign: false, currentFollowers: 9000 })];
    state.params = "q=idle&minFollowers=1000";
    render(<SellersManagement initialSellers={[]} />);
    fireEvent.click(toggle()!);
    expect(names()).toEqual(["idle-big"]);
  });

  it("발굴 후보 보기: 토글·범례가 없고, 켜 둔 채 옮겨도 걸리지 않으며, 칸은 종전 두 개다", () => {
    render(<SellersManagement initialSellers={[]} />);
    expect(screen.getByRole("button", { name: "최근 12개월 판매" })).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "막대 표시 뜻" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "끝난 판매",
      "판매중",
      "시작예정",
    ]);
    fireEvent.click(toggle()!);
    pick("발굴 후보");
    expect(toggle()).toBeNull();
    expect(names()).toEqual(["prospect"]);
    expect(screen.getByRole("button", { name: "누적 캠페인" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "거래 리듬" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "막대 표시 뜻" })).toBeNull();
    pick("거래 셀러");
    expect(names()).toEqual(["idle"]);
  });

  it("모바일로 바뀌면 토글이 안 보이므로 걸리지 않는다", () => {
    const { rerender } = render(<SellersManagement initialSellers={[]} />);
    fireEvent.click(toggle()!);
    state.mobile = true;
    rerender(<SellersManagement initialSellers={[]} engagementRates={{}} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
  });

  it("신호가 하나도 없으면(집계 실패) 고를 수 없다", () => {
    state.sellers = [UNKNOWN];
    render(<SellersManagement initialSellers={[]} />);
    expect(toggle()).toBeDisabled();
    expect(names()).toEqual(["unknown"]);
  });
});

describe("셀러 관리 — 합치기 전 두 칸의 정렬이 남아 있다", () => {
  const order = () => screen.getAllByRole("checkbox").map((el) => el.getAttribute("aria-label")!.replace(" 비교에 담기", ""));
  beforeEach(() => {
    state.sellers = [
      make("mid", { campaignCount: 3, lastRunStartAt: "2026-01-01T00:00:00.000Z" }),
      make("low", { campaignCount: 1, lastRunStartAt: "2026-05-01T00:00:00.000Z" }),
      make("high", { campaignCount: 9, lastRunStartAt: "2025-05-01T00:00:00.000Z" }),
    ];
  });

  it("누적 캠페인 수와 마지막 진행일로 정렬한다", () => {
    render(<SellersManagement initialSellers={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "최근 12개월 판매" }));
    expect(order()).toEqual(["low", "mid", "high"]);
    fireEvent.click(screen.getByRole("button", { name: "마지막 진행" }));
    expect(order()).toEqual(["high", "mid", "low"]);
  });

  it("저장해 둔 「거래 리듬」 정렬이 그대로 적용되고 머리글에 표시된다", () => {
    localStorage.setItem("sellers-grid-sort", JSON.stringify({ key: "lastRunStartAt", direction: "desc" }));
    render(<SellersManagement initialSellers={[]} />);
    expect(order()).toEqual(["low", "mid", "high"]);
    expect(screen.getByRole("button", { name: "마지막 진행" }).className).toContain("text-primary");
  });
});
