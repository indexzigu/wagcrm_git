// 구매자 신원 백필 — 보관 중인 NaverOrderSnapshot 전범위(약 30일)를 스위프해 BuyerIdentity·BuyerMatchKey 를 채운다.
// 멱등(상품주문번호 기준 — 이미 저장된 주문은 건너뜀). 이후는 cron naver-order-sync 가 증분 유지.
// ⚠️ 레포 .env 는 운영 DB 다 — 실행 전 오너 확인(AGENTS.md P0).
// 실행: set -a; . <메인레포>/.env; set +a; npx tsx scripts/backfill-buyer-identities.ts
// 출력은 개수만(개인정보 미출력).
import { sweepNaverBuyerIdentities } from "../src/lib/buyer-identity/naver-identity-sweep";

async function main() {
  const started = Date.now();
  const res = await sweepNaverBuyerIdentities();
  console.log(
    `[backfill-buyer-identities] 완료 (${((Date.now() - started) / 1000).toFixed(1)}s): 신원 ${res.identities}건 · 대조 키 ${res.keys}건`,
  );
}

main().catch((err) => {
  console.error("[backfill-buyer-identities] 실패:", err instanceof Error ? err.name : "unknown");
  process.exit(1);
});
