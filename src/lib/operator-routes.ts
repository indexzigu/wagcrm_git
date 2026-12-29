/**
 * operator 가 열 수 있는 화면과 API — **순수 모듈**. 집행은 `supabase/middleware.ts` 한 곳이 한다.
 *
 * 원칙: operator 는 캠페인 등록까지의 일을 전부 하고, 되돌리기 어려운 수정만 관리자에게 남긴다.
 * 기록을 지우는 DELETE 는 모두 관리자 전용이다(연결 풀기, 되돌릴 수 있는 기각, 가격 표시 취소만 열려 있다).
 * 한 라우트 안에서 칸에 따라 갈리는 것(정산 완료·계좌번호 등)은 `operator-limits.ts` 가 막는다.
 *
 * ⛔ 차단 목록으로 뒤집지 말 것 — 새 라우트가 기본 공개가 된다. 여기 없는 것은 막힌다. 새 라우트는
 * 여기나 `operator-routes.contract.test.ts` 의 관리자 전용 목록 중 한 곳에 적어야 테스트가 통과한다.
 */

/** operator 가 여는 화면. `[이름]` 은 한 칸짜리 자리다. */
const OPERATOR_PAGES: readonly string[] = [
  "/",
  "/login",
  "/privacy",
  "/calendar",
  "/schedule",
  "/outreach",
  "/pipeline",
  "/pipeline/tasks",
  "/order-converter",
  "/settlement",
  // 보기만 — 잔액·계좌번호는 서버가 지우고 보낸다(`toOperatorView`).
  "/cash-flow",
  "/reports/pnl",
  "/reports/inflow",
  "/partners",
  "/sellers",
  "/sellers/[id]",
  "/sellers/compare",
  "/deals",
  "/assets",
  "/assets/archive",
  "/assets/inbox",
  "/assets/katalk",
  "/assets/price-sheets",
  "/assets/price-sheets/[id]",
  "/claim-check",
  "/admin/stories",
  "/share/sellers/[id]",
];

/** 서버 액션(그 화면 주소로 보내는 POST)까지 여는 화면. */
const OPERATOR_ACTION_PAGES: ReadonlySet<string> = new Set(["/login", "/admin/stories"]);

