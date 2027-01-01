"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCwIcon, ShieldCheckIcon } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { HelpTip } from "./help-tip";
import { StatusDot, type StatusTone } from "./status-dot";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type {
  ReadinessAudit,
  ReadinessLevel,
} from "@/lib/offer/launch-readiness";
import { displayLabel } from "@/lib/display-label";

/**
 * 캠페인 상세 "오픈 준비" 섹션 (C2 M4b).
 *
 * 흩어져 있던 자동 판정(오퍼 진단 · 주문관리 등록 · 채널 지정)을 한 자리에
 * 모아 SHIP/FIX/BLOCK 을 보여준다. **새 체크박스를 만들지 않는다** — 오너가
 * 체크리스트 배지를 실측 근거로 기각했기 때문이다(`campaign-setup.ts`).
 *
 * 판정 축이 둘이라는 걸 화면에서도 지킨다:
 * - **BLOCK = 사고 축**(법령·계정 리스크) — 강한 색으로 세운다.
 * - **FIX = 성과 축** — 열려도 사고는 아니지만 안 팔린다.
 * 이 구분이 흐려지면 운영자가 BLOCK 을 무시하는 법부터 배운다.
 *
 * ⛔ 오픈을 막는 UI 를 두지 않는다(스펙 §2 — 자동 차단 아님). 판정을 보여주는
 * 것까지가 이 섹션의 일이고, 열지 말지는 운영자가 정한다.
 */

type ReadinessResponse = ReadinessAudit & {
  campaignId: string;
  /** 고칠 화면(판매 조건)으로 바로 가는 링크용. 옛 응답에는 없다. */
  dealId?: string;
  dealName: string | null;
  requiredDisclosureCount: number;
  /** 카테고리 미지정이라 판정에서 빠진 카테고리 규칙 수 — 0 이 아니면 화면이 밝힌다. */
  skippedCategoryRuleCount?: number;
  /**
   * 표현 게이트가 **무엇을 근거로** 판정했는가. `NO_ASSET_DRAFT` 면 검사할 본문이
   * 없어 표현 축이 아예 돌지 않은 것이다 — 이 값을 화면이 버리면 운영자는 항목이
   * 없는 것을 "통과"로 읽는다(미검사와 무결점은 화면에서 구분되지 않는다).
   */
  claimGateSource?: "ASSET_DRAFT" | "NO_ASSET_DRAFT";
  /**
   * 브랜드용 자료의 검사 여부 — 셀러용과 **따로** 받는다(오너 결정 2026-08-02:
   * 브랜드용도 판정에 포함). 한 값으로 합치면 "둘 중 하나만 검사됨"이 "검사됨"으로
   * 뭉개져 위 규약(부재가 통과처럼 읽히면 안 된다)이 그대로 깨진다.
   */
  brandClaimGateSource?: "ASSET_DRAFT" | "NO_ASSET_DRAFT";
};

const LEVEL_META: Record<
  ReadinessLevel,
  { label: string; hint: string; badge: string }
> = {
  // 낱말 기준(2026-10-08, 설계 정본 docs/private/specs/2026-10-08-status-wording-proposal.md A11):
  // 준비됨은 오너가 기다리는 답이라 비우지 않되 무채색이다(정상은 색을 받지 않는다, P8 §2).
  // 「차단」이 아니라 「위반」인 이유 — CRM 이 실제로 막지 않는다. 풀이는 옆의 hint 가 이미 보인다.
  SHIP: {
    label: "준비됨",
    hint: "걸리는 항목이 없습니다",
    badge: "bg-slate-100 text-slate-700",
  },
  FIX: {
    label: "보완",
    hint: "열 수는 있지만 성과를 깎는 항목이 있습니다",
    badge: "bg-status-caution-bg text-status-caution-text",
  },
  BLOCK: {
    label: "위반",
    hint: "법령·계정 리스크가 있는 항목입니다",
    badge: "bg-status-urgent-bg text-status-urgent-text",
  },
};

