/**
 * 기안 제목의 「캠페인(<내부 id>)」를 사람이 읽는 이름으로 바꾼다.
 *
 * 정산 확정·정산 금액 수정 도구는 캠페인을 읽지 않고 기안을 만들어서(도구 계약 — 조회 없이 writeIntent 만 낸다)
 * 요약에 `캠페인(${campaignId})` 를 그대로 적는다. 그 요약이 기안 제목이 되어 결재함 카드·텔레그램 알림에
 * 내부 id 가 노출됐다(product-ux.md 「화면 문구 기준」 ③ — 영문 코드·식별자를 화면에 내지 않는다).
 *
 * 쓰는 곳은 둘이다:
 *  - 기안을 저장할 때(`insertAgentWorkerProposal`) — 새 기안의 제목·알림이 처음부터 이름을 갖는다.
 *  - 결재함 목록·상세가 내려줄 때 — 이미 저장된 옛 기안도 화면에서는 이름으로 보인다.
 *
 * 규칙:
 *  - 대상이 그 캠페인일 때 **그 id 와 정확히 같은** 「캠페인(id)」만 바꾼다(다른 괄호 글을 건드리지 않는다).
 *  - 이름을 알면 「캠페인 「이름」」, 모르면 id 를 빼고 「캠페인」만 남긴다 — 어느 쪽이든 id 는 남기지 않는다.
 */
export function nameCampaignInTitle(
  title: string,
  targetEntityType: string | null | undefined,
  targetEntityId: string | null | undefined,
  targetEntityName: string | null | undefined,
): string {
  if (targetEntityType !== "CAMPAIGN" || !targetEntityId) return title;
  const token = `캠페인(${targetEntityId})`;
  if (!title.includes(token)) return title;
  const name = targetEntityName?.trim();
  return title.split(token).join(name ? `캠페인 「${name}」` : "캠페인");
}
