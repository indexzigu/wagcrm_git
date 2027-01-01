"use client";

import { useEffect, useState } from "react";
import { toast } from "@/lib/toast";
import { ChevronLeft, ChevronRight, CircleDollarSign, Save, Target, CalendarRange, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { HelpTip } from "@/components/crm/help-tip";
import { parseAmount, remainingMonthlyTarget, splitRemainingEvenly, sumMonthlyTargets } from "@/lib/revenue-goal-split";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

type GoalResponse = {
  year: string;
  annualTarget: number | null;
  monthlyTargets: Array<number | null>;
  canEdit: boolean;
  schemaReady: boolean;
};

// 알림 크론 폐지(2026-07-24)로 남은 설정은 일정 커버리지 임계뿐이다.
type ReminderSettings = {
  scheduleThresholds: { idealDays: number; minDays: number; deadlineDays: number };
};

// 주문관리 화면 진입 시 자동 동기화 간격(시간). 판정 SSOT: src/lib/order-converter/order-auto-sync.ts
type OrderSyncSettings = { intervalHours: number; options: number[]; canEdit: boolean };

type ChannelFee = {
  id: string;
  channel: string;
  label: string;
  feeRate: number;
  paymentRate: number;
  notes: string | null;
};

const MIN_GOAL_YEAR = 2020;
const MAX_GOAL_YEAR = 2100;

function formatAmount(value: number | null) {
  return value === null ? "" : Math.round(value).toLocaleString("ko-KR");
}

/** 설정 칸이 들어올 자리 — 실제 입력 칸 높이(라벨 + 36px)에 맞춘다. */
function SettingFieldsSkeleton() {
  return (
    <div className="grid gap-3.5 sm:grid-cols-3" aria-hidden="true">
      {Array.from({ length: 3 }, (_, index) => (
        <Skeleton key={index} className="h-14 w-full" />
      ))}
    </div>
  );
}

export function OperationsSettingsClient() {
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [goals, setGoals] = useState<GoalResponse | null>(null);
  const [goalsLoadFailed, setGoalsLoadFailed] = useState(false);
  const [goalsReload, setGoalsReload] = useState(0);
  const [goalsDirty, setGoalsDirty] = useState(false);
  const [orderSync, setOrderSync] = useState<OrderSyncSettings | null>(null);
  const [orderSyncLoadFailed, setOrderSyncLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reminders, setReminders] = useState<ReminderSettings | null>(null);
  const [channels, setChannels] = useState<ChannelFee[]>([]);
  const [channelsState, setChannelsState] = useState<"loading" | "ready" | "failed">("loading");
  const [savingSection, setSavingSection] = useState<string | null>(null);

  // 해를 빨리 넘기면 먼저 보낸 요청이 늦게 도착할 수 있다 — 지난 해의 응답은 버린다(다른 해 칸에 저장되는 사고 방지).
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch(`/api/settings/revenue-goals?year=${year}`);
        if (!response.ok) throw new Error(`GET /api/settings/revenue-goals ${response.status}`);
        const loaded: GoalResponse = await response.json();
        if (!cancelled) setGoals(loaded);
      } catch (error) {
        if (cancelled) return;
        console.warn("[settings/revenue-goals] load failed:", error);
        setGoalsLoadFailed(true);
      }
    }
    setGoals(null);
    setGoalsDirty(false);
    setGoalsLoadFailed(false);
    void load();
    return () => {
      cancelled = true;
    };
  }, [year, goalsReload]);

  function editGoals(next: GoalResponse) {
    setGoals(next);
    setGoalsDirty(true);
  }

  function changeYear(delta: number) {
    setYear((current) => String(Number(current) + delta));
  }

  const remaining = goals ? remainingMonthlyTarget(goals.annualTarget, goals.monthlyTargets) : null;
  const split = goals ? splitRemainingEvenly(goals.annualTarget, goals.monthlyTargets) : null;
  const canSplit = split !== null;

  function fillRemaining() {
    if (!goals || !split) return;
    editGoals({ ...goals, monthlyTargets: split });
  }

  useEffect(() => {
    async function loadOperationsSettings() {
      const [reminderResponse, channelResponse, orderSyncResponse] = await Promise.all([
        fetch("/api/settings/reminders"),
        fetch("/api/settings/channel-fees"),
        fetch("/api/settings/order-sync"),
      ]);
      if (reminderResponse.ok) setReminders(await reminderResponse.json());
      if (channelResponse.ok) {
        // GET 은 Decimal 을 문자열로 내려보낸다 — 합산 표시와 저장(숫자 검증)이 숫자를 요구한다.
        const loaded: ChannelFee[] = (await channelResponse.json()).channels;
        setChannels(
          loaded.map((item) => ({ ...item, feeRate: Number(item.feeRate), paymentRate: Number(item.paymentRate) })),
        );
        setChannelsState("ready");
      } else {
        setChannelsState("failed");
      }
      if (orderSyncResponse.ok) setOrderSync(await orderSyncResponse.json());
      else setOrderSyncLoadFailed(true);
    }
    loadOperationsSettings().catch((error) => {
      // 못 받은 칸이 불러오는 모양으로 남지 않게 한다.
      console.warn("[settings] load failed:", error);
      setChannelsState((state) => (state === "loading" ? "failed" : state));
      setOrderSyncLoadFailed(true);
    });
  }, []);

  async function save() {
    if (!goals) return;
    setSaving(true);
    try {
      const response = await fetch("/api/settings/revenue-goals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(goals),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        toast.error(payload?.error ?? "매출 목표 저장에 실패했습니다.");
        return;
      }
      setGoalsDirty(false);
      toast.success("매출 목표를 저장했습니다.");
    } catch (error) {
      console.warn("[settings/revenue-goals] save failed:", error);
      toast.error("매출 목표 저장에 실패했습니다.");
    } finally {
      setSaving(false);
    }
  }

  async function saveReminders() {
    if (!reminders) return;
    setSavingSection("reminders");
    const response = await fetch("/api/settings/reminders", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(reminders),
    });
    setSavingSection(null);
    if (response.ok) {
      toast.success("일정 확보 기준일을 저장했습니다.");
    } else {
      toast.error("일정 확보 기준일 저장에 실패했습니다.");
    }
  }

  async function saveOrderSync() {
    if (!orderSync) return;
    setSavingSection("order-sync");
    try {
      const response = await fetch("/api/settings/order-sync", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intervalHours: orderSync.intervalHours }),
      });
      if (!response.ok) throw new Error(`PATCH /api/settings/order-sync ${response.status}`);
      toast.success("자동 동기화 간격을 저장했습니다.");
    } catch (error) {
      console.warn("[settings/order-sync] save failed:", error);
      toast.error("자동 동기화 간격 저장에 실패했습니다.");
    } finally {
      setSavingSection(null);
    }
  }

  async function saveChannel(channel: ChannelFee) {
    setSavingSection(channel.channel);
    const response = await fetch("/api/settings/channel-fees", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      // 저장 검증은 비고가 문자열이거나 없을 때만 통과한다 — null(비고 없음)은 보내지 않는다.
      body: JSON.stringify({
        channel: channel.channel,
        feeRate: channel.feeRate,
        paymentRate: channel.paymentRate,
        notes: channel.notes ?? undefined,
      }),
    });
    setSavingSection(null);
    if (response.ok) {
      toast.success(`${channel.label} 수수료를 저장했습니다.`);
    } else {
      toast.error("채널 수수료 저장에 실패했습니다.");
    }
  }

  return (
    <div className="space-y-6 max-w-5xl">
      <Card className="rounded-2xl border border-border bg-card shadow-soft-sm gap-0 overflow-hidden p-0">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-border py-3 px-6">
          <div className="flex items-center gap-2">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Target className="size-4 text-muted-foreground" aria-hidden="true" /> 매출 목표
            </CardTitle>
            <HelpTip label="매출 목표" text="캠페인별 목표가 아니라 사업 전체의 월·연 매출 목표입니다. 홈의 목표 달성률이 이 값을 씁니다." />
            <div
              className="ml-2 flex items-center gap-1"
              role="group"
              aria-label="목표 연도"
              title={goalsDirty ? "저장한 뒤 다른 해로 넘길 수 있습니다" : undefined}
            >
              <Button
                variant="ghost"
                size="icon"
                aria-label="이전 해"
                disabled={saving || goalsDirty || Number(year) <= MIN_GOAL_YEAR}
                onClick={() => changeYear(-1)}
              >
                <ChevronLeft aria-hidden="true" />
              </Button>
              <span className="w-16 text-center text-sm font-semibold tabular-nums text-foreground" aria-live="polite">
                {year}년
              </span>
              <Button
                variant="ghost"
                size="icon"
                aria-label="다음 해"
                disabled={saving || goalsDirty || Number(year) >= MAX_GOAL_YEAR}
                onClick={() => changeYear(1)}
              >
                <ChevronRight aria-hidden="true" />
              </Button>
            </div>
          </div>
          {goals?.canEdit ? (
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={fillRemaining} disabled={saving || !canSplit}>
                남은 금액 고르게 나누기
              </Button>
              <Button onClick={save} disabled={saving || !goals.schemaReady}>
                <Save aria-hidden="true" />
                {saving ? "저장 중..." : "목표 저장"}
              </Button>
            </div>
          ) : goals ? (
            <span className="text-xs text-muted-foreground">관리자만 수정</span>
          ) : null}
        </CardHeader>
        <CardContent className="space-y-4 p-6">
          {goalsLoadFailed ? (
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              매출 목표를 불러오지 못했습니다.
              <Button variant="outline" size="sm" onClick={() => setGoalsReload((n) => n + 1)}>
                다시 불러오기
              </Button>
            </div>
          ) : !goals ? (
            <div className="space-y-4" aria-hidden="true">
              <Skeleton className="h-8 w-72" />
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                {Array.from({ length: 12 }, (_, index) => (
                  <Skeleton key={index} className="h-[52px] w-full" />
                ))}
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-muted-foreground">
                <label className="flex items-center gap-2">
                  <span className="font-semibold">연간 목표</span>
                  <Input
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="미정"
                    disabled={saving || !goals.canEdit}
                    value={formatAmount(goals.annualTarget)}
                    onChange={(event) => editGoals({ ...goals, annualTarget: parseAmount(event.target.value) })}
                    className="w-40 text-right tabular-nums text-foreground"
                  />
                </label>
                <span>
                  월 합계{" "}
                  <b className="font-semibold tabular-nums text-foreground">
                    {sumMonthlyTargets(goals.monthlyTargets).toLocaleString("ko-KR")}
                  </b>
                </span>
                {remaining !== null ? (
                  <span>
                    {remaining < 0 ? "넘친 금액" : "남은 금액"}{" "}
                    <b
                      className={`font-semibold tabular-nums ${remaining < 0 ? "text-status-caution-text" : "text-foreground"}`}
                    >
                      {Math.abs(remaining).toLocaleString("ko-KR")}
                    </b>
                  </span>
                ) : null}
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                {goals.monthlyTargets.map((value, index) => (
                  <label key={index} className="space-y-1">
                    <span className="text-[11px] font-semibold text-muted-foreground">{index + 1}월</span>
                    <Input
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="미정"
                      disabled={saving || !goals.canEdit}
                      value={formatAmount(value)}
                      onChange={(event) => {
                        const monthlyTargets = [...goals.monthlyTargets];
                        monthlyTargets[index] = parseAmount(event.target.value);
                        editGoals({ ...goals, monthlyTargets });
                      }}
                      className="text-right tabular-nums"
                    />
                  </label>
                ))}
              </div>
              {!goals.schemaReady ? (
                <p className="rounded-lg bg-status-urgent-bg px-3 py-2 text-xs text-status-urgent-text">
                  지금은 목표를 저장할 수 없습니다. 서버 업데이트가 끝난 뒤 다시 열어 주세요.
                </p>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>

      <Card className="rounded-2xl border border-border bg-card shadow-soft-sm gap-0 overflow-hidden p-0">
        <CardHeader className="border-b border-border py-3.5 px-6">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <CalendarRange className="size-4 text-muted-foreground" /> 일정 확보 기준일
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5 p-6">
          {!reminders ? <SettingFieldsSkeleton /> : (
            <>
              <div>
                <p className="text-xs font-semibold text-slate-800">대시보드 일정 커버리지 기준</p>
                <p className="text-[11px] text-muted-foreground">공구 시작일 기준으로 역산하여 브리핑 카드의 긴급도를 판단합니다.</p>
              </div>
              <div className="grid gap-3.5 sm:grid-cols-3 pt-2 border-t border-slate-100">
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-muted-foreground">이상적 확보 기한 (일 전)</span>
                  <Input 
                    type="number" 
                    min="1" 
                    value={reminders.scheduleThresholds.idealDays} 
                    onChange={(e) => setReminders({ ...reminders, scheduleThresholds: { ...reminders.scheduleThresholds, idealDays: Number(e.target.value) } })} 
                    className="border-slate-200 focus-visible:ring-focus-ring h-9"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-muted-foreground">최소 확정 기한 (일 전)</span>
                  <Input 
                    type="number" 
                    min="1" 
                    value={reminders.scheduleThresholds.minDays} 
                    onChange={(e) => setReminders({ ...reminders, scheduleThresholds: { ...reminders.scheduleThresholds, minDays: Number(e.target.value) } })} 
                    className="border-slate-200 focus-visible:ring-focus-ring h-9"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-muted-foreground">최후 마지노선 (일 전)</span>
                  <Input 
                    type="number" 
                    min="1" 
                    value={reminders.scheduleThresholds.deadlineDays} 
                    onChange={(e) => setReminders({ ...reminders, scheduleThresholds: { ...reminders.scheduleThresholds, deadlineDays: Number(e.target.value) } })} 
                    className="border-slate-200 focus-visible:ring-focus-ring h-9"
                  />
                </label>
              </div>
              <div className="flex justify-end border-t border-slate-100 pt-5">
                <Button 
                  variant="outline" 
                  onClick={saveReminders} 
                  disabled={savingSection === "reminders"}
                  className="h-9 px-4 rounded-lg text-xs hover:bg-slate-50"
                >
                  <Save className="mr-1.5 size-3.5" />
                  설정 저장
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card className="rounded-2xl border border-border bg-card shadow-soft-sm gap-0 overflow-hidden p-0">
        <CardHeader className="border-b border-border py-3.5 px-6">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <CircleDollarSign className="size-4 text-muted-foreground" /> 채널 수수료
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2 p-6">
          {channelsState === "loading" ? (
            <>
              <Skeleton className="h-56 w-full rounded-xl" />
              <Skeleton className="h-56 w-full rounded-xl" />
            </>
          ) : channelsState === "failed" ? (
            <p className="text-xs text-muted-foreground">채널 수수료를 불러오지 못했습니다. 페이지를 새로고침해 주세요.</p>
          ) : channels.length === 0 ? (
            <p className="text-xs text-muted-foreground">등록된 채널이 없습니다</p>
          ) : null}
          {channels.map((channel) => (
            // 채널 카드마다 같은 라벨(스토어 수수료…)이 반복되므로 카드를 채널명 그룹으로 묶고
            // 각 라벨을 htmlFor 로 입력칸에 잇는다 — 화면낭독기가 「채널명 … 스토어 수수료」로 구분해 읽는다.
            <div
              key={channel.channel}
              role="group"
              aria-labelledby={`channel-fee-${channel.channel}-title`}
              className="space-y-3.5 rounded-xl border border-border bg-card p-4 shadow-soft-sm hover:bg-muted/60 transition-colors"
            >
              <div className="flex items-center justify-between">
                <p id={`channel-fee-${channel.channel}-title`} className="text-xs font-bold text-slate-800">{channel.label}</p>
                <div className="text-right">
                  <p className="text-sm font-bold text-slate-900">{(channel.feeRate + channel.paymentRate).toFixed(2)}%</p>
                  <p className="text-[10px] text-muted-foreground">합산 수수료</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor={`channel-fee-${channel.channel}-feeRate`} className="text-[10px] font-semibold text-muted-foreground">스토어 수수료 (%)</label>
                  <Input
                    id={`channel-fee-${channel.channel}-feeRate`}
                    type="number"
                    min="0"
                    step="0.01"
                    value={channel.feeRate}
                    onChange={(event) => setChannels((current) => current.map((item) => item.channel === channel.channel ? { ...item, feeRate: Number(event.target.value) } : item))}
                    className="border-slate-200 focus-visible:ring-focus-ring h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor={`channel-fee-${channel.channel}-paymentRate`} className="text-[10px] font-semibold text-muted-foreground">결제 수수료 (%)</label>
                  <Input
                    id={`channel-fee-${channel.channel}-paymentRate`}
                    type="number"
                    min="0"
                    step="0.01"
                    value={channel.paymentRate}
                    onChange={(event) => setChannels((current) => current.map((item) => item.channel === channel.channel ? { ...item, paymentRate: Number(event.target.value) } : item))}
                    className="border-slate-200 focus-visible:ring-focus-ring h-8 text-xs"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label htmlFor={`channel-fee-${channel.channel}-notes`} className="text-[10px] font-semibold text-muted-foreground">비고</label>
                <Input
                  id={`channel-fee-${channel.channel}-notes`}
                  value={channel.notes ?? ""}
                  onChange={(event) => setChannels((current) => current.map((item) => item.channel === channel.channel ? { ...item, notes: event.target.value } : item))}
                  placeholder="메모"
                  className="border-slate-200 focus-visible:ring-focus-ring h-8 text-xs"
                />
              </div>
              <div className="flex justify-end pt-1">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => saveChannel(channel)}
                  disabled={savingSection === channel.channel}
                  className="h-8 px-3.5 rounded-lg text-[11px] hover:bg-slate-50"
                >
                  <Save className="mr-1 size-3" />
                  저장
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="rounded-2xl border border-border bg-card shadow-soft-sm gap-0 overflow-hidden p-0">
        <CardHeader className="border-b border-border py-3.5 px-6">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <RefreshCw className="size-4 text-muted-foreground" /> 주문 자동 동기화
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5 p-6">
          {orderSyncLoadFailed ? (
            <p className="text-xs text-muted-foreground">설정을 불러오지 못했습니다. 페이지를 새로고침해 주세요.</p>
          ) : !orderSync ? (
            <SettingFieldsSkeleton />
          ) : (
            <>
              <div>
                <p className="text-xs font-semibold text-slate-800">주문관리 화면을 열 때 자동으로 불러오는 간격</p>
                <p className="text-[11px] text-muted-foreground">
                  마지막 동기화가 이 간격보다 오래됐을 때만 네이버 주문을 자동으로 불러옵니다. 셀러 포털 화면도 같은 간격을 따릅니다. 그 사이에는 주문관리 화면의 새로고침 버튼으로 바로 불러올 수 있습니다. 배송중 주문의 배송완료 확인은 이 간격과 별도로 3시간에 한 번까지 합니다.
                </p>
              </div>
              <div className="space-y-2 border-t border-slate-100 pt-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    size="sm"
                    aria-label="자동 동기화 간격"
                    disabled={!orderSync.canEdit}
                    value={String(orderSync.intervalHours)}
                    onValueChange={(value) => {
                      if (!value) return;
                      setOrderSync({ ...orderSync, intervalHours: Number(value) });
                    }}
                  >
                    {orderSync.options.map((hours) => (
                      <ToggleGroupItem key={hours} value={String(hours)} className="h-9 px-4 text-xs">
                        {hours}시간
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                  {orderSync.canEdit ? (
                    <Button
                      variant="outline"
                      onClick={saveOrderSync}
                      disabled={savingSection === "order-sync"}
                      className="h-9 px-4 rounded-lg text-xs hover:bg-slate-50"
                    >
                      <Save className="mr-1.5 size-3.5" />
                      설정 저장
                    </Button>
                  ) : null}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {orderSync.canEdit
                    ? "간격이 짧을수록 최신 상태에 가깝지만 네이버 호출이 늘어납니다."
                    : "간격 변경은 관리자만 가능합니다."}
                </p>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
