// @vitest-environment jsdom
/**
 * approval-cards — 결재함 카드 4종 (Plan 2 Task 3).
 *
 * Task 2까지의 `ApprovalInbox`(탭 포함 패널)에서 카드만 떼어낸 것이다 — 탭·빈
 * 상태·로딩 표시는 결재함 허브(Task 4, /approvals)가 소유하므로 여기서는 각 카드를
 * 직접 렌더해 검증한다. M1 Promise 계약(await + finally + mountedRef)은 그대로다.
 */
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// 실제 next/link 처럼 나머지 props 를 <a> 로 흘린다 — 포커스 링 클래스 계약을
// 이 스텁 위에서도 검증할 수 있어야 한다.
vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...rest
  }: { children: React.ReactNode; href: string } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import {
  PendingCard,
  ExecutedCard,
  FailedCard,
  RejectedCard,
  cardHeading,
} from "../approval-cards";
import type { ApprovalInboxItem } from "../approval-cards";
import { SourceBadge } from "../source-badge";

function makeItem(overrides: Partial<ApprovalInboxItem> = {}): ApprovalInboxItem {
  return {
    id: "proposal-1",
    title: "딜(deal-1)에 메모 추가",
    status: "PENDING_APPROVAL",
    kind: "WRITE",
    targetEntityType: "DEAL",
    targetEntityId: "deal-1",
    targetEntityName: "락토핏 골드",
    payload: { action: "add_entity_memo", args: { entityType: "DEAL", entityId: "deal-1", content: "재입고 확인" } },
    createdBy: "user-1",
    createdAt: "2026-07-06T00:00:00Z",
    errorMessage: null,
    ...overrides,
  };
}

