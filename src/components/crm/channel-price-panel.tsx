"use client";

import { HelpTip } from "@/components/crm/help-tip";
import { AdminOnly } from "@/components/crm/admin-only";
import { useId, useState, type FormEvent } from "react";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusDot } from "./status-dot";
import { displayLabel } from "@/lib/display-label";
import { formatCurrency } from "@/lib/format";
import { toast } from "@/lib/toast";
import {
  SALES_CHANNELS,
  SALES_CHANNEL_LABEL,
  channelPriceFreshDays,
  compareChannelPrice,
  isFreshChannelPrice,
  type ChannelPriceRecordView,
} from "@/lib/price-monitor/channel-prices";

const INPUT_CLASS =
  "h-8 w-full rounded-md border bg-white shadow-well px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring";
const LABEL_CLASS = "mb-1 block text-xs font-medium text-slate-700";

const EMPTY_FORM = { mall: "", price: "", shippingFee: "", url: "" };

/** 「12,900원」처럼 적어도 숫자로 읽는다. 비면 null, 숫자가 아니면 NaN. */
function toWon(value: string): number | null {
  const text = value.replace(/[,\s원]/g, "");
  if (!text) return null;
  return /^\d+$/.test(text) ? Number(text) : Number.NaN;
}

async function send(url: string, method: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? `저장하지 못했습니다. (HTTP ${res.status})`);
  return data ?? {};
}

/** 접힌 품목 줄에 보이는 한 줄 — 최근에 본 채널 수와 우리보다 싼 곳 수. */
export function ChannelPriceSummary({
  records,
  ourTotalPrice,
}: {
  records: readonly ChannelPriceRecordView[];
  ourTotalPrice: number;
}) {
  const fresh = records.filter((record) => isFreshChannelPrice(record));
  if (fresh.length === 0) return null;
  const cheaper = fresh.filter((record) => compareChannelPrice(record, ourTotalPrice) === "VIOLATED").length;
  return (
    <div className="mt-0.5 text-[11px] text-slate-500">
      채널 가격 {fresh.length}곳 확인
      {cheaper > 0 && <span className="font-semibold text-status-urgent-text"> · 우리보다 싼 곳 {cheaper}곳</span>}
    </div>
  );
}

function CompareCell({ record, ourTotalPrice }: { record: ChannelPriceRecordView; ourTotalPrice: number }) {
  if (!isFreshChannelPrice(record)) {
    return (
      <StatusDot
        tone="neutral"
        label="재확인"
        hint={`본 지 ${channelPriceFreshDays(record.source)}일이 지나 지금 가격과 다를 수 있어 비교하지 않습니다.`}
      />
    );
  }
  const verdict = compareChannelPrice(record, ourTotalPrice);
  const gap = Math.abs(ourTotalPrice - record.price - (record.shippingFee ?? 0));
  if (verdict === "VIOLATED") {
    return <StatusDot tone="urgent" label="위반" hint={`우리 판매가보다 ${formatCurrency(gap)}원 쌉니다.`} />;
  }
  if (verdict === "TIE") return <StatusDot tone="caution" label="동가" hint="우리 판매가와 ±1% 이내입니다." />;
  if (verdict === "REVIEW") {
    return <StatusDot tone="caution" label="검토" hint="배송비를 몰라 우리보다 싼지 정할 수 없습니다." />;
  }
  return <span className="text-xs text-slate-500">—</span>;
}

