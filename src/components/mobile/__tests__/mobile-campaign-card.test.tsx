// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MobileCampaignCard } from "../mobile-campaign-card";
import type { CampaignRow } from "@/lib/crm-types";
import { formatCampaignActionDate, getCampaignAction } from "@/lib/campaign-actions";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

function makeCampaign(overrides: Partial<CampaignRow> = {}): CampaignRow {
  return {
    id: "camp-1",
    dealId: "deal-1",
    sellerId: "seller-1",
    dealName: "글로우 앰플 4차",
    partnerName: "코링코",
    sellerName: "미나",
    snsType: "INSTAGRAM",
    snsHandle: "@mina_beauty",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    salesChannel: "OWN_MALL",
    baseNaverLink: "",
    generatedTrackingLink: "",
    actualSales: null,
    totalMarginRate: 30,
    sellerMarginRate: 10,
    netMarginRate: 20,
    status: "ACTIVE",
    isManualMargin: false,
    assignedTo: null,
    updatedAt: "2026-01-01T00:00:00Z",
    followerHistory: [],
    activityHistory: [],
    notes: [],
    ...overrides,
  } as CampaignRow;
}

const noop = () => {};

describe("MobileCampaignCard — 최저가 위반 배지 (UX1-C)", () => {
  it("hasPriceViolation=true면 위반 배지를 렌더링한다", () => {
    render(
      <MobileCampaignCard
        campaign={makeCampaign({ hasPriceViolation: true, violatedDealCount: 2 })}
        onOpen={noop}
      />,
    );
    expect(screen.getByText("최저가위반")).toBeInTheDocument();
  });

  it("위반 판매 조건 개수를 hover 안내(title)로 노출한다", () => {
    render(
      <MobileCampaignCard
        campaign={makeCampaign({ hasPriceViolation: true, violatedDealCount: 4 })}
        onOpen={noop}
      />,
    );
    const badge = screen.getByText("최저가위반");
    expect(badge.closest("[title]")).toHaveAttribute("title", expect.stringContaining("4"));
  });

  it("hasPriceViolation=false면 위반 배지를 렌더링하지 않는다", () => {
    render(
      <MobileCampaignCard
        campaign={makeCampaign({ hasPriceViolation: false, violatedDealCount: 0 })}
        onOpen={noop}
      />,
    );
    expect(screen.queryByText("최저가위반")).not.toBeInTheDocument();
  });

  it("hasPriceViolation 필드 자체가 없는(스냅샷 無) 기존 캠페인은 배지가 없다 (기본 상태와 동일)", () => {
    render(<MobileCampaignCard campaign={makeCampaign()} onOpen={noop} />);
    expect(screen.queryByText("최저가위반")).not.toBeInTheDocument();
  });

  it("groupMemberCount가 2 이상이면 N개 판매 조건 배지를 렌더하고 마진(개별 멤버 값)은 숨긴다", () => {
    render(
      <MobileCampaignCard campaign={makeCampaign()} groupMemberCount={3} onOpen={noop} />,
    );
    expect(screen.getByText("3개 판매 조건")).toBeInTheDocument();
    expect(screen.queryByText(/마진/)).not.toBeInTheDocument();
  });

  it("groupMemberCount가 없으면(개별 카드) 배지가 없고 마진은 그대로 보인다", () => {
    render(<MobileCampaignCard campaign={makeCampaign()} onOpen={noop} />);
    expect(screen.queryByText(/개 판매 조건/)).not.toBeInTheDocument();
    // 적자만 색을 얹기 위해 값이 별도 span 으로 분리됐다(라벨은 색 없음) — testing-library 의
    // 기본 매처는 직속 텍스트 노드만 이어붙이므로 "마진 20%" 한 덩어리로는 안 잡힌다.
    // 표시 여부라는 원래 의도는 라벨+값을 각각 확인해 그대로 지킨다.
    expect(screen.getByText(/마진/)).toBeInTheDocument();
    expect(screen.getByText("20%")).toBeInTheDocument();
  });

  it("링크 복사·외부 열기 버튼은 링크 유무와 무관하게 렌더되지 않는다(2026-07-08 소유자 제거 확정)", () => {
    render(
      <MobileCampaignCard
        campaign={makeCampaign({ generatedTrackingLink: "https://track.wag.kr/abc" })}
        onOpen={noop}
      />,
    );
    expect(screen.queryByText("링크 복사")).not.toBeInTheDocument();
    expect(screen.queryByText("외부 열기")).not.toBeInTheDocument();
    expect(screen.queryByText(/트래킹 링크 미확정/)).not.toBeInTheDocument();
  });
});