describe("SourceBadge", () => {
  it.each([
    ["AGENT_WORKER", "슬랙봇"],
    ["AGENT", "어시스턴트"],
    ["SYSTEM_CALENDAR_INBOUND", "캘린더"],
    ["3f2a-uuid", "직접"],
  ])("%s → %s", (createdBy, label) => {
    render(<SourceBadge createdBy={createdBy} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  // 어시스턴트와 직접은 둘 다 outline 배지라 글자 말고는 갈라지는 데가 없었다.
  it("outline 두 종류는 아이콘으로 갈라지고, 아이콘은 화면낭독기에 읽히지 않는다", () => {
    const agent = render(<SourceBadge createdBy="AGENT" />);
    const agentIcon = agent.container.querySelector("svg");
    expect(agentIcon).not.toBeNull();
    expect(agentIcon).toHaveAttribute("aria-hidden", "true");

    const human = render(<SourceBadge createdBy="3f2a-uuid" />);
    const humanIcon = human.container.querySelector("svg");
    expect(humanIcon).not.toBeNull();
    // 같은 아이콘을 두 출처에 쓰면 구분이 되지 않는다.
    expect(humanIcon?.getAttribute("class")).not.toEqual(agentIcon?.getAttribute("class"));
  });

  // 슬랙봇만 채운 배지다 — 셋이 색·아이콘·글자 셋 중 최소 하나로 늘 갈라진다.
  it("슬랙봇은 채운 배지(secondary)다", () => {
    render(<SourceBadge createdBy="AGENT_WORKER" />);
    expect(screen.getByText("슬랙봇")).toHaveAttribute("data-variant", "secondary");
  });
});

// 설계 §3-B 「카드 제목 링크」 (Plan 2 Task 5) — 카드에서 상세로 가는 끈.
// ⛔ `<li>` 전체를 링크로 감싸면 안 된다: 이 카드 안에는 승인·반려 버튼이 있다.
describe("카드 → 상세 링크", () => {
  it("대기 카드의 제목이 /approvals/<id> 로 간다", () => {
    render(
      <ul>
        <PendingCard
          item={makeItem({ payload: { action: "create_deal", args: { dealName: "딜 A" } } })}
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />
      </ul>
    );
    const link = screen.getByRole("link", { name: "딜(deal-1)에 메모 추가" });
    expect(link).toHaveAttribute("href", "/approvals/proposal-1");
    expect(link.className).toContain("focus-visible:ring-focus-ring");
  });

  // 끈의 글자는 「자세히」 한 마디다 — 링크만 훑는 화면낭독기 사용자에게 그 말은
  // 어디로 가는지 아무것도 알려주지 않으므로 접근 이름에 기안 제목을 붙인다(WCAG 2.4.4).
  it("메모 기안처럼 본문을 보여주는 카드도 끈을 따로 달고, 그 끈은 목적지를 말한다", () => {
    render(
      <ul>
        <PendingCard item={makeItem()} onApprove={vi.fn()} onReject={vi.fn()} />
      </ul>
    );
    const link = screen.getByRole("link", { name: "자세히 보기: 딜(deal-1)에 메모 추가" });
    expect(link).toHaveAttribute("href", "/approvals/proposal-1");
    expect(link).toHaveTextContent("자세히");
  });

  it("카드 전체를 링크로 감싸지 않는다 — 승인 버튼이 그 안에 있다", () => {
    const { container } = render(
      <ul>
        <PendingCard item={makeItem()} onApprove={vi.fn()} onReject={vi.fn()} />
      </ul>
    );
    expect(container.querySelector("li > a")).toBeNull();
  });
});

describe("카드 공통", () => {
  // 시각 표기는 결재함 전체가 한 포매터(`formatShortDateTime`, KST 고정)를 쓴다 —
  // 카드마다 손으로 쓰면 TZ 가 환경마다 달라져 같은 행이 다른 시각으로 보인다.
  it("생성 시각은 KST 고정 `MM-DD HH:mm` 이고 자리수가 흔들리지 않는다", () => {
    render(
      <ul>
        <PendingCard item={makeItem()} onApprove={vi.fn()} onReject={vi.fn()} />
      </ul>
    );
    // 2026-07-06T00:00:00Z = KST 09:00
    const stamp = screen.getByText("07-06 09:00");
    expect(stamp).toHaveClass("tabular-nums");
  });

  // ⛔ hover 그림자를 되살리지 말 것 — 이 카드의 `<li>` 는 링크가 아니다.
  it("카드 루트는 hover 로 떠오르지 않는다 — 누를 수 있는 것은 안의 링크·버튼뿐이다", () => {
    const { container } = render(
      <ul>
        <PendingCard item={makeItem()} onApprove={vi.fn()} onReject={vi.fn()} />
      </ul>
    );
    const root = container.querySelector("li");
    expect(root?.className).toContain("shadow-soft-sm");
    expect(root?.className).not.toContain("hover:shadow");
  });
});

describe("PendingCard", () => {
  const approveMock = vi.fn();
  const rejectMock = vi.fn();

  beforeEach(() => {
    approveMock.mockReset();
    rejectMock.mockReset();
  });

  it("항목의 대상 엔티티명·출처 배지·payload 요약을 보여준다", () => {
    render(
      <ul>
        <PendingCard item={makeItem()} onApprove={approveMock} onReject={rejectMock} />
      </ul>
    );

    expect(screen.getByText(/락토핏 골드/)).toBeInTheDocument();
    expect(screen.getByText(/재입고 확인/)).toBeInTheDocument();
    // 기안자 원문(user-1) 대신 SourceBadge 출처 라벨을 보여준다.
    expect(screen.getByText("직접")).toBeInTheDocument();
    expect(screen.queryByText(/기안자:/)).not.toBeInTheDocument();
  });

  // [캘린더수집] 캘린더 출신 기안 — 출처가 「직접」으로 보이면 오너가 자기가 만든 기안으로 읽는다.
  it("캘린더에서 온 새 회차 기안은 캘린더 출처·원본 일정·셀러/판매 조건 이름을 보여준다", () => {
    render(
      <ul>
        <PendingCard
          item={makeItem({
            title: "새 회차 생성: 샘플 · 테스트브랜드 봄딜 (2026-12-01~2026-12-07)",
            targetEntityType: "CAMPAIGN",
            targetEntityId: null,
            targetEntityName: null,
            payload: {
              action: "create_campaign_round",
              args: { dealId: "d1", sellerId: "s1", startDate: "2026-12-01", endDate: "2026-12-07" },
            },
            createdBy: "SYSTEM_CALENDAR_INBOUND",
            argLabels: { seller: "샘플", deal: "테스트브랜드 봄딜" },
            sourceRef: {
              calendarInbound: {
                inboundId: "in-1",
                eventId: "ev-1",
                calendarId: "primary",
                ledgerKind: "campaign",
                adopt: true,
                summary: "샘플 테스트브랜드",
                startDate: "2026-12-01",
                endDate: "2026-12-07",
                htmlLink: "https://calendar.google.com/event?eid=abc",
                warnings: [],
              },
            },
          })}
          onApprove={approveMock}
          onReject={rejectMock}
        />
      </ul>
    );
    expect(screen.getByText("캘린더")).toBeInTheDocument();
    expect(screen.getByText(/^원본: 샘플 테스트브랜드/)).toBeInTheDocument();
    // 새 회차는 아직 캠페인이 없다 — 이름 없는 「캠페인」 배지를 달지 않는다
    expect(screen.queryByText("캠페인")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /구글 캘린더에서 보기/ })).toBeInTheDocument();
    expect(screen.getByText("테스트브랜드 봄딜")).toBeInTheDocument();
  });

  it("대기 카드 버튼 라벨은 승인·반려다", () => {
    render(
      <ul>
        <PendingCard item={makeItem()} onApprove={approveMock} onReject={rejectMock} />
      </ul>
    );
    expect(screen.getByRole("button", { name: "승인" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "반려" })).toBeInTheDocument();
  });

  it("[승인] 클릭 시 approve(id)를 호출한다", async () => {
    approveMock.mockResolvedValue({ ok: true });
    render(
      <ul>
        <PendingCard item={makeItem()} onApprove={approveMock} onReject={rejectMock} />
      </ul>
    );

    fireEvent.click(screen.getByRole("button", { name: "승인" }));

    await waitFor(() => {
      expect(approveMock).toHaveBeenCalledWith("proposal-1");
    });
  });

  it("[반려] 클릭 시 reject(id)를 호출한다", async () => {
    rejectMock.mockResolvedValue({ ok: true });
    render(
      <ul>
        <PendingCard item={makeItem()} onApprove={approveMock} onReject={rejectMock} />
      </ul>
    );

    fireEvent.click(screen.getByRole("button", { name: "반려" }));
    // 반려는 종결이라 확인 창을 한 번 더 거친다.
    fireEvent.click(await screen.findByRole("button", { name: "기안 반려" }));

    await waitFor(() => {
      expect(rejectMock).toHaveBeenCalledWith("proposal-1");
    });
  });

  it("반려 버튼만 눌러서는 실행하지 않는다 — 확인 창의 취소는 아무 일도 하지 않는다", async () => {
    render(
      <ul>
        <PendingCard item={makeItem()} onApprove={approveMock} onReject={rejectMock} />
      </ul>
    );

    fireEvent.click(screen.getByRole("button", { name: "반려" }));
    fireEvent.click(await screen.findByRole("button", { name: "취소" }));

    expect(rejectMock).not.toHaveBeenCalled();
  });

  it("버튼 중복 클릭을 방지한다 (로컬 pending 상태로 두 번째 클릭 무시)", async () => {
    let resolveApprove: (() => void) | undefined;
    approveMock.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveApprove = resolve;
      })
    );

    render(
      <ul>
        <PendingCard item={makeItem()} onApprove={approveMock} onReject={rejectMock} />
      </ul>
    );

    const approveButton = screen.getByRole("button", { name: "승인" });
    fireEvent.click(approveButton);
    fireEvent.click(approveButton);
    fireEvent.click(approveButton);

    expect(approveMock).toHaveBeenCalledTimes(1);
    resolveApprove?.();
  });

  it("M1: 승인 실패(409/500/502 등) 시 pending이 해제되어 버튼이 재활성화되고 에러 문구가 뜬다", async () => {
    approveMock.mockRejectedValue(new Error("이미 처리된 기안입니다 (동시 요청)."));

    render(
      <ul>
        <PendingCard item={makeItem()} onApprove={approveMock} onReject={rejectMock} />
      </ul>
    );

    const approveButton = screen.getByRole("button", { name: "승인" });
    fireEvent.click(approveButton);

    // 실패 후 버튼이 다시 활성화되어야 한다 (영구 고착 금지).
    await waitFor(() => {
      expect(approveButton).not.toBeDisabled();
    });

    // 버튼을 누른 뒤 나타나는 글이라 초점이 옮겨 가지 않는다 — 말해 줘야 한다(WCAG 4.1.3).
    expect(screen.getByRole("alert")).toHaveTextContent(/이미 처리된 기안입니다/);

    // 재클릭이 다시 가능해야 한다 — 두 번째 클릭이 approve를 또 호출한다.
    approveMock.mockResolvedValueOnce({ ok: true });
    fireEvent.click(approveButton);
    await waitFor(() => {
      expect(approveMock).toHaveBeenCalledTimes(2);
    });
  });

  it("M1: 반려 실패 시에도 pending이 해제되어 버튼이 재활성화되고 에러 문구가 뜬다", async () => {
    rejectMock.mockRejectedValue(new Error("반려 처리 중 서버 오류가 발생했습니다."));

    render(
      <ul>
        <PendingCard item={makeItem()} onApprove={approveMock} onReject={rejectMock} />
      </ul>
    );

    const rejectButton = screen.getByRole("button", { name: "반려" });
    fireEvent.click(rejectButton);
    fireEvent.click(await screen.findByRole("button", { name: "기안 반려" }));

    await waitFor(() => {
      expect(rejectButton).not.toBeDisabled();
    });

    expect(screen.getByRole("alert")).toHaveTextContent(/반려 처리 중 서버 오류가 발생했습니다/);
  });
});