const OPERATOR_APIS: Readonly<Record<string, string>> = {
  "/api/activity-log": "GET POST",
  "/api/agenda": "GET",
  "/api/assets": "GET POST",
  "/api/assets/[id]": "GET PATCH",
  "/api/assets/[id]/file": "GET",
  "/api/auth/dev-login": "POST",
  "/api/auth/signout": "POST",
  "/auth/callback": "GET",
  "/api/campaign-checklist/items/[itemId]": "PATCH",
  "/api/campaign-checklist/templates": "GET",
  "/api/campaign-groups": "POST",
  "/api/campaign-groups/[id]": "GET PATCH",
  "/api/campaign-groups/combinable": "GET",
  "/api/campaign-groups/suggest": "GET",
  "/api/campaign-posts/collect": "POST",
  "/api/campaigns": "GET POST",
  "/api/campaigns/[id]": "GET PATCH",
  "/api/campaigns/[id]/buyer-repurchase": "GET",
  "/api/campaigns/[id]/checklist": "GET",
  "/api/campaigns/[id]/checklist/items": "POST",
  "/api/campaigns/[id]/content-order-timeline": "GET",
  "/api/campaigns/[id]/duplicate": "POST",
  "/api/campaigns/[id]/external-orders": "GET POST",
  "/api/campaigns/[id]/external-orders/preview": "POST",
  "/api/campaigns/[id]/invoices": "GET",
  "/api/campaigns/[id]/launch-readiness": "GET",
  "/api/campaigns/[id]/mapping-debug": "GET",
  "/api/campaigns/[id]/notes": "GET POST",
  "/api/campaigns/[id]/order-stats": "GET",
  "/api/campaigns/[id]/post-formats": "GET",
  "/api/campaigns/[id]/posts/classification": "PATCH",
  "/api/campaigns/[id]/promote-content": "POST",
  "/api/campaigns/[id]/stories": "GET PATCH",
  "/api/campaigns/[id]/suggested-posts": "GET",
  "/api/campaigns/auto-expire": "POST",
  "/api/campaigns/bulk": "POST",
  "/api/campaigns/bulk-combo": "POST",
  "/api/campaigns/calendar": "GET",
  "/api/campaigns/checklists": "GET",
  "/api/campaigns/duplicate": "POST",
  "/api/campaigns/templates": "GET POST",
  "/api/categories": "GET POST",
  "/api/comments": "GET POST",
  "/api/deals": "GET POST",
  "/api/deals/schedule": "GET",
  "/api/deals/[id]": "GET PATCH",
  "/api/deals/[id]/asset-drafts": "GET POST",
  "/api/deals/[id]/claims": "GET POST PATCH",
  "/api/deals/[id]/claims/extract": "POST",
  "/api/deals/[id]/content-guide": "GET POST",
  "/api/deals/[id]/content-guide/sketches": "POST",
  "/api/deals/[id]/offer-diagnostic": "GET PUT",
  "/api/deals/[id]/seller-candidates": "GET",
  "/api/deals/[id]/sellers": "GET",
  "/api/deals/[id]/voc": "GET",
  "/api/deals/[id]/voc-reviews/import": "POST",
  "/api/deals/[id]/voc/refresh": "POST",
  "/api/deals/bulk": "POST",
  "/api/deals/extract-info": "POST",
  "/api/deals/profitability": "GET",
  "/api/integrations/google-calendar/sync": "POST",
  "/api/kakao-archive/attachments": "GET",
  "/api/kakao-archive/files": "GET",
  "/api/kakao-archive/messages": "GET",
  "/api/kakao-archive/rooms": "GET",
  "/api/kakao-archive/search": "GET",
  "/api/kakao-uploads": "POST",
  "/api/links/campaign/[campaignId]": "PATCH",
  "/api/links/deal/[dealId]": "PATCH DELETE",
  "/api/links/seller-partner": "POST DELETE",
  "/api/margin-preview": "GET",
  "/api/mobile/campaign-groups/[id]/sales": "GET",
  "/api/mobile/campaigns/[id]/sales": "GET",
  "/api/mobile/campaigns/draft": "POST",
  "/api/mobile/order-sync": "POST",
  "/api/mobile/pulse": "GET",
  "/api/order-work": "GET",
  "/api/outreach": "GET POST",
  "/api/outreach/[id]": "PATCH",
  "/api/outreach/generate-message": "POST",
  "/api/partners": "GET POST",
  "/api/partners/activity": "GET",
  "/api/partners/[id]": "PATCH",
  "/api/partners/[id]/business-info": "GET POST",
  "/api/partners/[id]/contacts": "POST",
  "/api/partners/[id]/order-rules": "POST",
  "/api/partners/[id]/order-rules/analyze": "POST",
  "/api/partners/contacts/[contactId]": "PATCH",
  "/api/price-monitoring": "POST",
  "/api/price-monitoring/brand-aliases": "PUT",
  "/api/price-monitoring/channel-prices": "GET POST",
  "/api/price-monitoring/labels": "GET POST DELETE",
  "/api/price-monitoring/official-mall": "PUT",
  "/api/price-monitoring/overview": "GET",
  "/api/price-sheets": "GET POST",
  "/api/price-sheets/[id]": "GET",
  "/api/price-sheets/[id]/apply": "POST",
  "/api/price-sheets/[id]/extract": "POST",
  "/api/price-sheets/[id]/map": "POST",
  "/api/price-sheets/[id]/rows/[rowId]": "PATCH",
  "/api/recampaign-alerts": "GET",
  "/api/recampaign-proposals": "POST",
  "/api/reference-inbox": "GET POST",
  "/api/reference-inbox/[id]": "DELETE",
  "/api/reference-inbox/[id]/assign": "POST",
  "/api/reference-inbox/[id]/restore": "POST",
  "/api/reports/pnl": "GET",
  "/api/reports/settlement": "GET",
  "/api/search": "GET",
  "/api/search/campaigns": "GET",
  "/api/search/deals": "GET",
  "/api/search/partners": "GET",
  "/api/search/sellers": "GET",
  "/api/sellers": "GET POST",
  "/api/sellers/[id]": "PATCH",
  "/api/sellers/[id]/ai-profile": "GET",
  "/api/sellers/[id]/analyze": "POST",
  "/api/sellers/[id]/categories": "GET PATCH",
  "/api/sellers/[id]/channel-info": "GET",
  "/api/sellers/[id]/channel-info/poll": "GET",
  "/api/sellers/[id]/deal-candidates": "GET",
  "/api/sellers/[id]/history": "GET POST",
  "/api/sellers/[id]/portal-access": "GET POST",
  "/api/sellers/[id]/portal-token": "POST",
  "/api/sellers/bulk": "POST",
  "/api/settlement/tax-filing-log": "GET",
  "/api/stories/collect": "POST",
  "/api/tracked-links": "GET POST",
  "/api/tracked-links/[code]/preview-refresh": "POST",
  "/api/tracked-links/[code]/stats": "GET",
  "/api/users": "GET",
  "/order-converter/api/action-log": "GET POST",
  "/order-converter/api/brands": "GET",
  "/order-converter/api/campaigns": "GET POST",
  "/order-converter/api/campaigns/[id]": "GET PUT",
  "/order-converter/api/campaigns/[id]/execute/stream": "GET",
  "/order-converter/api/campaigns/[id]/mapping-debug": "GET",
  "/order-converter/api/campaigns/[id]/parse-reply": "POST",
  "/order-converter/api/campaigns/[id]/purchase-order": "GET POST",
  "/order-converter/api/campaigns/[id]/push-sales": "POST",
  "/order-converter/api/campaigns/[id]/recommended-deals": "GET",
  "/order-converter/api/campaigns/[id]/undispatched-orders": "GET",
  "/order-converter/api/campaigns/[id]/validate": "POST",
  "/order-converter/api/dashboard-stats": "GET",
  "/order-converter/api/decrypt-excel": "POST",
  "/order-converter/api/excel/generate": "POST",
  "/order-converter/api/fetch-emails": "POST",
  "/order-converter/api/naver/claims": "GET",
  "/order-converter/api/naver/delay-dispatch": "POST",
  "/order-converter/api/naver/dispatch": "POST",
  "/order-converter/api/naver/products": "GET",
  "/order-converter/api/naver/products/[id]/options": "GET",
  "/order-converter/api/naver/sync": "POST",
  "/order-converter/api/send-email": "POST",
};

