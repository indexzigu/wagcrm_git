// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { CampaignGapList } from "../campaign-gap-list";

type Props = Parameters<typeof CampaignGapList>[0]["campaign"];

function campaign(overrides: Partial<Props>): Props {
  return {
    status: "CLOSED",
    startDate: "2026-01-01",
    salesChannel: "OWN_MALL_NAVER",
    isOrderRegistered: true,
    actualSales: 1000,
    periodUnset: false,
    ...overrides,
  } as Props;
}

describe("CampaignGapList", () => {
  it("빠진 것이 없으면 구역을 그리지 않는다", () => {
    const { container } = render(<CampaignGapList campaign={campaign({})} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("빠진 것이 있으면 제목·배지·설명을 보인다", () => {
    render(<CampaignGapList campaign={campaign({ actualSales: null })} />);
    expect(screen.getByRole("heading", { name: "빠진 것 1건" })).toBeInTheDocument();
    expect(screen.getByText("총거래액미입력")).toBeInTheDocument();
    expect(screen.getByText(/총거래액이 아직 입력되지 않았습니다/)).toBeInTheDocument();
  });

  it("다른 구역이 맡은 항목은 빼고, 남는 것이 없으면 그리지 않는다", () => {
    const prep = campaign({ status: "PREPARATION", startDate: "2000-01-01", isOrderRegistered: false });
    const { container } = render(
      <CampaignGapList campaign={prep} omit={new Set(["ORDER_UNREGISTERED"] as const)} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