describe("ExecutedCard", () => {
  it("자동 실행기(SYSTEM_AUTO)가 실행한 건은 「자동 실행 · 한도 안」으로 사람 승인과 구분한다", () => {
    render(
      <ul>
        <ExecutedCard item={makeItem({ status: "EXECUTED", executedBy: "SYSTEM_AUTO" })} />
      </ul>
    );
    expect(screen.getByText("자동 실행 · 한도 안")).toHaveAttribute("data-variant", "status-success");
    expect(screen.queryByText("실행완료")).toBeNull();
    expect(screen.queryByText("자동승인")).toBeNull();
  });

  it("완료 카드의 자동승인 표기는 이모지 없이 아이콘+글자다", () => {
    render(
      <ul>
        <ExecutedCard item={makeItem({ status: "EXECUTED", executedBy: "AGENT" })} />
      </ul>
    );
    expect(screen.getByText("자동승인")).toBeInTheDocument();
    expect(screen.queryByText(/⚡/)).toBeNull();
    // 완료 hue 계약(P8 §4) — ⛔ status-active(네이비)로 되돌리면 여기서 빨강.
    expect(screen.getByText("자동승인")).toHaveAttribute("data-variant", "status-success");
  });

  it("슬랙 버튼으로 승인한 건은 「슬랙에서 승인」 — 완료 hue 그대로, 자동승인 아님", () => {
    render(
      <ul>
        <ExecutedCard item={makeItem({ status: "EXECUTED", executedBy: "SLACK_OWNER_APPROVAL" })} />
      </ul>
    );
    expect(screen.getByText("슬랙에서 승인")).toHaveAttribute("data-variant", "status-success");
    expect(screen.queryByText("실행완료")).toBeNull();
    expect(screen.queryByText("자동승인")).toBeNull();
  });

  it("executedBy가 사람이면 '실행완료'를 보여준다 (자동승인 아님)", () => {
    render(
      <ul>
        <ExecutedCard item={makeItem({ status: "EXECUTED", executedBy: "user-2" })} />
      </ul>
    );
    expect(screen.getByText("실행완료")).toBeInTheDocument();
    expect(screen.getByText("실행완료")).toHaveAttribute("data-variant", "status-success");
    expect(screen.queryByText("자동승인")).not.toBeInTheDocument();
  });
});