/**
 * 적자 표시 — 색 배치 시안 착수 2 (오너 승인 2026-07-15).
 * 마진이 판단 지점인데 음수여도 회색이었다. 카드가 목록으로 수십 장 쌓이고 마진 글씨가
 * 11px 이라 숫자 색 하나로는 실외에서 안 읽힌다(P3) — 배지와 숫자 색 2중 캐리어로 간다.
 */
describe("MobileCampaignCard — 적자 표시", () => {
  it("마진이 음수면 적자 배지 + 숫자에 status-urgent 색(배지와 같은 hex)", () => {
    render(<MobileCampaignCard campaign={makeCampaign({ netMarginRate: -12.4 })} onOpen={noop} />);
    expect(screen.getByText("적자")).toBeInTheDocument();
    expect(screen.getByText("-12.4%")).toHaveClass("text-status-urgent-text");
  });

  it("흑자는 배지도 색도 없다 — 다 칠하면 적자가 안 튄다", () => {
    render(<MobileCampaignCard campaign={makeCampaign({ netMarginRate: 20 })} onOpen={noop} />);
    expect(screen.queryByText("적자")).not.toBeInTheDocument();
    expect(screen.getByText("20%")).not.toHaveClass("text-status-urgent-text");
  });

  it("마진 0%는 적자가 아니다(경계)", () => {
    render(<MobileCampaignCard campaign={makeCampaign({ netMarginRate: 0 })} onOpen={noop} />);
    expect(screen.queryByText("적자")).not.toBeInTheDocument();
  });

  it("그룹 카드는 마진을 숨기므로 적자 배지도 숨긴다 — 첫 멤버 값이라 근거가 없다", () => {
    render(
      <MobileCampaignCard
        campaign={makeCampaign({ netMarginRate: -12.4 })}
        groupMemberCount={3}
        onOpen={noop}
      />,
    );
    expect(screen.queryByText(/마진/)).not.toBeInTheDocument();
    expect(screen.queryByText("적자")).not.toBeInTheDocument();
  });

  it("정산 변형도 마진을 숨기므로 적자 배지를 숨긴다", () => {
    render(
      <MobileCampaignCard
        campaign={makeCampaign({ netMarginRate: -12.4 })}
        variant="settlement"
        onOpen={noop}
      />,
    );
    expect(screen.queryByText("적자")).not.toBeInTheDocument();
  });

  it("실매출은 손대지 않는다 — 모든 카드가 가지므로 색을 줘도 변별력이 0", () => {
    render(
      <MobileCampaignCard
        campaign={makeCampaign({ actualSales: 4820000, netMarginRate: -12.4 })}
        onOpen={noop}
      />,
    );
    expect(screen.getByText("₩4,820,000")).toHaveClass("text-slate-700");
  });

  it("실매출 null 은 ₩ 프리픽스 없이 「미입력」으로 렌더한다 — '₩-' 방지(실매출은 오너가 넣는 값)", () => {
    render(<MobileCampaignCard campaign={makeCampaign({ actualSales: null })} onOpen={noop} />);
    expect(screen.getByText("미입력")).toBeInTheDocument();
    expect(screen.queryByText("₩-")).not.toBeInTheDocument();
  });
});