const SOURCE_LABEL: Record<string, string> = {
  CLAIMS: "표현",
  OFFER: "오퍼",
  SETUP: "세팅",
  PRICE: "가격",
};

type ReadinessRow = {
  key: string;
  label: string;
  tone: StatusTone;
  status: string;
  text: string;
  help: string;
  action?: { label: string; href: string };
};

/**
 * 화면에 그릴 줄 — 걸린 항목(위반 먼저) 아래에 **아직 검사하지 않은 축**을 잇는다.
 *
 * ⚠️ 검사하지 않은 축을 빼지 말 것 — 줄이 없으면 운영자는 「통과」로 읽는다(미검사와 무결점은
 * 화면에서 구분되지 않는다, #174 와 같은 규약). 판정이 아니라 판정의 범위라 무채색이고 맨 아래다.
 */
function buildRows(data: ReadinessResponse): ReadinessRow[] {
  const dealHref = (section: string) =>
    data.dealId ? `/deals?dealId=${encodeURIComponent(data.dealId)}&section=${section}` : null;
  const action = (label: string, section: string) => {
    const href = dealHref(section);
    return href ? { label, href } : undefined;
  };
  const ACTIONS: Record<string, ReadinessRow["action"]> = {
    OFFER: action("진단 보기", "offer"),
    CLAIMS: action("자료 보기", "assets"),
  };

  // BLOCK 이 위로 — 사고 축을 성과 축 아래에 묻지 않는다.
  const rows: ReadinessRow[] = [...data.items]
    .sort((a, b) => (a.level === b.level ? 0 : a.level === "BLOCK" ? -1 : 1))
    .map((item, index) => ({
      key: `${item.source}-${index}`,
      label: displayLabel(SOURCE_LABEL, item.source),
      tone: item.level === "BLOCK" ? "urgent" : "caution",
      status: item.level === "BLOCK" ? "위반" : "보완",
      text: item.message,
      help: item.fix,
      action: item.message.startsWith("주문관리")
        ? { label: "등록하기", href: "/order-converter" }
        : ACTIONS[item.source],
    }));

  if (data.claimGateSource === "NO_ASSET_DRAFT") {
    rows.push({
      key: "seller-draft",
      label: "셀러 자료",
      tone: "neutral",
      status: "미검사",
      text: "보낸 자료 없음",
      help: "셀러에게 보낸 자료가 없어 금지 표현과 고지 누락을 아직 검사하지 못했습니다. 콘텐츠 가이드를 만들어 보내면 함께 검사합니다.",
      action: action("가이드 만들기", "assets"),
    });
    rows.push({
      key: "disclosure",
      label: "필수 고지",
      tone: "neutral",
      status: data.requiredDisclosureCount > 0 ? "미검사" : "미등록",
      text: data.requiredDisclosureCount > 0 ? `${data.requiredDisclosureCount}건 등록됨` : "등록된 문구 없음",
      help:
        data.requiredDisclosureCount > 0
          ? "자료 본문에 실제로 들어갔는지는 셀러에게 자료를 보낸 뒤에 확인됩니다."
          : "꼭 알려야 할 문구를 판매 조건의 표현 관리에 등록하면 자료에 빠졌는지 검사합니다.",
      action: action(data.requiredDisclosureCount > 0 ? "문구 보기" : "등록하기", "claims"),
    });
  }
  if (data.brandClaimGateSource === "NO_ASSET_DRAFT") {
    rows.push({
      key: "brand-draft",
      label: "브랜드 자료",
      tone: "neutral",
      status: "미검사",
      text: "보낸 자료 없음",
      help: "브랜드에 보낸 자료가 없어 아직 검사하지 못했습니다. 브랜드용 가이드도 소비자에게 닿으므로 보내면 함께 검사합니다.",
      action: action("가이드 만들기", "assets"),
    });
  }
  if ((data.skippedCategoryRuleCount ?? 0) > 0) {
    rows.push({
      key: "category-rules",
      label: "카테고리",
      tone: "neutral",
      status: "미검사",
      text: `규칙 ${data.skippedCategoryRuleCount}개 제외`,
      help: "판매 조건에 카테고리가 없어 그 카테고리에만 적용되는 표현 규칙을 검사하지 않았습니다.",
      action: action("카테고리 지정", "claims"),
    });
  }
  return rows;
}