describe("FailedCard", () => {
  const approveMock = vi.fn();

  beforeEach(() => {
    approveMock.mockReset();
  });

  it("errorMessage와 [재시도] 버튼을 보여준다", () => {
    render(
      <ul>
        <FailedCard
          item={makeItem({ status: "FAILED", errorMessage: "대상 딜을 찾을 수 없습니다" })}
          onApprove={approveMock}
        />
      </ul>
    );
    expect(screen.getByText(/대상 딜을 찾을 수 없습니다/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "재시도" })).toBeInTheDocument();
  });

  it("[재시도] 클릭(메모 액션) 시 다이얼로그 없이 approve(id)를 호출한다", async () => {
    approveMock.mockResolvedValue({ ok: true });
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <ul>
        <FailedCard
          item={makeItem({
            status: "FAILED",
            errorMessage: "실행 오류",
            payload: { action: "add_entity_memo", args: {} },
          })}
          onApprove={approveMock}
        />
      </ul>
    );
    fireEvent.click(screen.getByRole("button", { name: "재시도" }));

    await waitFor(() => {
      expect(approveMock).toHaveBeenCalledWith("proposal-1");
    });
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it("confirm_settlement 재시도는 확인 다이얼로그를 거치고, 확인하면 approve(id)를 호출한다", async () => {
    approveMock.mockResolvedValue({ ok: true });
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <ul>
        <FailedCard
          item={makeItem({
            status: "FAILED",
            errorMessage: "정산 확정 실행 오류",
            payload: { action: "confirm_settlement", args: {} },
          })}
          onApprove={approveMock}
        />
      </ul>
    );
    fireEvent.click(screen.getByRole("button", { name: "재시도" }));

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("정산 확정은 되돌릴 수 없습니다"));
    await waitFor(() => {
      expect(approveMock).toHaveBeenCalledWith("proposal-1");
    });
    confirmSpy.mockRestore();
  });

  it("confirm_settlement 재시도 다이얼로그를 취소하면 approve가 호출되지 않는다", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(
      <ul>
        <FailedCard
          item={makeItem({
            status: "FAILED",
            errorMessage: "정산 확정 실행 오류",
            payload: { action: "confirm_settlement", args: {} },
          })}
          onApprove={approveMock}
        />
      </ul>
    );
    fireEvent.click(screen.getByRole("button", { name: "재시도" }));

    expect(confirmSpy).toHaveBeenCalled();
    expect(approveMock).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });
});

