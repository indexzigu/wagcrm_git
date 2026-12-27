/**
 * operator 경계의 전수 계약 — 실제 라우트를 전부 훑어 「열림」과 「관리자 전용」 중 한쪽에만 있는지 본다.
 * 새 라우트를 만들면 여기서 깨진다. operator 가 쓸 것이면 `operator-routes.ts` 에, 아니면 아래 목록에 적는다.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { OPERATOR_HOME } from "@/lib/auth-roles";
import { isOperatorAllowed } from "@/lib/operator-routes";

const APP = join(process.cwd(), "src/app");
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];

const ADMIN_ONLY_PAGES = [
  "/admin/integrations/meta/review-checklist",
  "/approvals",
  "/approvals/[id]",
  "/assistant",
  "/settings",
  "/settings/accounts",
  "/settings/integrations",
  "/settings/operations",
  "/settings/reminders",
];

/** 로그인 없이 열리는 화면 — 역할 게이트보다 앞에서 통과한다(`updateSession`). */
const PUBLIC_PAGES = ["/[slug]", "/[slug]/card/[campaignId]", "/coupang-partners", "/p/[token]", "/p/[token]/card/[campaignId]", "/pending"];

const ADMIN_ONLY_APIS: Record<string, string> = {
  "/api/action-proposals/[id]/approve": "POST",
  "/api/action-proposals/[id]/close": "POST",
  "/api/action-proposals/[id]/partner-invoice-lookup": "GET",
  "/api/action-proposals/[id]/reject": "POST",
  "/api/action-proposals/[id]": "GET",
  "/api/action-proposals/bulk-approve": "POST",
  "/api/action-proposals": "GET",
  "/api/agent-jobs": "GET",
  "/api/campaign-checklist/templates": "POST",
  "/api/campaigns/[id]/actual-sales": "PATCH",
  "/api/campaigns/[id]/invoices": "POST",
  "/api/campaigns/[id]": "DELETE",
  "/api/sellers/[id]/history": "DELETE",
  "/api/sellers/[id]": "DELETE",
  "/api/price-sheets/[id]/rows/[rowId]": "DELETE",
  "/api/price-monitoring/official-mall": "DELETE",
  "/api/price-monitoring/channel-prices": "DELETE",
  "/api/partners/contacts/[contactId]": "DELETE",
  "/api/partners/[id]/order-rules": "DELETE",
  "/api/partners/[id]": "DELETE",
  "/api/deals/[id]/claims": "DELETE",
  "/api/deals/[id]": "DELETE",
  "/api/campaigns/templates/[id]": "DELETE",
  "/api/campaigns/[id]/notes": "DELETE",
  "/api/campaign-groups/[id]": "DELETE",
  "/api/campaign-checklist/items/[itemId]": "DELETE",
  "/api/assets/[id]": "DELETE",
  "/api/campaigns/[id]/settlement-status": "PATCH",
  "/api/cash-balance": "POST",
  "/api/chat-room-mappings/manage": "GET PATCH",
  "/api/chat-room-mappings/reconcile": "POST",
  "/api/chat-room-mappings": "GET POST",
  "/api/chat-room-mappings/unmapped": "GET",
  "/api/conversions": "POST",
  "/api/cron/agent-auto-execute": "GET",
  "/api/cron/analyze-voc": "GET",
  "/api/cron/apify-webhook/youtube": "POST",
  "/api/cron/approval-outbox": "GET POST",
  "/api/cron/calendar-inbound-scan": "GET",
  "/api/cron/capture-stories": "GET",
  "/api/cron/collect-campaign-posts": "GET",
  "/api/cron/collect-instagram": "GET",
  "/api/cron/collect-qnas": "GET",
  "/api/cron/collect-reviews": "GET",
  "/api/cron/collect-youtube": "GET",
  "/api/cron/db-exposure-audit": "GET",
  "/api/cron/encryption-key-audit": "GET",
  "/api/cron/enrich-inbox": "GET",
  "/api/cron/enrich-references": "GET",
  "/api/cron/incident-outbox": "GET POST",
  "/api/cron/naver-order-sync": "GET",
  "/api/cron/naver-settlement-sync": "GET",
  "/api/cron/price-monitoring": "GET",
  "/api/cron/recampaign-auto-propose": "GET",
  "/api/cron/refresh-instagram-token": "GET",
  "/api/cron/rehost-seller-media": "GET",
  "/api/cron/scan-invoice-replies": "GET",
  "/api/cron/tax-invoice-issue-confirm": "GET",
  "/api/import/execute": "POST",
  "/api/import/validate": "POST",
  "/api/integrations/google-calendar/callback": "GET",
  "/api/integrations/google-calendar/connect": "POST",
  "/api/integrations/google-calendar/inbound-scan": "POST",
  "/api/integrations/google-calendar/reconcile": "GET POST",
  "/api/integrations/google-calendar/status": "PATCH GET DELETE",
  "/api/integrations/google-calendar/test": "POST",
  "/api/integrations/google-drive/callback": "GET",
  "/api/integrations/google-drive/connect": "POST",
  "/api/integrations/google-drive/test": "POST",
  "/api/internal/agent/apply-product-mappings": "POST",
  "/api/internal/agent/campaign-items-update-draft": "POST",
  "/api/internal/agent/order-campaign-draft": "POST",
  "/api/internal/agent/sales-campaign-group-round-draft": "POST",
  "/api/internal/agent/sales-campaign-round-draft": "POST",
  "/api/internal/agent/settlement-reconciliation": "POST",
  "/api/internal/agent/slack-decision": "POST",
  "/api/internal/agent/store-product-options": "POST",
  "/api/kakao-archive/attachments": "GET",
  "/api/kakao-archive/messages": "GET",
  "/api/kakao-archive/rooms": "GET",
  "/api/kakao-archive/search": "GET",
  "/api/ledger/confirm": "PATCH",
  "/api/ledger/export": "GET",
  "/api/ledger/import": "POST",
  "/api/ledger/link": "PATCH",
  "/api/ledger": "PATCH",
  "/api/ledger/sheet-sync": "POST",
  "/api/ledger/spender": "PATCH",
  "/api/partners/[id]/monthly-settlement": "PATCH",
  "/api/sellers/[id]/settlement-info": "GET",
  "/api/settings/accounts/[userId]": "PATCH",
  "/api/settings/accounts": "GET",
  "/api/settings/channel-fees": "GET PATCH",
  "/api/settings/order-sync": "GET PATCH",
  "/api/settings/reminders": "GET PATCH",
  "/api/settings/revenue-goals": "GET PATCH",
  "/api/settlement-checklist/[id]/items": "POST",
  "/api/settlement-checklist/[id]": "GET PATCH",
  "/api/settlement-checklist": "GET",
  "/api/settlement/brand-statements": "GET",
  "/api/settlement/tax-filing-board": "GET",
  "/api/settlement/tax-filing-log": "POST DELETE",
  "/api/settlement/tax-invoice-receipts/decision": "POST",
  "/api/settlement/tax-invoice-receipts": "GET",
  "/api/settlement/tax-invoice": "POST",
  "/api/settlement/withholding": "GET",
  "/api/system/cron-run": "POST",
  "/api/system/incidents": "GET",
  "/api/system/radar": "GET",
  "/api/system/task-log": "GET",
  "/api/work-records/collection-report": "POST",
  "/api/work-records/ingest": "POST",
  "/order-converter/api/admin/recalc-closed-cache": "GET POST",
  "/order-converter/api/campaigns/[id]": "DELETE",
};