describe("MobileCampaignCard — 위험색 단일화", () => {
  it("최저가 위반 배지는 리터럴 red 가 아니라 status-urgent 토큰을 쓴다", () => {
    // 같은 카드의 지연 배지(toneVariant→status-urgent)와 같은 "위험" 의미인데
    // 리터럴 red-600 을 써서 빨강 두 개가 공존했다.
    render(
      <MobileCampaignCard
        campaign={makeCampaign({ hasPriceViolation: true, violatedDealCount: 2 })}
        onOpen={noop}
      />,
    );
    const badge = screen.getByText("최저가위반");
    expect(badge).toHaveClass("text-status-urgent-text");
    expect(badge.className).not.toMatch(/text-red-|bg-red-/);
  });
});

/**
 * 「빠진 것」 배지 — 판정 SSOT `getCampaignGaps`(`src/lib/campaign-gaps.ts`)를 데스크톱 카드와 함께 읽는다.
 * 종전 모바일 카드는 세팅 판정을 손으로 다시 썼고 총거래액 미입력 배지가 없었다. 날짜는 시스템 시각 기준
 * 상대값이라 세팅 창(D-10) 경계가 달력에 따라 흔들리지 않는다.
 */
describe("MobileCampaignCard — 빠진 것 배지(getCampaignGaps)", () => {
  function isoFromToday(days: number): string {
    // 판정(`campaign-actions` dayDiff)이 로컬 달력을 읽으므로 여기도 로컬로 센다 — UTC 로 세면 KST 00~09시에 하루 어긋난다.
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  const prep = (overrides: Partial<CampaignRow>) =>
    makeCampaign({
      status: "PREPARATION",
      startDate: isoFromToday(3),
      endDate: isoFromToday(20),
      isOrderRegistered: true,
      ...overrides,
    });

  it("세팅 창 안 + 채널 미정이면 「채널미지정」(caution)", () => {
    render(<MobileCampaignCard campaign={prep({ salesChannel: "UNSPECIFIED" })} onOpen={noop} />);
    expect(screen.getByText("채널미지정")).toHaveClass("text-status-caution");
    expect(screen.queryByText("주문관리미등록")).not.toBeInTheDocument();
  });

  it("세팅 창 안 + 자사 스토어 미등록이면 「주문관리미등록」(caution)", () => {
    render(
      <MobileCampaignCard
        campaign={prep({ salesChannel: "OWN_MALL", isOrderRegistered: false })}
        onOpen={noop}
      />,
    );
    expect(screen.getByText("주문관리미등록")).toHaveClass("text-status-caution");
    expect(screen.queryByText("채널미지정")).not.toBeInTheDocument();
  });

  it("세팅 창(D-10) 밖이면 세팅 배지를 띄우지 않는다", () => {
    render(
      <MobileCampaignCard
        campaign={prep({ salesChannel: "UNSPECIFIED", startDate: isoFromToday(30), endDate: isoFromToday(45) })}
        onOpen={noop}
      />,
    );
    expect(screen.queryByText("채널미지정")).not.toBeInTheDocument();
  });

  it("판매중 + 실매출 없음이면 「총거래액미입력」(info) — 데스크톱 카드와 같은 낱말", () => {
    render(<MobileCampaignCard campaign={makeCampaign({ status: "ACTIVE", actualSales: null })} onOpen={noop} />);
    expect(screen.getByText("총거래액미입력")).toHaveClass("text-status-info");
  });

  it("판매마감도 실매출이 없으면 「총거래액미입력」", () => {
    render(<MobileCampaignCard campaign={makeCampaign({ status: "CLOSED", actualSales: null })} onOpen={noop} />);
    expect(screen.getByText("총거래액미입력")).toBeInTheDocument();
  });

  it("실매출이 있으면 배지가 없다", () => {
    render(<MobileCampaignCard campaign={makeCampaign({ status: "ACTIVE", actualSales: 1000 })} onOpen={noop} />);
    expect(screen.queryByText("총거래액미입력")).not.toBeInTheDocument();
  });

  it("세팅 창 밖이면 「주문관리미등록」도 띄우지 않는다", () => {
    render(
      <MobileCampaignCard
        campaign={prep({
          salesChannel: "OWN_MALL",
          isOrderRegistered: false,
          startDate: isoFromToday(30),
          endDate: isoFromToday(45),
        })}
        onOpen={noop}
      />,
    );
    expect(screen.queryByText("주문관리미등록")).not.toBeInTheDocument();
  });

  // 세팅 배지(세팅 대기 전용)와 정체는 겹칠 수 없다 — 세팅 대기는 정체 임계가 무한대라서다
  // (`stagnant.ts` STAGNANT_THRESHOLDS). 그래서 우선순위 대신 「총거래액미입력이 정체를 가리지 않는다」를 고정한다.
  it("판매중에 정체와 총거래액 미입력이 겹치면 두 배지가 함께 보인다", () => {
    render(
      <MobileCampaignCard
        campaign={makeCampaign({ status: "ACTIVE", actualSales: null, updatedAt: "2020-01-01T00:00:00Z" })}
        onOpen={noop}
      />,
    );
    expect(screen.getByText(/^정체 \d+일$/)).toBeInTheDocument();
    expect(screen.getByText("총거래액미입력")).toBeInTheDocument();
  });

  it("정산 변형도 같은 판정을 읽는다 — 판매마감·실매출 없음이면 「총거래액미입력」", () => {
    render(
      <MobileCampaignCard
        campaign={makeCampaign({ status: "CLOSED", actualSales: null })}
        variant="settlement"
        onOpen={noop}
      />,
    );
    expect(screen.getByText("총거래액미입력")).toBeInTheDocument();
  });

  it("세팅 단계(판매 전)는 실매출이 없어도 「총거래액미입력」을 띄우지 않는다", () => {
    render(<MobileCampaignCard campaign={prep({ actualSales: null })} onOpen={noop} />);
    expect(screen.queryByText("총거래액미입력")).not.toBeInTheDocument();
  });
});

describe("MobileCampaignCard — 할 일 배지 색", () => {
  function isoFromToday(days: number): string {
    // 판정(`campaign-actions` dayDiff)이 로컬 달력을 읽으므로 여기도 로컬로 센다 — UTC 로 세면 KST 00~09시에 하루 어긋난다.
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  it("다가오는 할 일은 무채색 — 같은 줄 「총거래액미입력」(info)과 다른 색", () => {
    const campaign = makeCampaign({
      status: "ACTIVE",
      startDate: isoFromToday(-5),
      endDate: isoFromToday(20),
      actualSales: null,
    });
    const action = getCampaignAction(campaign);
    expect(action.tone).toBe("upcoming"); // 양성 대조 — 픽스처가 정말 「다가옴」인지
    render(<MobileCampaignCard campaign={campaign} onOpen={noop} />);
    const actionBadge = screen.getByText(`${action.label} - ${formatCampaignActionDate(action.dueDate)}`);
    expect(actionBadge).toHaveClass("bg-secondary");
    expect(actionBadge).not.toHaveClass("text-status-info");
    expect(screen.getByText("총거래액미입력")).toHaveClass("text-status-info");
  });

  it("오늘 마감인 할 일은 caution — 데스크톱 카드와 같은 단", () => {
    // ACTIVE 의 기한 = 종료일 + 오프셋 → 오프셋을 읽어 오늘이 기한이 되게 종료일을 거꾸로 잡는다.
    const probe = getCampaignAction(makeCampaign({ status: "ACTIVE", startDate: isoFromToday(-5), endDate: isoFromToday(0) }));
    const offset = Math.round((Date.parse(probe.dueDate!) - Date.parse(isoFromToday(0))) / 86_400_000);
    const campaign = makeCampaign({ status: "ACTIVE", startDate: isoFromToday(-5), endDate: isoFromToday(-offset), actualSales: 1000 });
    const action = getCampaignAction(campaign);
    expect(action.tone).toBe("today"); // 양성 대조
    render(<MobileCampaignCard campaign={campaign} onOpen={noop} />);
    const badge = screen.getByText(`${action.label} - ${formatCampaignActionDate(action.dueDate)}`);
    expect(badge).toHaveClass("text-status-caution");
    expect(badge).not.toHaveClass("text-status-pending-text");
  });
});
