// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MobileHomeRiskCard } from "../mobile-home-risk-card";
import type { DesktopDashboardData } from "@/lib/desktop-dashboard";

type Issue = DesktopDashboardData["dataIntegrityIssues"][number];
type Exceptions = DesktopDashboardData["exceptions"];

function makeExceptions(overrides: Partial<Exceptions> = {}): Exceptions {
  return {
    overdueReminders: 0,
    pendingApprovals: 0,
    ...overrides,
  };
}

function makeIssue(overrides: Partial<Issue> = {}): Issue {
  return {
    campaignId: "camp-1",
    campaignName: "비타민C 앰플 - 하늘맘",
    type: "MISSING_SALES",
    label: "종료됐으나 총거래액 미입력",
    ...overrides,
  };
}

describe("MobileHomeRiskCard (홈 재구성 안 C — 오너 승인 2026-07-15)", () => {
  it("이슈 0건이면 아무것도 렌더하지 않는다(P2 Decision-Value)", () => {
    const { container } = render(
      <MobileHomeRiskCard issues={[]} exceptions={makeExceptions()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("무결성 이슈 1건 이상이면 유형 라벨·건수·상위 항목을 렌더한다", () => {
    render(
      <MobileHomeRiskCard
        issues={[
          makeIssue({ type: "NEGATIVE_SALES", label: "매출이 음수로 입력됨" }),
          makeIssue({ campaignId: "camp-2", campaignName: "콜라겐 젤리 - 봄날셀러" }),
        ]}
        exceptions={makeExceptions()}
      />,
    );
    expect(screen.getByText("리스크 신호")).toBeInTheDocument();
    expect(screen.getByText("2건")).toBeInTheDocument();
    // 유형별 칩
    expect(screen.getByText("매출음수 1")).toBeInTheDocument();
    expect(screen.getByText("총거래액미입력 1")).toBeInTheDocument();
    // 상위 항목(캠페인명 + 문제 설명)
    expect(screen.getByText("비타민C 앰플 - 하늘맘")).toBeInTheDocument();
    expect(screen.getByText("매출이 음수로 입력됨")).toBeInTheDocument();
    expect(screen.getByText("콜라겐 젤리 - 봄날셀러")).toBeInTheDocument();
  });

  it("영업 예외(리마인더 지연·승인 대기)만 있어도 렌더한다", () => {
    render(
      <MobileHomeRiskCard
        issues={[]}
        exceptions={makeExceptions({ overdueReminders: 3, pendingApprovals: 1 })}
      />,
    );
    expect(screen.getByText("리스크 신호")).toBeInTheDocument();
    expect(screen.getByText("4건")).toBeInTheDocument();
    expect(screen.getByText("리마인더 지연 3")).toBeInTheDocument();
    expect(screen.getByText("전환 대기 1")).toBeInTheDocument();
  });

  it("상위 3건 초과분은 목록에 나열하지 않고 더보기 문구로 접는다", () => {
    const issues = [1, 2, 3, 4, 5].map((n) =>
      makeIssue({ campaignId: `camp-${n}`, campaignName: `캠페인 ${n}` }),
    );
    render(<MobileHomeRiskCard issues={issues} exceptions={makeExceptions()} />);
    expect(screen.getByText("캠페인 1")).toBeInTheDocument();
    expect(screen.getByText("캠페인 3")).toBeInTheDocument();
    expect(screen.queryByText("캠페인 4")).not.toBeInTheDocument();
    expect(screen.getByText(/\+ 2건 더/)).toBeInTheDocument();
  });
  it("점검 줄은 그 캠페인의 정산 상세로 가는 링크다 — 이름에 캠페인명과 문제를 담는다", () => {
    render(
      <MobileHomeRiskCard
        issues={[makeIssue({ campaignId: "camp 9", type: "NEGATIVE_SALES", label: "매출이 음수로 입력됨" })]}
        exceptions={makeExceptions()}
      />,
    );
    const link = screen.getByRole("link", { name: "비타민C 앰플 - 하늘맘 매출이 음수로 입력됨 열기" });
    expect(link).toHaveAttribute("href", "/settlement?campaign=camp%209");
  });

  it("리마인더 지연과 전환 대기는 영업 화면 링크다 — 결재함 기안과 헷갈리는 「승인대기」로 부르지 않는다", () => {
    render(
      <MobileHomeRiskCard issues={[]} exceptions={makeExceptions({ overdueReminders: 2, pendingApprovals: 1 })} />,
    );
    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/outreach", "/outreach"]);
    expect(links[0]).toHaveAccessibleName("리마인더 지연 2건 영업 화면에서 보기");
    expect(links[1]).toHaveAccessibleName("전환 대기 1건 영업 화면에서 보기");
    expect(screen.queryByText(/승인대기/)).toBeNull();
  });
});
