import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { addNew, sourceEdges, autoClassifyLedger, recordSystemTaskRun } = vi.hoisted(() => ({
  addNew: vi.fn(),
  sourceEdges: vi.fn(),
  autoClassifyLedger: vi.fn(),
  recordSystemTaskRun: vi.fn(),
}));
vi.mock("@/lib/system-task-status", () => ({ recordSystemTaskRun }));
vi.mock("@/repositories/ledgerRepository", () => ({ ledgerRepository: { addNew, sourceEdges } }));
vi.mock("@/services/ledgerAutoClassifyService", () => ({ autoClassifyLedger }));

import { POST } from "../sheet-sync/route";

const HEADER = "거래일자\t거래시간\t출금액\t입금액\t잔액\t거래내용\t거래구분\t거래점\t적요\t조정 금액";
const ROW = "2026-12-01\t9:00:00\t2000\t\t8000\t가게\t체크\t\t\t2000\t완료";
const send = (text: string, authorization?: string) =>
  POST(
    new Request("http://localhost/api/ledger/sheet-sync", {
      method: "POST",
      headers: authorization ? { authorization } : {},
      body: JSON.stringify({ text }),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("LEDGER_SYNC_TOKEN", "test-only");
  addNew.mockResolvedValue(1);
  sourceEdges.mockResolvedValue({ firstBankDay: null, lastSheetDay: null });
  autoClassifyLedger.mockResolvedValue({ classified: 1, aiFailed: false });
  recordSystemTaskRun.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe("시트에서 통장 거래 받기", () => {
  it("비밀값이 없거나 다르면 아무것도 넣지 않는다", async () => {
    const answers = [await send(ROW), await send(ROW, "Bearer wrong"), await send(ROW, "test-only")];
    vi.stubEnv("LEDGER_SYNC_TOKEN", "");
    answers.push(await send(ROW, "Bearer "), await send(ROW, "Bearer undefined"));
    expect(answers.map((answer) => answer.status)).toEqual([401, 401, 401, 401, 401]);
    expect(addNew).not.toHaveBeenCalled();
  });

  it("새 거래를 넣고, 못 읽은 줄은 내용 없이 건수만 답한다", async () => {
    const response = await send([HEADER, ROW, ROW, "이상한 줄"].join("\n"), "Bearer test-only");
    expect(await response.json()).toEqual({ added: 1, skipped: 1, classified: 1, aiFailed: false, tooOld: 0, unreadable: 1 });
    expect(addNew).toHaveBeenCalledWith([expect.objectContaining({ amount: -2000, counterparty: "가게" })], "SHEET");
  });

  it("읽을 거래가 없으면 실패로 답한다", async () => {
    expect((await send(HEADER, "Bearer test-only")).status).toBe(400);
  });

  it("인증 실패(401)와 읽을 거래 없음(400)은 도착으로 기록하지 않는다", async () => {
    await send(ROW);
    await send(HEADER, "Bearer test-only");
    expect(recordSystemTaskRun).not.toHaveBeenCalled();
  });

  it("넣기에 성공하면 도착을 한 번 기록하고, 건수와 최신 거래일만 남긴다", async () => {
    await send([HEADER, ROW, ROW, "이상한 줄"].join("\n"), "Bearer test-only");
    expect(recordSystemTaskRun).toHaveBeenCalledTimes(1);
    const [jobKey, status, error, details] = recordSystemTaskRun.mock.calls[0];
    expect([jobKey, status, error]).toEqual(["ledger-sheet-sync", "SUCCESS", null]);
    expect(Object.keys(details as object).sort()).toEqual(["added", "aiFailed", "classified", "latestOccurredAt", "skipped", "tooOld", "unreadable"]);
    expect(details).toMatchObject({ added: 1, skipped: 1, unreadable: 1 });
    expect(new Date((details as { latestOccurredAt: string }).latestOccurredAt).toISOString()).toBe((details as { latestOccurredAt: string }).latestOccurredAt);
    const text = JSON.stringify(details);
    expect(text).not.toContain("가게");
    expect(text).not.toContain("2000");
  });

  it("기록이 던져도 넣기 응답은 그대로다", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    recordSystemTaskRun.mockRejectedValue(new Error("db down"));
    const response = await send([HEADER, ROW].join("\n"), "Bearer test-only");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ added: 1 });
  });
});
