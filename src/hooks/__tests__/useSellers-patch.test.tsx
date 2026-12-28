// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useSellers, type SellerRow } from "@/hooks/useSellers";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

it("칸 하나를 고쳐도 응답에 없는 값(포털 주소·캠페인 수)은 목록에 남는다", async () => {
  const row = { id: "s1", name: "셀러", alias: "옛 이름", portalSlug: "demo-slug", campaignCount: 3 } as unknown as SellerRow;
  global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ id: "s1", name: "셀러", alias: "새 이름" }) }) as Response) as never;

  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });

  const { result } = renderHook(() => useSellers([row]), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await act(async () => {
    await result.current.handleInlinePatch("s1", { alias: "새 이름" });
  });

  await waitFor(() => expect(result.current.sellers[0]?.alias).toBe("새 이름"));
  expect(result.current.sellers[0]).toMatchObject({ alias: "새 이름", portalSlug: "demo-slug", campaignCount: 3 });
});
