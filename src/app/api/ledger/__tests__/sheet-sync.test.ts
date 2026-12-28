import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { addNew, sourceEdges, autoClassifyLedger } = vi.hoisted(() => ({ addNew: vi.fn(), sourceEdges: vi.fn(), autoClassifyLedger: vi.fn() }));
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
});
