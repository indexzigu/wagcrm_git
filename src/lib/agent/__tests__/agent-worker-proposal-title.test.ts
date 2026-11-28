/**
 * 봇 기안 저장 시 제목·요약의 「캠페인(내부 id)」가 캠페인 이름으로 바뀌는지 — 텔레그램 알림이 저장된 제목을 쓴다.
 */
import { describe, expect, it, vi } from "vitest";
import { insertAgentWorkerProposal } from "../agent-worker-proposal";

function fakeTx(campaign: unknown) {
  const proposalCreate = vi.fn(async () => ({ id: "prop-1" }));
  const campaignFind = vi.fn(async () => campaign);
  const tx = {
    salesCampaign: { findUnique: campaignFind },
    actionProposal: { create: proposalCreate },
    actionProposalEvent: { create: vi.fn(async () => ({})) },
  };
  return { tx: tx as never, proposalCreate, campaignFind };
}

const intent = {
  action: "confirm_settlement",
  args: { campaignId: "camp-9", target: "payout" },
  summary: "캠페인(camp-9) 정산 지급완료 처리",
  targetEntityType: "CAMPAIGN",
  targetEntityId: "camp-9",
};

describe("insertAgentWorkerProposal — 제목의 캠페인 이름", () => {
  it("캠페인 이름으로 저장하고 같은 요약을 돌려준다", async () => {
    const { tx, proposalCreate } = fakeTx({ campaignName: "콜라겐 2차", deal: null, seller: null });
    const out = await insertAgentWorkerProposal(tx, { intent, storedArgs: intent.args, slack: undefined, note: "n" });
    expect(out).toEqual({ proposalId: "prop-1", summary: "캠페인 「콜라겐 2차」 정산 지급완료 처리" });
    const data = (proposalCreate.mock.calls[0] as unknown as [{ data: { title: string; resultSummary: string } }])[0].data;
    expect(data.title).toBe("캠페인 「콜라겐 2차」 정산 지급완료 처리");
    expect(data.resultSummary).toBe("캠페인 「콜라겐 2차」 정산 지급완료 처리");
  });

  it("이름 칸이 비면 「딜 - 셀러」로 부른다(결재함 카드와 같은 규칙)", async () => {
    const { tx } = fakeTx({ campaignName: null, deal: { dealName: "콜라겐" }, seller: null });
    const out = await insertAgentWorkerProposal(tx, { intent, storedArgs: intent.args, slack: undefined, note: "n" });
    expect(out.summary).toBe("캠페인 「콜라겐」 정산 지급완료 처리");
  });

  it("요약에 그 캠페인 id 가 없으면 캠페인을 읽지 않는다", async () => {
    const { tx, campaignFind } = fakeTx(null);
    const out = await insertAgentWorkerProposal(tx, {
      intent: { ...intent, summary: "정산 메모" },
      storedArgs: intent.args,
      slack: undefined,
      note: "n",
    });
    expect(out.summary).toBe("정산 메모");
    expect(campaignFind).not.toHaveBeenCalled();
  });
});
