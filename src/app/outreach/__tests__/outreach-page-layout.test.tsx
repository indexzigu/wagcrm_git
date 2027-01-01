// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/outreach",
  useSearchParams: () => ({ get: () => null }),
}));
vi.mock("@/components/crm/crm-shell", () => ({
  CrmShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }),
});

import OutreachPage from "@/app/outreach/page";

/** 실제 시각 기준 n일 전(+1시간 — 날짜 경계에서 흔들리지 않게). */
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000 - 3_600_000).toISOString();

function row(id: string, status: string, days: number, over: Record<string, unknown> = {}) {
  return {
    id,
    dealId: "deal-1",
    dealName: "샘플 앰플",
    brandName: "샘플 브랜드",
    partnerName: "샘플 거래처",
    sellerId: `seller-${id}`,
    sellerName: `셀러${id}`,
    sellerFollowers: 1000,
    sellerCategory: null,
    snsType: null,
    snsHandle: null,
    status,
    proposedAt: daysAgo(40),
    updatedAt: daysAgo(days),
    acceptedAt: null,
    nextReminderAt: null,
    totalMarginRate: 0,
    sellerMarginRate: 0,
    linkedCampaignId: null,
    linkedCampaignName: null,
    ...over,
  };
}

const ACTIVE = ["PROPOSED", "NEGOTIATION", "TESTING", "PENDING_APPROVAL"];

async function renderPage(outreaches: unknown[]) {
  global.fetch = vi.fn().mockImplementation((url: string) =>
    Promise.resolve({
      ok: true,
      json: () => Promise.resolve(url === "/api/outreach" ? { outreaches } : {}),
    }),
  ) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <OutreachPage />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getByRole("group", { name: "오늘 할 일" })).toBeInTheDocument());
}

/** 화면에 놓인 순서대로, 이름이 prefix 로 시작하는 카드의 셀러 이름. */
function cardOrder(prefix: string): string[] {
  return screen.getAllByText(new RegExp(`^셀러${prefix}\\d$`)).map((el) => el.textContent ?? "");
}

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe("영업 관리 — 보기 전환", () => {
  it("목록으로 바꾸고 나갔다 오면 목록으로 열린다", async () => {
    await renderPage([]);
    expect(screen.getByRole("radio", { name: "칸반" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: "목록" }));
    cleanup();
    await renderPage([]);
    expect(screen.getByRole("radio", { name: "목록" })).toHaveAttribute("aria-checked", "true");
  });
});

describe("영업 관리 — 지표 접기", () => {
  it("처음엔 접혀 있고, 「오늘 할 일」 줄 오른쪽 끝 버튼으로 바로 아래에 펼친다", async () => {
    await renderPage([row("a1", "PROPOSED", 1), row("b1", "CONVERTED", 1), row("b2", "DROPPED", 1)]);
    const strip = screen.getByRole("group", { name: "오늘 할 일" });
    const button = within(strip).getByRole("button", { name: "지표 보기" });
    expect(strip.lastElementChild).toBe(button);
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("셀러별 전환율")).toBeNull();
    const panel = document.getElementById(button.getAttribute("aria-controls") ?? "");
    expect(panel).not.toBeNull();
    expect(panel).not.toBeVisible();

    fireEvent.click(button);
    expect(button).toHaveAccessibleName("지표 접기");
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(strip.nextElementSibling).toBe(panel);
    expect(panel).toBeVisible();
    // 진행 중인 a1 은 분모에 없다 — 같은 판매 조건의 끝난 2건만 센다.
    const deals = within(panel as HTMLElement).getByRole("list", { name: "판매 조건별 전환율" });
    expect(deals).toHaveTextContent("샘플 앰플50% (2건 중 1건)");
  });

  it("펼친 채 나갔다 오면 펼쳐져 있다", async () => {
    window.localStorage.setItem("crm_outreach_metrics_open", "true");
    await renderPage([]);
    expect(screen.getByRole("button", { name: "지표 접기" })).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByRole("group", { name: "영업 지표" })).toBeVisible();
  });

  it("불러오기에 실패하면 「끝난 건이 없습니다」 대신 실패를 말한다", async () => {
    window.localStorage.setItem("crm_outreach_metrics_open", "true");
    global.fetch = vi.fn().mockImplementation((url: string) =>
      Promise.resolve({ ok: url !== "/api/outreach", json: () => Promise.resolve({}) }),
    ) as typeof fetch;
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <OutreachPage />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("영업 지표를 불러오지 못했습니다")).toBeVisible();
    expect(screen.queryByText(/끝난 건이 없습니다/)).toBeNull();
  });
});

describe("영업 관리 — 한 줄로 합친 탭과 도구", () => {
  it("탭·검색·보기 전환·테스크 등록이 같은 줄에 있고, 탭이 먼저다", async () => {
    await renderPage([row("a1", "PROPOSED", 1)]);
    const tabs = screen.getByRole("button", { name: /^진행중/ }).parentElement as HTMLElement;
    const line = tabs.parentElement as HTMLElement;
    expect(line.firstElementChild).toBe(tabs);
    expect(within(line).getByPlaceholderText(/검색/)).toBeInTheDocument();
    expect(within(line).getByText("칸반")).toBeInTheDocument();
    expect(within(line).getByRole("button", { name: "테스크 등록" })).toBeInTheDocument();
  });

  it("「필터 해제」는 거르는 동안만 보이고 지표 버튼 자리는 그대로다", async () => {
    await renderPage([row("a1", "PROPOSED", 5), row("a2", "PROPOSED", 0)]);
    const strip = screen.getByRole("group", { name: "오늘 할 일" });
    fireEvent.click(within(strip).getByRole("button", { name: /응답 공백/ }));
    expect(cardOrder("a")).toEqual(["셀러a1"]);
    expect(strip.lastElementChild).toHaveAccessibleName("지표 보기");
    fireEvent.click(within(strip).getByRole("button", { name: "필터 해제" }));
    expect(cardOrder("a")).toEqual(["셀러a1", "셀러a2"]);
    expect(within(strip).queryByRole("button", { name: "필터 해제" })).toBeNull();
  });
});

describe("영업 관리 — 칸반 순서", () => {
  it.each(ACTIVE)("%s 열은 오래 멈춘 건이 먼저이고, 같은 일수면 받은 순서다", async (status) => {
    await renderPage([row("a1", status, 1), row("a2", status, 4), row("a3", status, 9), row("a4", status, 4)]);
    expect(cardOrder("a")).toEqual(["셀러a3", "셀러a2", "셀러a4", "셀러a1"]);
  });

  it("움직인 기록이 없으면 카드 표기와 같이 제안일로 센다", async () => {
    await renderPage([row("a1", "TESTING", 10), row("a2", "TESTING", 0, { updatedAt: null, proposedAt: daysAgo(20) })]);
    expect(cardOrder("a")).toEqual(["셀러a2", "셀러a1"]);
    expect(screen.getByText("정체 20일")).toBeInTheDocument();
  });

  it.each(["CONVERTED", "DROPPED"])("끝난 %s 열은 받은 순서 그대로다", async (status) => {
    await renderPage([row("a1", status, 1), row("a2", status, 9), row("a3", status, 4)]);
    fireEvent.click(screen.getByRole("button", { name: /^종료됨/ }));
    expect(cardOrder("a")).toEqual(["셀러a1", "셀러a2", "셀러a3"]);
  });
});
