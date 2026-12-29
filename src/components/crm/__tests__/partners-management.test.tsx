// @vitest-environment jsdom
import { describe, afterEach, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PartnersManagement } from "../partners-management";

function renderWithQueryClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
  );
}

const mockUseFilterParams = vi.fn();
const mockUseSearchParams = vi.fn();
const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
  useSearchParams: () => mockUseSearchParams(),
}));

vi.mock("@/hooks/use-filter-params", () => ({
  useFilterParams: () => mockUseFilterParams(),
}));

vi.mock("../crm-shell", () => ({
  CrmShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("../data-source-banner", () => ({
  DataSourceBanner: ({ message }: { message: string }) => <div>{message}</div>,
}));

vi.mock("../partners-panel", () => ({
  PartnersPanel: ({
    partner,
    open,
  }: {
    partner: { name?: string } | null;
    open: boolean;
  }) => (
    <div>
      <div>panel-open:{String(open)}</div>
      <div>panel-partner:{partner?.name ?? "none"}</div>
    </div>
  ),
}));

const initialPartners = [
  {
    id: "partner-nutrione",
    name: "Nutrione",
    type: "VENDOR" as const,
    dealCount: 1,
    contacts: [],
  },
  {
    id: "partner-coringco",
    name: "CORINGCO",
    type: "BRAND" as const,
    dealCount: 1,
    contacts: [],
  },
];

describe("PartnersManagement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseFilterParams.mockReturnValue({
      filters: {},
      setFilter: vi.fn(),
    });
    mockUseSearchParams.mockReturnValue(new URLSearchParams());
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({
        partners: {
          "partner-coringco": {
            sales: [{ campaignId: "c1", dealName: "콜라겐 젤리", sellerName: "하늘무드 1차", status: "ACTIVE", endDate: "2026-12-31" }],
            settlements: [
              { campaignId: "c2", dealName: "유산균", sellerName: "소소한나 2차", step: "공급사 계산서 수취", dueDate: null, overdue: false },
            ],
          },
        },
      }),
    })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("opens partner detail panel from selectedPartner deep link", () => {
    mockUseFilterParams.mockReturnValue({
      filters: { selectedPartner: "partner-nutrione" },
      setFilter: vi.fn(),
    });

    renderWithQueryClient(<PartnersManagement initialPartners={initialPartners} />);

    expect(screen.getByText("panel-open:true")).toBeInTheDocument();
    expect(screen.getByText("panel-partner:Nutrione")).toBeInTheDocument();
  });

  // 페이지 머리 없음(2026-10-21 오너 방침) — 신규 거래처 버튼은 검색과 같은 카드 도구줄에 산다.
  it("신규 거래처 버튼이 검색창과 같은 카드 도구줄에 있고, 페이지 제목(h1·header)은 없다", () => {
    const { container } = renderWithQueryClient(<PartnersManagement initialPartners={initialPartners} />);

    const toolbar = screen.getByRole("textbox", { name: "거래처 검색" }).closest("section");
    expect(toolbar).not.toBeNull();
    expect(toolbar).toContainElement(screen.getByRole("button", { name: "신규 거래처" }));
    expect(container.querySelector("h1")).toBeNull();
    expect(container.querySelector("header")).toBeNull();
  });

  it("걸려 있는 일이 있는 거래처가 위로 오고, 고르면 옆에 상세가 펼쳐진다", async () => {
    renderWithQueryClient(<PartnersManagement initialPartners={initialPartners} />);

    const list = screen.getByRole("navigation", { name: "거래처 목록" });
    await within(list).findByRole("heading", { name: /진행 중/ });
    const names = within(list).getAllByRole("button").map((button) => button.textContent);
    expect(names).toEqual(["CORINGCO정산 1건", "Nutrione"]);

    // 처음에는 걸려 있는 일이 있는 첫 거래처가 펼쳐져 있다.
    const detail = screen.getByRole("region", { name: "CORINGCO 상세" });
    expect(within(detail).getByRole("link", { name: /콜라겐 젤리.*판매중.*12\.31 종료/ })).toHaveAttribute("href", "/pipeline?campaignId=c1");
    expect(within(detail).getByRole("link", { name: /유산균.*공급사 계산서 수취.*미완료/ })).toHaveAttribute("href", "/settlement?campaign=c2");

    fireEvent.click(within(list).getByRole("button", { name: /Nutrione/ }));
    expect(screen.getByRole("region", { name: "Nutrione 상세" })).toBeInTheDocument();
    expect(screen.getByText("panel-open:false")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "수정" }));
    expect(screen.getByText("panel-partner:Nutrione")).toBeInTheDocument();
  });

  it("현황을 못 읽으면 「지금 거래 없음」으로 보이지 않고 다시 시도할 수 있다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    renderWithQueryClient(<PartnersManagement initialPartners={initialPartners} />);

    expect(await screen.findByRole("button", { name: "다시 시도" })).toBeInTheDocument();
    expect(screen.queryByText("지금 거래 없음")).not.toBeInTheDocument();
  });
});
