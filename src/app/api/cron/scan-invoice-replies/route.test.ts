import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeReplyImap } from "@/lib/order-converter/__tests__/fixtures/fake-reply-imap";

/**
 * 크론 라우트 `scan-invoice-replies` — 인증 · 레이더 기록 · 읽기 전용 · 「감지만」 계약.
 * 메일 서버·DB·네이버는 전부 가짜다(실접속 0). 주소는 허구(example.com).
 */

const state = vi.hoisted(() => ({
  db: null as any,
  imap: null as any,
  connectCalls: 0,
  naverCalls: 0,
  dispatchCalls: [] as any[][],
  dispatchResult: null as any,
}));

vi.mock("@/lib/prisma", () => ({ getPrisma: () => state.db }));
vi.mock("imap-simple", () => ({
  default: {
    connect: vi.fn(async () => {
      state.connectCalls += 1;
      if (!state.imap) throw new Error("connect refused");
      return state.imap;
    }),
  },
}));
vi.mock("@/lib/order-converter/order-brand", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/order-converter/order-brand")>()),
  resolveOrderBrand: async () => null,
}));
// 네이버 경로 — 자동 등록이 꺼진 양식에서 불리면 계약 위반. 발송처리 본체는 호출만 기록하는 가짜다.
const naverForbidden = () => {
  state.naverCalls += 1;
  throw new Error("naver must not be called");
};
vi.mock("@/lib/order-converter/naver-commerce-client", () => ({ apiRequest: vi.fn(naverForbidden) }));
vi.mock("@/lib/order-converter/naver-order-sync", () => ({
  runSync: vi.fn(naverForbidden),
  syncOrdersByIds: vi.fn(naverForbidden),
}));
vi.mock("@/lib/order-converter/naver-dispatch-core", () => ({
  dispatchNaverProductOrders: vi.fn(async (requests: any[]) => {
    state.naverCalls += 1;
    state.dispatchCalls.push(requests);
    return state.dispatchResult;
  }),
}));

import { GET } from "./route";

const SECRET = "test-cron-secret";
const NOW = Date.now();
const ago = (hours: number) => new Date(NOW - hours * 3600_000);

function makeDb(withTarget: boolean, template = "brand-a", stampedCampaignId: string | null = "oc-1") {
  const rows: Array<Record<string, unknown>> = [];
  return {
    rows,
    systemTaskStatus: { upsert: vi.fn(async () => ({})) },
    systemTaskLog: { create: vi.fn(async () => ({})) },
    orderFulfillmentState: {
      groupBy: vi.fn(async () =>
        withTarget
          ? [{ campaignId: "oc-1", _count: { _all: 2 }, _min: { poRequestedAt: ago(4) }, _max: { poRequestedAt: ago(4) } }]
          : [],
      ),
      findMany: vi.fn(async ({ where }: any) =>
        (where.productOrderId.in as string[]).map((productOrderId) => ({ productOrderId, campaignId: stampedCampaignId })),
      ),
      update: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn(),
    },
    orderActionLog: { findMany: vi.fn(async () => []), create: vi.fn(async () => ({})) },
    orderCampaign: {
      findMany: vi.fn(async () => [
        {
          id: "oc-1",
          name: "테스트 캠페인",
          isActive: true,
          template,
          sellerName: "테스트셀러",
          toEmail: "orders@brand-a.example.com",
          tasks: [],
        },
      ]),
      update: vi.fn(),
    },
    invoiceReplyDetection: {
      findUnique: vi.fn(async ({ where }: any) =>
        rows.find(
          (r) =>
            r.orderCampaignId === where.orderCampaignId_messageId.orderCampaignId &&
            r.messageId === where.orderCampaignId_messageId.messageId,
        ) ?? null,
      ),
      create: vi.fn(async ({ data }: any) => {
        rows.push(data);
        return data;
      }),
    },
  };
}