type Rule = { segments: string[]; methods: ReadonlySet<string> };

const READ = ["GET", "HEAD"];

const RULES: readonly Rule[] = [
  ...OPERATOR_PAGES.map((path) => ({
    segments: path.split("/"),
    methods: new Set(OPERATOR_ACTION_PAGES.has(path) ? [...READ, "POST"] : READ),
  })),
  ...Object.entries(OPERATOR_APIS).map(([path, methods]) => ({
    segments: path.split("/"),
    methods: new Set(methods.split(" ").flatMap((method) => (method === "GET" ? READ : [method]))),
  })),
];

const isSlot = (segment: string) => segment.startsWith("[");

/**
 * 고정 이름이 자리(`[id]`)보다 먼저다 — Next 의 라우팅과 같다. 이 순서가 없으면 관리자 전용
 * `/api/x/secret` 이 `/api/x/[id]` 로 읽혀 열린다. 그래서 자리에 맞은 이름이 다른 라우트의
 * 고정 이름인지까지는 여기서 모르고, 계약 테스트가 실제 라우트 전체로 확인한다.
 */
function findRule(pathname: string): Rule | undefined {
  const segments = (pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname).split("/");
  return RULES.filter(
    (rule) =>
      rule.segments.length === segments.length &&
      rule.segments.every((expected, i) => (isSlot(expected) ? segments[i] !== "" : expected === segments[i])),
  ).sort((a, b) => a.segments.filter(isSlot).length - b.segments.filter(isSlot).length)[0];
}

export function isOperatorAllowed(pathname: string, method: string): boolean {
  return findRule(pathname)?.methods.has(method.toUpperCase()) ?? false;
}