const files = readdirSync(APP, { recursive: true, encoding: "utf8" });
const pathOf = (file: string) => {
  const segments = file.split(sep).slice(0, -1).filter((segment) => !segment.startsWith("("));
  return `/${segments.join("/")}`;
};
const methodsOf = (file: string) => {
  const source = readFileSync(join(APP, file), "utf8");
  return METHODS.filter((method) =>
    new RegExp(`export\\s+(?:(?:async\\s+)?function|const)\\s+${method}\\b|export\\s*\\{[^}]*\\b${method}\\b`).test(source),
  );
};

const pages = files.filter((file) => /(^|[\\/])page\.tsx$/.test(file)).map(pathOf);
const apis = files
  .filter((file) => /(^|[\\/])route\.tsx?$/.test(file))
  .flatMap((file) => methodsOf(file).map((method) => ({ path: pathOf(file), method })));

const isAdminOnly = ({ path, method }: { path: string; method: string }) =>
  ADMIN_ONLY_APIS[path]?.split(" ").includes(method) ?? false;
const fill = (path: string) => path.replace(/\[[^\]]+\]/g, "sample-1");

describe("operator 라우트 목록", () => {
  it("라우트를 실제로 읽었다", () => {
    expect(relative(process.cwd(), APP)).toBe(join("src", "app"));
    expect(pages.length).toBeGreaterThan(30);
    expect(apis.length).toBeGreaterThan(180);
  });

  it("모든 API 가 열림과 관리자 전용 중 정확히 한쪽이다", () => {
    const wrong = apis
      .filter((api) => isOperatorAllowed(fill(api.path), api.method) === isAdminOnly(api))
      .map(({ path, method }) => `${method} ${path}`);
    expect(wrong).toEqual([]);
  });

  it("모든 화면이 열림·관리자 전용·공개 중 정확히 한쪽이다", () => {
    const closed = new Set([...ADMIN_ONLY_PAGES, ...PUBLIC_PAGES]);
    expect(pages.filter((path) => isOperatorAllowed(fill(path), "GET") === closed.has(path))).toEqual([]);
  });

  it("관리자 전용 목록에 없어진 라우트가 남아 있지 않다", () => {
    const real = new Set(apis.map(({ path, method }) => `${method} ${path}`));
    const listed = Object.entries(ADMIN_ONLY_APIS).flatMap(([path, methods]) => methods.split(" ").map((method) => `${method} ${path}`));
    expect(listed.filter((entry) => !real.has(entry))).toEqual([]);
    expect([...ADMIN_ONLY_PAGES, ...PUBLIC_PAGES].filter((path) => !pages.includes(path))).toEqual([]);
  });

  it("열린 목록에 없어진 라우트가 남아 있지 않다", () => {
    const source = readFileSync(join(process.cwd(), "src/lib/operator-routes.ts"), "utf8");
    const real = new Set([...pages, ...apis.map(({ path, method }) => `${method} ${path}`)]);
    const listedApis = [...source.matchAll(/"(\/[^"]+)": "([A-Z ]+)"/g)].flatMap(([, path, methods]) =>
      methods.split(" ").map((method) => `${method} ${path}`),
    );
    const listedPages = [...source.split("const OPERATOR_ACTION_PAGES")[0].matchAll(/^ {2}"(\/[^"]*)",$/gm)].map(([, path]) => path);
    expect(listedApis.length).toBeGreaterThan(100);
    expect(listedPages.length).toBeGreaterThan(20);
    expect([...listedApis, ...listedPages].filter((entry) => !real.has(entry))).toEqual([]);
  });

  it("주소를 다르게 적어도 관리자 전용은 열리지 않는다", () => {
    const encodeFirst = (segment: string) => segment && `%${segment.charCodeAt(0).toString(16)}${segment.slice(1)}`;
    const open = apis.filter(isAdminOnly).flatMap(({ path, method }) => {
      const real = fill(path);
      const segments = real.split("/");
      const variants = segments.map((_, i) => segments.map((segment, k) => (k === i ? encodeFirst(segment) : segment)).join("/"));
      return [`${real}/`, `/${real}`, real.toUpperCase(), ...variants]
        .filter((variant) => variant !== real && isOperatorAllowed(variant, method))
        .map((variant) => `${method} ${variant}`);
    });
    expect(open).toEqual([]);
  });

  it("지우는 요청은 연결 풀기·기각·가격 표시 취소만 열린다", () => {
    expect(apis.filter(({ path, method }) => method === "DELETE" && isOperatorAllowed(fill(path), method)).map(({ path }) => path).sort()).toEqual([
      "/api/links/deal/[dealId]",
      "/api/links/seller-partner",
      "/api/price-monitoring/labels",
      "/api/reference-inbox/[id]",
    ]);
  });

  it("모르는 주소와 메서드는 막힌다", () => {
    expect(isOperatorAllowed("/api/brand-new", "GET")).toBe(false);
    expect(isOperatorAllowed("/pipeline", "POST")).toBe(false);
    expect(isOperatorAllowed("/assets/katalk/export", "GET")).toBe(false);
    expect(isOperatorAllowed("/api/campaigns/c1", "DELETE")).toBe(false);
  });

  it("막힌 화면에서 되돌아갈 첫 화면은 열려 있다(아니면 무한 되돌림이다)", () => {
    expect(isOperatorAllowed(OPERATOR_HOME, "GET")).toBe(true);
  });
});