export function ChannelPricePanel({
  dealId,
  searchQuery,
  ourTotalPrice,
  records,
  officialMallUrl,
  isLoading,
  hasLoadError,
  onChanged,
}: {
  dealId: string;
  searchQuery: string;
  ourTotalPrice: number;
  records: readonly ChannelPriceRecordView[];
  officialMallUrl: string | null;
  isLoading: boolean;
  hasLoadError: boolean;
  onChanged: () => Promise<void>;
}) {
  const id = useId();
  const [channel, setChannel] = useState("");
  const [form, setForm] = useState(EMPTY_FORM);
  const [mallUrl, setMallUrl] = useState("");
  const [isBusy, setIsBusy] = useState(false);

  const run = async (action: () => Promise<void>) => {
    setIsBusy(true);
    try {
      await action();
      await onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "저장하지 못했습니다.");
    } finally {
      setIsBusy(false);
    }
  };

  const savePrice = (event: FormEvent) => {
    event.preventDefault();
    const price = toWon(form.price);
    const shippingFee = toWon(form.shippingFee);
    // NaN 은 JSON 에서 null 이 되어 「배송비 모름」으로 저장되므로 여기서 막는다.
    if (Number.isNaN(shippingFee)) {
      toast.error("배송비를 숫자로 적어 주세요.");
      return;
    }
    void run(async () => {
      await send("/api/price-monitoring/channel-prices", "POST", {
        dealId, channel, mall: form.mall, price, shippingFee, url: form.url,
      });
      setForm(EMPTY_FORM);
    });
  };

  const linkMall = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const { product } = (await send("/api/price-monitoring/official-mall", "PUT", { dealId, url: mallUrl })) as {
        product: { name: string; price: number };
      };
      setMallUrl("");
      // 다른 상품을 연결하지 않았는지 바로 알 수 있게 읽은 상품명을 보인다.
      toast.success("공식몰 상품을 연결했습니다.", { description: `${product.name} · ${formatCurrency(product.price)}원` });
    });
  };

  const setField = (key: keyof typeof EMPTY_FORM) => (event: { target: { value: string } }) =>
    setForm((prev) => ({ ...prev, [key]: event.target.value }));

  return (
    <section aria-labelledby={`${id}-title`} className="mt-4 border-t pt-3">
      <div className="flex items-center gap-1">
        <h5 id={`${id}-title`} className="text-sm font-semibold text-slate-800">채널별 판매 가격</h5>
        <HelpTip
          label="채널별 판매 가격"
          text="채널 이름을 누르면 이 상품을 검색한 화면이 새 창으로 열립니다. 우리와 같은 구성(수량)의 가격을 보고 적어 주세요."
          className="-my-1"
        />
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {SALES_CHANNELS.map((item) =>
          item.searchUrl ? (
            <Button key={item.key} asChild size="sm" variant="outline" className="h-8 px-3.5 text-xs">
              <a
                href={item.searchUrl(searchQuery)}
                target="_blank"
                rel="noreferrer"
                aria-label={`${item.label}에서 검색 (새 창)`}
                onClick={() => setChannel(item.key)}
              >
                {item.label}
                <ExternalLink className="size-3 text-slate-500" aria-hidden="true" />
              </a>
            </Button>
          ) : null,
        )}
      </div>

      <form onSubmit={savePrice} className="mt-3 grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_1.2fr_1fr_1fr_1.6fr_auto]">
        {/* 저장이 끝나면 칸을 비우므로, 저장 중에 다음 가격을 적다 지워지지 않게 잠근다. */}
        <fieldset disabled={isBusy} className="contents">
        <div>
          <label htmlFor={`${id}-channel`} className={LABEL_CLASS}>채널</label>
          <select id={`${id}-channel`} required value={channel} onChange={(e) => setChannel(e.target.value)} className={INPUT_CLASS}>
            <option value="" disabled>채널 선택</option>
            {SALES_CHANNELS.map((item) => (
              <option key={item.key} value={item.key}>{item.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-mall`} className={LABEL_CLASS}>판매처 (선택)</label>
          <input id={`${id}-mall`} value={form.mall} onChange={setField("mall")} maxLength={100} className={INPUT_CLASS} />
        </div>
        <div>
          <label htmlFor={`${id}-price`} className={LABEL_CLASS}>상품가</label>
          <input id={`${id}-price`} required inputMode="numeric" value={form.price} onChange={setField("price")} className={INPUT_CLASS} />
        </div>
        <div>
          <label htmlFor={`${id}-shipping`} className={LABEL_CLASS}>배송비 (선택)</label>
          <input
            id={`${id}-shipping`}
            inputMode="numeric"
            placeholder="무료는 0"
            value={form.shippingFee}
            onChange={setField("shippingFee")}
            className={INPUT_CLASS}
          />
        </div>
        <div>
          <label htmlFor={`${id}-url`} className={LABEL_CLASS}>상품 주소 (선택)</label>
          <input id={`${id}-url`} type="url" value={form.url} onChange={setField("url")} className={INPUT_CLASS} />
        </div>
        <Button type="submit" size="sm" className="h-8 px-3.5 text-xs">가격 저장</Button>
        </fieldset>
      </form>

      {hasLoadError && records.length > 0 && (
        <p role="status" className="mt-3 text-xs text-status-caution-text">
          최신 목록을 불러오지 못해 이전 목록이 보입니다. 창을 닫았다가 다시 열어 주세요.
        </p>
      )}
      <div className="mt-3 overflow-x-auto rounded-lg border bg-white">
        <table className="w-full text-xs text-slate-700">
          <thead>
            <tr className="border-b">
              <th scope="col" className="px-2 py-2 text-left font-semibold">채널</th>
              <th scope="col" className="px-2 py-2 text-left font-semibold">판매처</th>
              <th scope="col" className="px-2 py-2 text-right font-semibold">상품가</th>
              <th scope="col" className="px-2 py-2 text-right font-semibold">배송비</th>
              <th scope="col" className="px-2 py-2 text-right font-semibold">최종가</th>
              <th scope="col" className="px-2 py-2 text-left font-semibold">우리와 비교</th>
              <th scope="col" className="px-2 py-2 text-left font-semibold">확인한 날</th>
              <th scope="col" className="px-2 py-2"><span className="sr-only">지우기</span></th>
            </tr>
          </thead>
          <tbody>
            {records.map((record) => {
              const label = displayLabel(SALES_CHANNEL_LABEL, record.channel);
              const isAuto = record.source === "OFFICIAL";
              return (
                <tr key={record.id} className="border-b last:border-0">
                  <td className="px-2 py-2">
                    {record.url ? (
                      <a href={record.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                        {label}
                        <ExternalLink className="size-3 text-slate-500" aria-hidden="true" />
                      </a>
                    ) : label}
                  </td>
                  <td className="max-w-[160px] truncate px-2 py-2" title={record.mall ?? undefined}>{record.mall ?? "—"}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{formatCurrency(record.price)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">
                    {record.shippingFee === null ? "모름" : record.shippingFee === 0 ? "무료" : formatCurrency(record.shippingFee)}
                  </td>
                  <td className="px-2 py-2 text-right font-semibold tabular-nums">
                    {record.shippingFee === null ? "—" : formatCurrency(record.price + record.shippingFee)}
                  </td>
                  <td className="px-2 py-2"><CompareCell record={record} ourTotalPrice={ourTotalPrice} /></td>
                  <td className="whitespace-nowrap px-2 py-2">
                    {new Date(record.observedAt).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric" })}
                    {isAuto && <span className="text-slate-500"> 자동</span>}
                  </td>
                  <td className="px-2 py-1 text-right">
                    {!isAuto && (
                      <AdminOnly>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          disabled={isBusy}
                          aria-label={`${[label, record.mall].filter(Boolean).join(" ")} 가격 지우기`}
                          onClick={() => void run(async () => {
                            await send("/api/price-monitoring/channel-prices", "DELETE", { dealId, id: record.id });
                          })}
                          className="h-6 text-xs text-slate-600"
                        >
                          지우기
                        </Button>
                      </AdminOnly>
                    )}
                  </td>
                </tr>
              );
            })}
            {records.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-4 text-center text-slate-500">
                  {isLoading
                    ? "불러오는 중..."
                    : hasLoadError
                      ? "적어 둔 가격을 불러오지 못했습니다. 창을 닫았다가 다시 열어 주세요."
                      : "아직 적은 가격이 없습니다."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {officialMallUrl ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span>
            뉴트리원 공식몰{" "}
            <a href={officialMallUrl} target="_blank" rel="noreferrer" className="underline">연결한 상품</a>
            가격을 매일 자동으로 확인합니다.
            <HelpTip
              label="뉴트리원 공식몰 자동 확인"
              text="판매 기간과 앞뒤 7일 동안 일반 판매가를 확인합니다. 회원 혜택가는 넣지 않습니다."
              className="-my-1 align-middle"
            />
          </span>
          <AdminOnly>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={isBusy}
              onClick={() => void run(async () => {
                await send("/api/price-monitoring/official-mall", "DELETE", { dealId });
              })}
              className="h-6 text-xs text-slate-600"
            >
              연결 해제
            </Button>
          </AdminOnly>
        </div>
      ) : (
        <form onSubmit={linkMall} className="mt-3 flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <label htmlFor={`${id}-official`} className={LABEL_CLASS}>뉴트리원 공식몰 상품 주소 (선택)</label>
            <input
              id={`${id}-official`}
              type="url"
              required
              value={mallUrl}
              onChange={(e) => setMallUrl(e.target.value)}
              placeholder="https://www.nutrione.co.kr/item/dtl/상품번호"
              className={INPUT_CLASS}
            />
          </div>
          <Button type="submit" size="sm" variant="secondary" disabled={isBusy} className="h-8 px-3.5 text-xs">
            자동 확인 연결
          </Button>
        </form>
      )}
    </section>
  );
}