function isReadinessResponse(body: unknown): body is ReadinessResponse {
  if (typeof body !== "object" || body === null) return false;
  const candidate = body as { items?: unknown; level?: unknown };
  return Array.isArray(candidate.items) && typeof candidate.level === "string";
}

export function CampaignLaunchReadinessSection({
  campaignId,
}: {
  campaignId: string;
}) {
  const [data, setData] = useState<ReadinessResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/launch-readiness`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "오픈 준비 상태를 불러오지 못했습니다");
      }
      // 응답 형태를 믿지 않는다 — items 가 없는 페이로드에 렌더가 죽으면
      // 캠페인 패널 전체가 함께 죽는다(딜 패널에서 실제로 밟은 회귀).
      const body: unknown = await res.json();
      if (!isReadinessResponse(body)) {
        throw new Error("오픈 준비 응답 형식이 올바르지 않습니다");
      }
      setData(body);
      setError(null);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "오픈 준비 상태를 불러오지 못했습니다",
      );
    } finally {
      setLoading(false);
    }
  }, [campaignId]);

  useEffect(() => {
    void load();
  }, [load]);

  const meta = data ? (LEVEL_META[data.level] ?? LEVEL_META.FIX) : null;
  const rows = data ? buildRows(data) : [];

  return (
    <div className="space-y-2 rounded-2xl border border-border bg-card p-4 shadow-soft-sm">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2" aria-live="polite">
          <h3 className="flex items-center text-sm font-semibold text-foreground">
            <ShieldCheckIcon className="mr-2 size-4 text-muted-foreground" aria-hidden="true" />
            오픈 준비
          </h3>
          {data && meta ? (
            <>
              <span className={cn("rounded px-2 py-0.5 text-xs font-semibold", meta.badge)}>{meta.label}</span>
              <HelpTip label="오픈 준비" text={`${meta.hint}. 이미 기록된 판정만 모았고, 따로 체크할 것은 없습니다.`} />
              {data.daysUntilStart !== null && (
                <span className="text-xs text-muted-foreground">
                  {data.daysUntilStart >= 0
                    ? `판매 시작 ${data.daysUntilStart}일 전`
                    : `판매 시작 ${Math.abs(data.daysUntilStart)}일 지남`}
                </span>
              )}
            </>
          ) : null}
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => void load()}
          disabled={loading}
          aria-label="오픈 준비 다시 확인"
        >
          <RefreshCwIcon className={cn("size-4", loading && "animate-spin motion-reduce:animate-none")} />
        </Button>
      </div>

      {error && (
        <p className="rounded-md bg-status-urgent-bg px-3 py-2 text-xs text-status-urgent-text">{error}</p>
      )}

      {loading && !data && (
        <div className="space-y-2" aria-hidden="true">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      )}

      {rows.length > 0 && (
        <ul className="divide-y divide-border">
          {rows.map((row) => (
            <li
              key={row.key}
              className="grid min-h-10 grid-cols-[72px_60px_minmax(0,1fr)_auto] items-center gap-2 py-1 text-xs"
            >
              <span className="truncate font-medium text-foreground">{row.label}</span>
              <StatusDot tone={row.tone} label={row.status} />
              <span className="flex min-w-0 items-center gap-0.5 text-muted-foreground">
                <span className="truncate" title={row.text}>
                  {row.text}
                </span>
                <HelpTip label={row.label} text={row.help} />
              </span>
              {row.action ? (
                <Link
                  href={row.action.href}
                  aria-label={`${row.label} ${row.action.label}`}
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }), "w-24")}
                >
                  {row.action.label}
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
