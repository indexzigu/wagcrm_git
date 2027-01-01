"use client";

import { FormDialogActions } from "./form-dialog-frame";
import { useState, useCallback, useEffect, useId } from "react";

import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { HelpTip } from "@/components/crm/help-tip";
import { SNS_TYPES } from "@/lib/validations/seller";
import { validateSellerCreation } from "@/lib/validations/partner-seller";
import { canCollectChannelInfo, parseSellerChannelInput } from "@/lib/channel-url";
import { cn } from "@/lib/utils";
import { type SnsType, snsTypeLabels, acquisitionChannelLabels, type SellerSummary } from "@/lib/crm-types";
import { withMutationFeedback } from "@/lib/use-mutation-feedback";

// --- Types ---

export type SellerCreationFormProps = {
  onSuccess?: () => void;
  onCancel?: () => void;
  onCreated?: (seller: SellerSummary) => void;
};

type CreateFormState = {
  channelUrl: string;
  name: string;
  alias: string;
  snsType: SnsType | "";
  snsHandle: string;
  // F6 outcome 적립: 유입 경로는 등록 시점에 가장 정확하다 (소급 불가)
  acquisitionChannel: string;
  // F3 웜 리드 인테이크: 소개 유입이면 소개자를 등록 시점에 캡처
  referredById: string;
};

const INITIAL_CREATE_FORM: CreateFormState = {
  channelUrl: "",
  name: "",
  alias: "",
  snsType: "",
  snsHandle: "",
  acquisitionChannel: "",
  referredById: "",
};

// --- Component ---