const replyMail = {
  uid: 11,
  date: ago(1),
  from: "Shipping <ship@brand-a.example.com>",
  subject: "송장 회신",
  bodyText: "첨부합니다",
  attachmentRows: [{ orderId: "2026100633333333", tracking: "700000000001" }],
  attachmentName: "테스트셀러_송장.xlsx",
};

function call(auth: string | null = `Bearer ${SECRET}`) {
  return GET(
    new Request("http://localhost/api/cron/scan-invoice-replies", {
      headers: auth ? { authorization: auth } : {},
    }),
  );
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.stubEnv("SMTP_USER", "me@example.com");
  vi.stubEnv("SMTP_PASS", "test-app-password");
  state.connectCalls = 0;
  state.naverCalls = 0;
  state.dispatchCalls = [];
  state.dispatchResult = { ok: true, successCount: 1, failCount: 0, skipCount: 0, skipped: [], failed: [], firstFailReason: null, dispatchResponse: null };
  state.imap = null;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("scan-invoice-replies 크론 라우트", () => {
  it("인증 없으면 401 이고 메일·DB 를 건드리지 않는다", async () => {
    state.db = makeDb(true);
    const res = await call(null);
    expect(res.status).toBe(401);
    expect(state.connectCalls).toBe(0);
    expect(state.db.orderFulfillmentState.groupBy).not.toHaveBeenCalled();
    expect(state.db.systemTaskStatus.upsert).not.toHaveBeenCalled();
  });

  it("틀린 시크릿도 401", async () => {
    state.db = makeDb(true);
    expect((await call("Bearer wrong")).status).toBe(401);
  });

  it("감지를 남기고 레이더에 SUCCESS 를 기록한다 — 읽기 전용·네이버 0·작업기록 0", async () => {
    state.db = makeDb(true);
    const fake = createFakeReplyImap({ INBOX: [replyMail] });
    state.imap = fake.connection;

    const res = await call();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ targets: 1, detected: 1, created: 1 });
    expect(body.failed).toBeUndefined();
    expect(state.db.rows).toHaveLength(1);

    const statuses = state.db.systemTaskStatus.upsert.mock.calls.map((c: any[]) => c[0].update.status);
    expect(statuses).toEqual(["RUNNING", "SUCCESS"]);
    expect(state.db.systemTaskStatus.upsert.mock.calls[0][0].where).toEqual({ jobKey: "scan-invoice-replies" });

    // 읽기 전용 — EXAMINE 만, markSeen:false 만, 쓰기 0
    expect(fake.log.readOnlyOpens.every((o) => o.readOnly === true)).toBe(true);
    expect(fake.connection.openBox).not.toHaveBeenCalled();
    expect(fake.log.searchOptions.every((o) => o.markSeen === false)).toBe(true);
    expect(fake.connection.addFlags).not.toHaveBeenCalled();
    expect(fake.connection.moveMessage).not.toHaveBeenCalled();
    expect(fake.connection.deleteMessage).not.toHaveBeenCalled();

    // 감지만 — 송장 등록·네이버·작업 기록·발주 상태 쓰기 0
    expect(state.naverCalls).toBe(0);
    expect(state.db.orderActionLog.create).not.toHaveBeenCalled();
    expect(state.db.orderFulfillmentState.update).not.toHaveBeenCalled();
    expect(state.db.orderFulfillmentState.upsert).not.toHaveBeenCalled();
    expect(state.db.orderFulfillmentState.updateMany).not.toHaveBeenCalled();
    expect(state.db.orderCampaign.update).not.toHaveBeenCalled();
  });

  it("재실행은 같은 메일을 다시 쌓지 않는다", async () => {
    state.db = makeDb(true);
    state.imap = createFakeReplyImap({ INBOX: [replyMail] }).connection;

    await call();
    const second = await (await call()).json();

    expect(second).toMatchObject({ detected: 1, created: 0, alreadyKnown: 1 });
    expect(state.db.rows).toHaveLength(1);
  });

  it("대상이 없으면 메일 서버에 붙지 않고 SUCCESS", async () => {
    state.db = makeDb(false);
    const body = await (await call()).json();
    expect(state.connectCalls).toBe(0);
    expect(body).toMatchObject({ skippedNoTargets: true });
    const statuses = state.db.systemTaskStatus.upsert.mock.calls.map((c: any[]) => c[0].update.status);
    expect(statuses).toEqual(["RUNNING", "SUCCESS"]);
  });

  it("메일 서버에 못 붙으면 failed 를 선언해 레이더를 ERROR 로 만든다", async () => {
    state.db = makeDb(true);
    state.imap = null; // connect 가 throw
    const body = await (await call()).json();
    expect(body.failed).toBe(true);
    const last = state.db.systemTaskStatus.upsert.mock.calls.at(-1)[0];
    expect(last.update.status).toBe("ERROR");
  });

  describe("자동 등록(켜진 거래처 양식 — 뉴트리원)", () => {
    it("처음 감지된 회신을 네이버 발송처리하고 자동 actor 로 작업 기록을 남긴다", async () => {
      state.db = makeDb(true, "nutrione");
      state.imap = createFakeReplyImap({ INBOX: [replyMail] }).connection;

      const body = await (await call()).json();

      expect(body.failed).toBeUndefined();
      expect(body.autoRegister).toMatchObject({ attempted: 1, dispatchedReplies: 1, successCount: 1 });
      expect(state.dispatchCalls).toHaveLength(1);
      expect(state.dispatchCalls[0]).toEqual([
        expect.objectContaining({
          productOrderId: "2026100633333333",
          deliveryMethod: "DELIVERY",
          deliveryCompanyCode: "CJGLS",
          trackingNumber: "700000000001",
        }),
      ]);
      expect(state.db.orderActionLog.create).toHaveBeenCalledTimes(1);
      const log = state.db.orderActionLog.create.mock.calls[0][0].data;
      expect(log).toMatchObject({ action: "REGISTER_INVOICE", status: "OK", successCount: 1, actor: "AUTO:scan-invoice-replies", campaignId: "oc-1" });
      // 감지 기록에는 여전히 송장번호를 싣지 않는다.
      expect(JSON.stringify(state.db.rows)).not.toContain("700000000001");
    });

    it("결과를 오너 슬랙으로 한 통 보고하고, 응답·레이더에는 캠페인 이름을 싣지 않는다", async () => {
      vi.stubEnv("SLACK_NOTIFY_BOT_TOKEN", "test-token");
      vi.stubEnv("SLACK_NOTIFY_CHANNEL", "U00TEST");
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      try {
        state.db = makeDb(true, "nutrione");
        state.imap = createFakeReplyImap({ INBOX: [replyMail] }).connection;
        const body = await (await call()).json();

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe("https://slack.com/api/chat.postMessage");
        const sent = JSON.parse(String(init.body));
        expect(sent.channel).toBe("U00TEST");
        expect(sent.text).toContain("테스트 캠페인");
        expect(sent.text).toContain("1건 네이버 발송처리 완료");
        expect(sent.text).not.toContain("700000000001");
        expect(body.autoRegister).toMatchObject({ slackReported: 1 });
        expect(JSON.stringify(body)).not.toContain("테스트 캠페인");
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("슬랙 설정이 없으면 보고를 건너뛰고 등록 결과는 그대로다", async () => {
      state.db = makeDb(true, "nutrione");
      state.imap = createFakeReplyImap({ INBOX: [replyMail] }).connection;
      const body = await (await call()).json();
      expect(body.failed).toBeUndefined();
      expect(body.autoRegister).toMatchObject({ dispatchedReplies: 1, slackReported: 0 });
    });

    it("같은 메일은 두 번 등록하지 않는다(재실행 = 이미 아는 감지)", async () => {
      state.db = makeDb(true, "nutrione");
      state.imap = createFakeReplyImap({ INBOX: [replyMail] }).connection;
      await call();
      const second = await (await call()).json();
      expect(second).toMatchObject({ created: 0, alreadyKnown: 1 });
      expect(state.dispatchCalls).toHaveLength(1);
    });

    it("긴급 끄기(INVOICE_AUTO_REGISTER_DISABLED, 빈 값 포함) — 감지만 하고 네이버·작업기록 0, 실패 아님", async () => {
      vi.stubEnv("INVOICE_AUTO_REGISTER_DISABLED", "");
      state.db = makeDb(true, "nutrione");
      state.imap = createFakeReplyImap({ INBOX: [replyMail] }).connection;

      const body = await (await call()).json();

      expect(state.dispatchCalls).toHaveLength(0);
      expect(state.naverCalls).toBe(0);
      expect(state.db.orderActionLog.create).not.toHaveBeenCalled();
      expect(body.failed).toBeUndefined();
      expect(body.autoRegister).toEqual({ autoRegisterDisabled: 1, detectedWhileDisabled: 1 });
      expect(state.db.systemTaskStatus.upsert.mock.calls.at(-1)[0].update.status).toBe("SUCCESS");
      expect(state.db.rows).toHaveLength(1);

      // 다시 켜도 꺼진 동안 감지된 회신은 자동 처리되지 않는다(이미 아는 감지).
      vi.unstubAllEnvs();
      vi.stubEnv("CRON_SECRET", SECRET);
      vi.stubEnv("SMTP_USER", "me@example.com");
      vi.stubEnv("SMTP_PASS", "test-app-password");
      const second = await (await call()).json();
      expect(second).toMatchObject({ created: 0, alreadyKnown: 1 });
      expect(state.dispatchCalls).toHaveLength(0);
    });

    it("이 캠페인 발주요청 기록이 없는 주문은 보내지 않고, 실패로 기록해 레이더를 빨강으로 만든다", async () => {
      state.db = makeDb(true, "nutrione", "other-campaign");
      state.imap = createFakeReplyImap({ INBOX: [replyMail] }).connection;

      const body = await (await call()).json();

      expect(state.dispatchCalls).toHaveLength(0);
      expect(body.failed).toBe(true);
      expect(body.autoRegister).toMatchObject({ blockedReplies: 1 });
      const log = state.db.orderActionLog.create.mock.calls[0][0].data;
      expect(log).toMatchObject({ action: "REGISTER_INVOICE", status: "ERROR", successCount: 0 });
      const last = state.db.systemTaskStatus.upsert.mock.calls.at(-1)[0];
      expect(last.update.status).toBe("ERROR");
    });

    it("네이버가 일부를 거절하면 레이더를 빨강으로 만든다(무인 경로의 부분 실패 신호)", async () => {
      state.db = makeDb(true, "nutrione");
      state.dispatchResult = { ...state.dispatchResult, successCount: 0, failCount: 1, failed: [{ productOrderId: "x", reason: "r" }], firstFailReason: "r" };
      state.imap = createFakeReplyImap({ INBOX: [{ ...replyMail, attachmentRows: [...replyMail.attachmentRows, { orderId: "2026100644444444", tracking: "700000000002" }] }] }).connection;
      const body = await (await call()).json();
      expect(body.failed).toBe(true);
      const last = state.db.systemTaskStatus.upsert.mock.calls.at(-1)[0];
      expect(last.update.status).toBe("ERROR");
    });

    it("택배사를 못 읽으면 아무것도 보내지 않는다", async () => {
      state.db = makeDb(true, "nutrione");
      state.imap = createFakeReplyImap({ INBOX: [{ ...replyMail, courier: "모르는택배" }] }).connection;
      const body = await (await call()).json();
      expect(state.dispatchCalls).toHaveLength(0);
      expect(body.autoRegister).toMatchObject({ blockedReplies: 1 });
    });
  });
});
