"use client";
// 이 캠페인 구매 고객 중 우리 이전 캠페인에서도 산 사람 수 — 오너 화면 전용(셀러 화면 제외, 설계 §10).
// 「이전」 = 이 캠페인 시작일보다 먼저 끝난 캠페인. 개수만 보인다.
import { HelpTip } from "@/components/crm/help-tip";
import { useEffect, useState } from "react";

type Repurchase = { buyers: number; returningAll: number; returningSameSeller: number };

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

export function CampaignRepurchaseCard({ campaignId }: { campaignId: string }) {
  const [data, setData] = useState<Repurchase | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    fetch(`/api/campaigns/${campaignId}/buyer-repurchase`)
      .then(async (res) => {
        if (!res.ok) throw new Error("load failed");
        return (await res.json()) as Repurchase;
      })
      .then((json) => {
        if (!cancelled) setData(json);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [campaignId]);

  return (
    <div className="space-y-3">
      <div className="space-y-0.5">
        <div className="flex items-center gap-1">
          <h3 className="text-sm font-semibold text-foreground">재구매 고객</h3>
          <HelpTip
            label="재구매 고객"
            text="이 캠페인 구매 고객 중 우리가 앞서 진행한 캠페인에서도 산 사람입니다. 채널이 달라도 연락처·주소가 같으면 같은 사람으로 셉니다. 비율은 구매 고객 기준입니다."
            className="-my-1"
          />
        </div>
      </div>
      {failed && <p className="text-xs text-muted-foreground">재구매 정보를 불러오지 못했습니다.</p>}
      {data && data.buyers === 0 && (
        <p className="text-xs text-muted-foreground">고객 정보가 있는 주문이 아직 없습니다. 주문내역을 올리면 계산됩니다.</p>
      )}
      {data && data.buyers > 0 && (
        <dl className="grid grid-cols-3 gap-3">
          <div>
            <dt className="text-xs text-muted-foreground">구매 고객</dt>
            <dd className="text-base font-medium tabular-nums text-foreground">{data.buyers.toLocaleString("ko-KR")}명</dd>
          </div>
          {(
            [
              ["이전 캠페인 구매", data.returningAll],
              ["같은 셀러 캠페인 구매", data.returningSameSeller],
            ] as const
          ).map(([label, count]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-lg font-semibold tabular-nums text-foreground">
                {pct(count, data.buyers)}%
                <span className="ml-1 text-xs font-normal text-muted-foreground">{count.toLocaleString("ko-KR")}명</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