export function SellerCreationForm({
  onSuccess,
  onCancel,
  onCreated,
}: SellerCreationFormProps) {
  // 라벨↔컨트롤 연결용 접두. 종전엔 FieldLabel 이 떠 있기만 해서 placeholder 가 이름 노릇을 했다
  // (입력하면 사라져 무슨 칸인지 다시 알 수 없다). 셀렉트는 「라벨 + 현재 값」으로 읽히게 잇는다.
  const fid = useId();
  const [createForm, setCreateForm] = useState<CreateFormState>(INITIAL_CREATE_FORM);
  const [createErrors, setCreateErrors] = useState<Record<string, string>>({});
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const urlFilled = createForm.channelUrl.trim().length > 0;
  const parsedChannel = parseSellerChannelInput(createForm.channelUrl);
  // F3: 소개자 선택 옵션 — 소개 유입일 때만 필요하므로 REFERRAL 선택 시 지연 로드
  const [referrerOptions, setReferrerOptions] = useState<{ id: string; label: string }[]>([]);
  useEffect(() => {
    if (createForm.acquisitionChannel !== "REFERRAL" || referrerOptions.length > 0) return;
    let cancelled = false;
    fetch("/api/sellers")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`목록 조회 실패 (${res.status})`))))
      .then((data) => {
        if (cancelled) return;
        const list: Array<{ id: string; name: string; alias?: string | null }> = Array.isArray(data?.sellers)
          ? data.sellers
          : [];
        setReferrerOptions(list.map((s) => ({ id: s.id, label: s.alias || s.name })));
      })
      .catch((e) => console.warn("[seller-create] 소개자 옵션 로드 실패:", e));
    return () => {
      cancelled = true;
    };
  }, [createForm.acquisitionChannel, referrerOptions.length]);

  const handleCreateSubmit = useCallback(async () => {
    setCreateErrors({});

    // 주소를 적었으면 주소가 정한다. 채널 종류와 아이디를 두 곳에서 받지 않는다.
    if (urlFilled && !parsedChannel) {
      setCreateErrors({ channelUrl: "계정이 들어 있는 채널 주소를 넣어주세요." });
      return;
    }
    const snsType = parsedChannel?.snsType ?? createForm.snsType;
    const snsHandle = parsedChannel?.snsHandle ?? createForm.snsHandle.trim();
    const name = createForm.name.trim() || parsedChannel?.snsHandle;

    const validation = validateSellerCreation({
      name,
      snsType: snsType || undefined,
      snsHandle: snsHandle || undefined,
    });
    if (!validation.valid) {
      setCreateErrors(
        manualOpen
          ? validation.errors
          : { channelUrl: "채널 주소를 넣거나, 아래에서 직접 입력해주세요." },
      );
      return;
    }

    setCreateSubmitting(true);
      const body: Record<string, string | number | undefined> = { name, snsType, snsHandle };
      if (parsedChannel) body.channelUrl = parsedChannel.channelUrl;
      if (createForm.alias.trim()) body.alias = createForm.alias.trim();
      if (createForm.acquisitionChannel) body.acquisitionChannel = createForm.acquisitionChannel;
      // 소개 유입일 때만 소개자를 함께 전송
      if (createForm.acquisitionChannel === "REFERRAL" && createForm.referredById) {
        body.referredById = createForm.referredById;
      }

      body.currentFollowers = 0;

      const promise = fetch("/api/sellers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }).then(async (res) => {
        if (!res.ok) {
          const errorData = await res.json().catch(() => null);
          if (res.status === 409) {
            const message =
              errorData?.error && typeof errorData.error === "string"
                ? errorData.error
                : "이미 존재하는 셀러입니다";
            setCreateErrors(parsedChannel ? { channelUrl: message } : { snsHandle: message });
            throw new Error(message);
          }
          const message =
            errorData?.error && typeof errorData.error === "string"
              ? errorData.error
              : "저장에 실패했습니다. 다시 시도해주세요.";
          throw new Error(message);
        }
        return res.json();
      }).then((created) => {
        // 등록 직후 백그라운드 보강은 SNS 유형별로 한 경로만 쏜다(code-reviewer MEDIUM — 두 라우트가
        // 각자 seller.name을 쓰는 경합 + 외부 스크랩 비용 2배 방지):
        // · 인스타 → 최초 AI 분석 자동 실행(오너 확정 2026-07-23). analyze 라우트가 채널 스크랩과
        //   객관 지표 반영(팔로워·bio·프로필 이미지·이름)을 channel-info와 동일 규약으로 포함한다.
        // · 유튜브·X → 기존 channel-info 강제 스크랩(분석 라우트가 비인스타를 400으로 거부).
        // · 블로그·기타 채널 → 불러올 경로가 없어 아무것도 쏘지 않는다.
        // fire-and-forget: 60~300초 걸리는 요청이라 등록 UX를 붙잡지 않고, 실패해도 등록은 유효
        // (목록의 "분석" 버튼·상세 갱신/재분석으로 언제든 수동 재시도 가능).
        const isInstagram = (created.snsType || "").toUpperCase() === "INSTAGRAM";
        if (isInstagram) {
          void fetch(`/api/sellers/${created.id}/analyze`, { method: "POST" }).catch((e) =>
            console.warn("신규 셀러 최초 AI 분석 트리거 실패(수동 분석으로 대체 가능):", e)
          );
        } else if (created.channelUrl && canCollectChannelInfo(created.snsType)) {
          void fetch(
            `/api/sellers/${created.id}/channel-info?force=true&url=${encodeURIComponent(created.channelUrl)}`
          ).catch((e) => console.error("신규 셀러 백그라운드 스크래핑 트리거 실패:", e));
        }

        const createdSeller: SellerSummary = {
          id: created.id,
          name: created.name,
          alias: created.alias ?? null,
          snsType: created.snsType,
          snsHandle: created.snsHandle,
          currentFollowers: created.currentFollowers ?? 0,
          category: created.category ?? null,
          channelUrl: created.channelUrl ?? null,
          createdAt: created.createdAt,
        };

        onCreated?.(createdSeller);
        onSuccess?.();
        return created;
      }).finally(() => {
        setCreateSubmitting(false);
      });

      withMutationFeedback(promise).catch(() => {});

      await promise.catch(() => {});
  }, [createForm, manualOpen, onCreated, onSuccess, parsedChannel, urlFilled]);

  const set = (patch: Partial<CreateFormState>) => setCreateForm((prev) => ({ ...prev, ...patch }));
  const recognized = parsedChannel
    ? `${snsTypeLabels[parsedChannel.snsType]} · ${parsedChannel.snsHandle}`
    : null;

  return (
    <div className="flex flex-col gap-4">
      <Field data-invalid={!!createErrors.channelUrl}>
        <FieldLabel htmlFor={`${fid}-channelUrl`}>채널 주소</FieldLabel>
        <Input
          id={`${fid}-channelUrl`}
          type="text"
          inputMode="url"
          autoComplete="off"
          name="channelUrl"
          placeholder="인스타그램, 유튜브, 블로그 등"
          value={createForm.channelUrl}
          onChange={(e) => {
            set({ channelUrl: e.target.value });
            setCreateErrors({});
          }}
          aria-invalid={!!createErrors.channelUrl}
          aria-describedby={`${fid}-recognized`}
        />
        {/* 알아본 채널을 보여 주는 줄. 비어 있어도 자리를 남겨 창 높이가 움직이지 않는다. */}
        <p
          id={`${fid}-recognized`}
          aria-live="polite"
          className={cn("min-h-4 truncate text-xs", createErrors.channelUrl ? "text-destructive" : "text-muted-foreground")}
        >
          {createErrors.channelUrl ?? recognized}
        </p>
      </Field>

      <button
        type="button"
        aria-expanded={manualOpen}
        aria-controls={`${fid}-manual`}
        onClick={() => setManualOpen((prev) => !prev)}
        className="flex w-full items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-left text-xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      >
        <span className="font-medium text-foreground">직접 입력</span>
        <span className="truncate text-muted-foreground">이름, 별칭, 아이디, 유입 경로</span>
        <ChevronDown aria-hidden="true" className={cn("ml-auto size-4 shrink-0 text-muted-foreground transition-transform", manualOpen && "rotate-180")} />
      </button>

      {manualOpen ? (
        <FieldGroup id={`${fid}-manual`} className="grid grid-cols-2 gap-x-3 gap-y-4">
          <Field data-invalid={!!createErrors.name}>
            <FieldLabel className="h-5" htmlFor={`${fid}-name`}>이름</FieldLabel>
            <Input
              id={`${fid}-name`}
              name="name"
              value={createForm.name}
              onChange={(e) => set({ name: e.target.value })}
              placeholder={parsedChannel ? parsedChannel.snsHandle : undefined}
              aria-invalid={!!createErrors.name}
            />
            <FieldError>{createErrors.name}</FieldError>
          </Field>

          <Field>
            <div className="flex h-5 items-center gap-0.5">
              <FieldLabel htmlFor={`${fid}-alias`}>별칭 (선택)</FieldLabel>
              <HelpTip label="별칭" text="별칭이 있으면 목록과 캠페인명에 이름 대신 별칭이 보입니다." />
            </div>
            <Input
              id={`${fid}-alias`}
              name="alias"
              value={createForm.alias}
              onChange={(e) => set({ alias: e.target.value })}
            />
          </Field>

          {/* 주소를 적으면 채널 종류와 아이디는 주소에서 읽은 값으로 잠근다. */}
          <Field data-invalid={!!createErrors.snsType} data-disabled={!!parsedChannel || undefined}>
            <FieldLabel id={`${fid}-snsType-label`} htmlFor={`${fid}-snsType`}>채널 종류</FieldLabel>
            <Select
              value={parsedChannel?.snsType ?? createForm.snsType}
              onValueChange={(value) => set({ snsType: value as SnsType })}
              disabled={!!parsedChannel}
            >
              <SelectTrigger
                id={`${fid}-snsType`}
                aria-labelledby={`${fid}-snsType-label ${fid}-snsType-value`}
                className="w-full"
                aria-invalid={!!createErrors.snsType}
              >
                <SelectValue id={`${fid}-snsType-value`} placeholder="고르기" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {SNS_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {snsTypeLabels[type]}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <FieldError>{createErrors.snsType}</FieldError>
          </Field>

          <Field data-invalid={!!createErrors.snsHandle} data-disabled={!!parsedChannel || undefined}>
            <FieldLabel htmlFor={`${fid}-snsHandle`}>아이디</FieldLabel>
            <Input
              id={`${fid}-snsHandle`}
              name="snsHandle"
              value={parsedChannel?.snsHandle ?? createForm.snsHandle}
              onChange={(e) => set({ snsHandle: e.target.value })}
              disabled={!!parsedChannel}
              aria-invalid={!!createErrors.snsHandle}
            />
            <FieldError>{createErrors.snsHandle}</FieldError>
          </Field>

          <Field>
            <FieldLabel id={`${fid}-acq-label`} htmlFor={`${fid}-acq`}>유입 경로 (선택)</FieldLabel>
            <Select
              value={createForm.acquisitionChannel}
              onValueChange={(value) =>
                set({
                  acquisitionChannel: value,
                  // 소개가 아니게 바뀌면 소개자 선택도 함께 해제 — 비활성 셀렉트에 낡은 값이 남지 않게
                  ...(value !== "REFERRAL" ? { referredById: "" } : {}),
                })
              }
            >
              <SelectTrigger id={`${fid}-acq`} aria-labelledby={`${fid}-acq-label ${fid}-acq-value`} className="w-full">
                <SelectValue id={`${fid}-acq-value`} placeholder="고르기" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {Object.entries(acquisitionChannelLabels).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>

          {/* 소개자는 조건부 마운트하지 않고 자리를 예약한다(상시 렌더 + 비활성) —
              중앙 정렬 다이얼로그는 내용 높이가 바뀌면 전체가 재정렬되어 화면이 튄다(오너 지적 2026-07-23). */}
          <Field data-disabled={createForm.acquisitionChannel !== "REFERRAL" || undefined}>
            <FieldLabel id={`${fid}-referrer-label`} htmlFor={`${fid}-referrer`}>소개자 (선택)</FieldLabel>
            <Select
              value={createForm.referredById}
              onValueChange={(value) => set({ referredById: value })}
              disabled={createForm.acquisitionChannel !== "REFERRAL"}
            >
              <SelectTrigger id={`${fid}-referrer`} aria-labelledby={`${fid}-referrer-label ${fid}-referrer-value`} className="w-full">
                <SelectValue
                  id={`${fid}-referrer-value`}
                  placeholder={createForm.acquisitionChannel === "REFERRAL" ? "고르기" : "소개일 때만"}
                />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {referrerOptions.map((opt) => (
                    <SelectItem key={opt.id} value={opt.id}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
        </FieldGroup>
      ) : null}

      {/* 등록 버튼 — 창 안에서는 바닥에 붙는 띠(FormDialogActions) */}
      <FormDialogActions className="mt-1">
        <Button variant="outline" size="sm" onClick={() => onCancel?.()} disabled={createSubmitting}>
          취소
        </Button>
        <Button size="sm" onClick={() => void handleCreateSubmit()} disabled={createSubmitting}>
          {createSubmitting ? "등록 중..." : "등록"}
        </Button>
      </FormDialogActions>
    </div>
  );
}