describe("RejectedCard", () => {
  it("읽기 전용이다 — 승인/반려/재시도 버튼이 없다", () => {
    render(
      <ul>
        <RejectedCard item={makeItem({ status: "REJECTED" })} />
      </ul>
    );
    expect(screen.getByText(/반려됨/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /승인/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "반려" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /재시도/ })).not.toBeInTheDocument();
  });
});

describe("실패 기안 종결", () => {
  const failed = (overrides: Partial<ApprovalInboxItem> = {}) =>
    makeItem({ status: "FAILED", errorMessage: "정산 지급완료 불가: 공급사 지급 완료가 선행되어야 처리할 수 있습니다.", ...overrides });

  it("onClose 가 없으면(스텁) 종전처럼 재시도만 그린다", () => {
    render(<ul><FailedCard item={failed()} onApprove={vi.fn()} /></ul>);
    expect(screen.getByRole("button", { name: "재시도" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "종결" })).toBeNull();
  });

  // 버튼 자리는 [재시도][종결]로 고정이고 강조(주 버튼)만 옮긴다. 주 버튼은 data-variant 가 default 다.
  const isOutline = (el: HTMLElement) => el.getAttribute("data-variant") === "outline";

  it("반영 판정이 없으면 재시도가 주 버튼이고 종결은 보조다(배지 없음)", () => {
    render(<ul><FailedCard item={failed()} onApprove={vi.fn()} onClose={vi.fn()} /></ul>);
    const retry = screen.getByRole("button", { name: "재시도" });
    const close = screen.getByRole("button", { name: "종결" });
    expect(retry.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(isOutline(retry)).toBe(false);
    expect(isOutline(close)).toBe(true);
    expect(screen.queryByText("반영완료")).toBeNull();
  });

  it("이미 반영됨이면 「반영완료」 배지를 달고, 자리는 그대로 둔 채 종결을 주 버튼으로 올린다", () => {
    render(<ul><FailedCard item={failed({ alreadyApplied: true })} onApprove={vi.fn()} onClose={vi.fn()} /></ul>);
    expect(screen.getByText("반영완료")).toBeTruthy();
    const retry = screen.getByRole("button", { name: "재시도" });
    const close = screen.getByRole("button", { name: "종결" });
    expect(retry.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(isOutline(retry)).toBe(true);
    expect(isOutline(close)).toBe(false);
  });

  it("「반영완료」 풀이는 title 이 아니라 키보드로 초점을 받는 설명창 버튼으로 연다", () => {
    render(<ul><FailedCard item={failed({ alreadyApplied: true })} onApprove={vi.fn()} onClose={vi.fn()} /></ul>);
    const trigger = screen.getByRole("button", { name: "반영완료" });
    expect(trigger.getAttribute("title")).toBeNull();
  });

  it("종결은 확인 창을 거쳐서만 onClose 를 부른다", async () => {
    const onClose = vi.fn().mockResolvedValue(undefined);
    render(<ul><FailedCard item={failed({ alreadyApplied: true })} onApprove={vi.fn()} onClose={onClose} /></ul>);
    fireEvent.click(screen.getByRole("button", { name: "종결" }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "종결" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledWith("proposal-1"));
  });

  it("종결이 실패하면 오류를 카드에 알린다", async () => {
    const onClose = vi.fn().mockRejectedValue(new Error("실패 상태가 아닌 기안이라 종결할 수 없습니다(이미 처리됨)."));
    render(<ul><FailedCard item={failed()} onApprove={vi.fn()} onClose={onClose} /></ul>);
    fireEvent.click(screen.getByRole("button", { name: "종결" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "종결" }));
    expect(await screen.findByText("실패 상태가 아닌 기안이라 종결할 수 없습니다(이미 처리됨).")).toBeTruthy();
  });

  it("반려 탭은 실패에서 종결한 기안을 「종결됨」으로, 일반 반려는 「반려됨」으로 보인다", () => {
    const { rerender } = render(<ul><RejectedCard item={makeItem({ status: "REJECTED", closedFromFailure: true })} /></ul>);
    expect(screen.getByText("종결됨")).toBeTruthy();
    rerender(<ul><RejectedCard item={makeItem({ status: "REJECTED" })} /></ul>);
    expect(screen.getByText("반려됨")).toBeTruthy();
  });
});

describe("카드 정리안 — 제목 위계·겹침 제거 (2026-11-29)", () => {
  const amountItem = makeItem({
    title: "캠페인 「콜라겐 2차」 정산 금액 수정: 기타 조정 비용 0원 → 120,000원",
    targetEntityType: "CAMPAIGN",
    targetEntityId: "camp-1",
    targetEntityName: "콜라겐 2차",
    payload: {
      action: "update_settlement_amount",
      args: { campaignId: "camp-1", field: "miscExpense", expectedCurrentKrw: 0, newAmountKrw: 120000 },
    },
  });

  it("캠페인 이름을 머리로 떼고, 표에 나오는 값은 제목에서 뺀다", () => {
    expect(cardHeading(amountItem)).toEqual({ name: "콜라겐 2차", action: "정산 금액 수정" });
  });

  it("미리보기가 값을 못 그리면(모양이 깨진 기안) 제목의 값을 남긴다", () => {
    const broken = makeItem({ ...amountItem, payload: { action: "update_settlement_amount", args: { field: "nope" } } });
    expect(cardHeading(broken).action).toBe("정산 금액 수정: 기타 조정 비용 0원 → 120,000원");
  });

  it("이름을 모르는 캠페인·다른 대상은 제목을 그대로 둔다", () => {
    expect(cardHeading(makeItem({ title: "캠페인 정산 지급완료 처리", targetEntityType: "CAMPAIGN", targetEntityName: null, payload: null }))).toEqual({
      name: null,
      action: "캠페인 정산 지급완료 처리",
    });
    expect(cardHeading(makeItem({ title: "거래처 등록", targetEntityType: "PARTNER", targetEntityName: "가공상사", payload: null }))).toEqual({
      name: null,
      action: "거래처 등록",
    });
  });

  it("머리에 이름이 있으면 「캠페인: 이름」 배지를 다시 달지 않는다", () => {
    render(<PendingCard item={amountItem} onApprove={vi.fn()} onReject={vi.fn()} />);
    expect(screen.queryByText("캠페인: 콜라겐 2차")).toBeNull();
    expect(screen.getByText("콜라겐 2차")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /콜라겐 2차\s*·\s*정산 금액 수정/ })).toBeInTheDocument();
  });

  it("실패 카드는 「실패」 배지 없이 오류 줄로 알린다", () => {
    render(
      <FailedCard
        item={makeItem({ ...amountItem, status: "FAILED", errorMessage: "공급사 지급 완료가 먼저 있어야 합니다." })}
        onApprove={vi.fn()}
      />,
    );
    expect(screen.queryByText("실패", { exact: true })).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("공급사 지급 완료가 먼저 있어야 합니다.");
  });

  it("실패 사유가 비어 있어도 실패 줄을 남긴다", () => {
    render(<FailedCard item={makeItem({ status: "FAILED", errorMessage: null })} onApprove={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("실패 사유가 기록되지 않았습니다.");
  });

  it("이름을 못 푼 캠페인 제목이 「캠페인 …」이면 이름 없는 「캠페인」 배지를 달지 않는다", () => {
    render(
      <FailedCard
        item={makeItem({
          title: "캠페인 정산 지급완료 처리",
          status: "FAILED",
          targetEntityType: "CAMPAIGN",
          targetEntityName: null,
          payload: { action: "confirm_settlement", args: { campaignId: "camp-x" } },
          errorMessage: "사유",
        })}
        onApprove={vi.fn()}
      />,
    );
    expect(screen.queryByText("캠페인", { exact: true })).toBeNull();
    expect(screen.getByText("캠페인 정산 지급완료 처리")).toBeInTheDocument();
  });

  it("이름을 머리로 못 뗀 기록 수정 제목은 이름 안의 「: 」가 아니라 이름 뒤 「: 」에서 자른다", () => {
    const item = makeItem({
      title: "거래처 「가공: 상사」 수정: 대표자 비어 있음 → 가공인",
      targetEntityType: "PARTNER",
      targetEntityName: "가공: 상사",
      payload: {
        action: "update_record",
        args: { entityType: "PARTNER", entityId: "p-1", changes: { ceoName: "가공인" }, expected: { ceoName: null } },
      },
    });
    expect(cardHeading(item)).toEqual({ name: null, action: "거래처 「가공: 상사」 수정" });
  });

  it("완료·반려 카드도 같은 머리를 쓴다", () => {
    const item = makeItem({
      title: "캠페인 「콜라겐 2차」 정산 지급완료 처리",
      targetEntityType: "CAMPAIGN",
      targetEntityName: "콜라겐 2차",
      payload: { action: "confirm_settlement", args: { campaignId: "camp-1" } },
    });
    const { unmount } = render(<ExecutedCard item={{ ...item, status: "EXECUTED" }} />);
    expect(screen.getByRole("link", { name: /콜라겐 2차\s*·\s*정산 지급완료 처리/ })).toBeInTheDocument();
    unmount();
    render(<RejectedCard item={{ ...item, status: "REJECTED" }} />);
    expect(screen.getByRole("link", { name: /콜라겐 2차\s*·\s*정산 지급완료 처리/ })).toBeInTheDocument();
  });
});

