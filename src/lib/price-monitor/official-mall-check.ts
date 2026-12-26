import { channelPriceRecordRepository } from "@/repositories/channelPriceRecordRepository";
import { fetchOfficialMallProduct, type OfficialMallProduct } from "./official-mall";

const REQUEST_GAP_MS = 3_000;

export type OfficialMallCheckSummary = { total: number; saved: number; failed: number };

/**
 * 연결된 공식몰 상품의 가격을 하루 한 번 읽는다(price-monitoring 크론이 다른 채널 수집과 나란히 부른다).
 * 같은 상품은 한 번만, 요청 사이는 3초 이상 띄운다. 어떤 실패도 최저가 점검으로 번지지 않게 여기서 센다.
 */
export async function checkOfficialMallPrices(
  deadlineAt: number,
  gapMs = REQUEST_GAP_MS,
): Promise<OfficialMallCheckSummary> {
  const summary: OfficialMallCheckSummary = { total: 0, saved: 0, failed: 0 };
  try {
    const targets = await channelPriceRecordRepository.findOfficialMallTargets(new Date());
    summary.total = targets.length;
    const dealsByUrl = new Map<string, string[]>();
    for (const { dealId, url } of targets) dealsByUrl.set(url, [...(dealsByUrl.get(url) ?? []), dealId]);

    let first = true;
    for (const [url, dealIds] of dealsByUrl) {
      if (Date.now() >= deadlineAt) {
        console.error("[price-monitor/official-mall] 점검 시간이 모자라 나머지를 읽지 못했습니다.");
        break;
      }
      if (!first) await new Promise((resolve) => setTimeout(resolve, gapMs));
      first = false;
      try {
        const product: OfficialMallProduct = await fetchOfficialMallProduct(url);
        for (const dealId of dealIds) {
          await channelPriceRecordRepository.saveOfficial(dealId, url, product);
          summary.saved += 1;
        }
      } catch (error) {
        console.error("[price-monitor/official-mall] 확인 실패:", url, error);
      }
    }
    summary.failed = summary.total - summary.saved;
  } catch (error) {
    console.error("[price-monitor/official-mall] 대상 조회 실패:", error);
    summary.failed = Math.max(1, summary.total - summary.saved);
  }
  return summary;
}
