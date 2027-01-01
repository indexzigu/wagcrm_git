"use client";

import { AdminOnly } from "@/components/crm/admin-only";
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, MoreHorizontal, Trash2, Archive, ExternalLink, FileText, Upload, Plus, X, Eye, EyeOff } from "lucide-react";
import { useUserRole } from "@/hooks/use-user-role";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { DataEmpty } from "@/components/ui/empty";

import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SELECTED_TOGGLE, UNSELECTED_TOGGLE } from "@/lib/selection-tone";
import { DefinitionRow } from "./definition-row";
import { HelpTip } from "./help-tip";
import { Badge } from "@/components/ui/badge";
import { campaignStatusLabels, type SnsType, type SellerSummary, type AssetSection, assetSectionLabels, acquisitionChannelLabels, snsTypeLabels } from "@/lib/crm-types";
import { formatCurrency, formatDate, formatRate, formatBytes, formatBusinessNumber } from "@/lib/format";
import { filterNotionTemp } from "@/lib/notion-temp-filter";
import { WITHHOLDING_RATE } from "@/lib/seller-tax-utils";
import { applyChannelInfo } from "@/lib/partner-seller-display";
import { computeScorecardWithGrowth } from "@/lib/seller-scorecard";
import { SellerGrowthChart } from "./seller-growth-chart";
import { SellerPortalLinkSection } from "./seller-portal-link-section";
import { suggestPortalSlug } from "@/lib/portal-slug";
import { SellerErChart } from "./seller-er-chart";
import { ActivityTimeline } from "./activity-timeline";
import { SellerDealCandidates } from "./seller-deal-candidates";
import { CategoryTagInput, type CategoryTag } from "./category-tag-input";
import { ChannelUrlField } from "./channel-url-field";
import { canCollectChannelInfo } from "@/lib/channel-url";
import { InlineEditField } from "./inline-edit-field";
// 마스킹 규칙은 원천징수 리포트와 공유한다 — 같은 값이 두 화면에서 다르게 가려지면 안 된다.
import { maskResidentNumber } from "@/lib/withholding-report";

import { DeleteConfirmDialog } from "./delete-confirm-dialog";
import { LinkSearchDialog } from "./link-search-dialog";


import {
  AnimatedTabs,
  AnimatedTabsList,
  AnimatedTabsTrigger,
  AnimatedTabsContent,
} from "@/components/ui/animated-tabs";
import { SellerAiAnalysis } from "@/components/crm/seller-analysis/SellerAiAnalysis";
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "@/components/ui/accordion";
import { StepMetricCard } from "./step-metric-card";
import { LEVELS } from "@/lib/seller-analysis/reviewMapping";
import { cn } from "@/lib/utils";
import { Image as ImageIcon } from "lucide-react";
import { decodeExternalUrls, encodeExternalUrls } from "@/lib/instagram-profile";
import { displayLabel } from "@/lib/display-label";


/** 상세 표의 한 줄 — 칸마다 상자를 두르지 않고 구역 테두리 안에서 선으로만 나눈다. */
const FIELD_ROW = "h-10 rounded-none bg-transparent px-4";

export type SellerDetailContentProps = {
  seller: SellerSummary;
  onUpdated?: (seller: SellerSummary) => void;
  onDeleted?: (sellerId: string) => void;
  onClose: () => void;
};

export function SellerDetailContent({
  seller,
  onUpdated,
  onDeleted,
  onClose,
}: SellerDetailContentProps) {
  const [snapshots, setSnapshots] = useState<Array<{ id: string; snapshotDate: string; followersCount: number; postsCount?: number | null; source: string; er?: number | null; avgLikes?: number | null; avgComments?: number | null }>>([]);
  const [bioHistories, setBioHistories] = useState<Array<{ id: string; collectedAt: string; previousBio: string | null; bio: string; source: string }>>([]);
  const [loadingSnapshots, setLoadingSnapshots] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [categoryTags, setCategoryTags] = useState<CategoryTag[]>(
    seller.category
      ? seller.category.split(",").map((name, idx) => ({
          id: `temp-${idx}-${name.trim()}`,
          name: name.trim(),
        }))
      : []
  );
  const [partnerLinkSearchOpen, setPartnerLinkSearchOpen] = useState(false);
  const [linkedPartner, setLinkedPartner] = useState<{
    id: string;
    name: string;
    type: string;
    ceoName?: string;
    businessNumber?: string;
    representativeEmail?: string;
    contactInfo?: string;
  } | null>(null);
  const role = useUserRole();
  const [bioExpanded, setBioExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState("profile");

  // 정산 신원(주민등록번호·계좌) — 목록 페이로드에 싣지 않고 상세를 연 1명만 단건 조회한다.
  // 주민번호는 기본 마스킹이고 '보기'를 눌러야 펼쳐진다.
  const [settlementInfo, setSettlementInfo] = useState<{
    realName: string | null;
    residentNumber: string | null;
    accountNumber: string | null;
  } | null>(null);
  const [residentRevealed, setResidentRevealed] = useState(false);
  const [settlementInfoFailed, setSettlementInfoFailed] = useState(false);

  // 빈 항목 버튼으로 불러낸 입력 칸. 셀러가 바뀌면 다시 접힌 상태로 시작한다(셀러 id 에 묶어 판정).
  const [openedState, setOpenedState] = useState<{ sellerId: string; keys: string[] }>({ sellerId: seller.id, keys: [] });
  const opened = new Set(openedState.sellerId === seller.id ? openedState.keys : []);
  const setOpenedFor = (key: string) => setOpenedState({ sellerId: seller.id, keys: [...opened, key] });

  // Follower/Post history list/edit state
  const [showAddHistory, setShowAddHistory] = useState(false);
  const [newSnapshotDate, setNewSnapshotDate] = useState("");
  const [newFollowersCount, setNewFollowersCount] = useState("");
  const [newPostsCount, setNewPostsCount] = useState("");
  const [addingHistory, setAddingHistory] = useState(false);



  // Fetch seller history snapshots when seller changes
  const fetchHistory = useCallback(async () => {
    if (!seller) {
      setSnapshots([]);
      setBioHistories([]);
      return;
    }
    setLoadingSnapshots(true);
    try {
      const response = await fetch(`/api/sellers/${seller.id}/history`);
      if (response.ok) {
        const data = await response.json();
        setSnapshots(data.snapshots ?? []);
        setBioHistories(data.bioHistories ?? []);
      }
    } catch {
      // Silently fail
    } finally {
      setLoadingSnapshots(false);
    }
  }, [seller]);

  const handleAddHistory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSnapshotDate || !newFollowersCount) {
      toast.error("날짜와 팔로워 수를 입력해주세요.");
      return;
    }
    const count = parseInt(newFollowersCount, 10);
    if (isNaN(count) || count < 0) {
      toast.error("올바른 팔로워 수를 입력해주세요.");
      return;
    }

    const posts = newPostsCount ? parseInt(newPostsCount, 10) : undefined;
    if (posts !== undefined && (isNaN(posts) || posts < 0)) {
      toast.error("올바른 게시물 수를 입력해주세요.");
      return;
    }

    setAddingHistory(true);
    try {
      const response = await fetch(`/api/sellers/${seller.id}/history`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          snapshotDate: newSnapshotDate,
          followersCount: count,
          postsCount: posts,
        }),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || "이력 추가 실패");
      }

      const data = await response.json();
      toast.success("데이터 수집 이력이 추가되었습니다.");
      setNewSnapshotDate("");
      setNewFollowersCount("");
      setNewPostsCount("");
      setShowAddHistory(false);

      // Refresh snapshots
      await fetchHistory();

      // Trigger parent update
      if (data.latestFollowers !== undefined) {
        onUpdated?.({
          ...seller,
          currentFollowers: data.latestFollowers,
          currentPostsCount: data.latestPostsCount !== undefined ? data.latestPostsCount : seller.currentPostsCount,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "이력 추가 중 오류가 발생했습니다.";
      toast.error(message);
    } finally {
      setAddingHistory(false);
    }
  };

  const handleDeleteHistory = async (historyId: string) => {
    if (!confirm("이 데이터 수집 이력을 삭제하시겠습니까?")) return;

    try {
      const response = await fetch(`/api/sellers/${seller.id}/history?historyId=${historyId}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || "이력 삭제 실패");
      }

      const data = await response.json();
      toast.success("데이터 수집 이력이 삭제되었습니다.");

      // Refresh snapshots
      await fetchHistory();

      // Trigger parent update
      if (data.latestFollowers !== undefined) {
        onUpdated?.({
          ...seller,
          currentFollowers: data.latestFollowers,
          currentPostsCount: data.latestPostsCount !== undefined ? data.latestPostsCount : seller.currentPostsCount,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "이력 삭제 중 오류가 발생했습니다.";
      toast.error(message);
    }
  };

  useEffect(() => {
    let isMounted = true;
    
    const load = async () => {
      if (!seller) {
        setSnapshots([]);
        setBioHistories([]);
        return;
      }
      setLoadingSnapshots(true);
      try {
        const response = await fetch(`/api/sellers/${seller.id}/history`);
        if (response.ok && isMounted) {
          const data = await response.json();
          setSnapshots(data.snapshots ?? []);
          setBioHistories(data.bioHistories ?? []);
        }
      } catch {
        // Silently fail
      } finally {
        if (isMounted) {
          setLoadingSnapshots(false);
        }
      }
    };

    void load();
    return () => {
      isMounted = false;
    };
  }, [seller]);

  const handleManualSync = async () => {
    if (!canCollectChannelInfo(seller.snsType)) {
      toast.info("이 채널은 팔로워 수를 자동으로 불러오지 않습니다.");
      return;
    }
    const targetUrl = seller.channelUrl || (
      seller.snsHandle
        ? (seller.snsType === "YOUTUBE"
          ? (seller.snsHandle.startsWith("UC") ? `https://www.youtube.com/channel/${seller.snsHandle}` : `https://www.youtube.com/@${seller.snsHandle}`)
          : `https://www.instagram.com/${seller.snsHandle}`)
        : ""
    );
    if (!targetUrl) {
      toast.error("동기화할 채널 URL 또는 SNS 핸들이 없습니다.");
      return;
    }
    setSyncing(true);
    try {
      // 1단계: 수집 시작 (즉시 반환)
      const response = await fetch(
        `/api/sellers/${seller.id}/channel-info?force=true&url=${encodeURIComponent(targetUrl)}`
      );
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || "동기화 실패");
      }
      const data = await response.json();

      // Apify 비동기 모드: pending=true이면 폴링 시작.
      // `api` 모드에서도 공식 Graph API가 조회 못 한 계정(개인계정 등)은 서버가 Apify로 폴백해
      // 같은 pending 형태로 내려온다 — 분기 조건은 그대로 두고 안내 문구만 갈라 준다(조용한 전환 금지).
      if (data.pending && data.runId) {
        toast.info(
          data.fallbackFrom === "api"
            ? "공식 API로 조회되지 않아 보조 수집 경로로 전환했습니다... (최대 1분 소요)"
            : "채널 정보를 수집 중입니다... (최대 1분 소요)",
        );
        const { runId, platform } = data as { runId: string; platform: string };
        const pollUrl = `/api/sellers/${seller.id}/channel-info/poll?runId=${runId}&platform=${platform}`;
        const MAX_POLLS = 30; // 3초 × 30 = 90초
        for (let i = 0; i < MAX_POLLS; i++) {
          await new Promise((resolve) => setTimeout(resolve, 3000));
          const pollRes = await fetch(pollUrl);
          if (!pollRes.ok) {
            const err = await pollRes.json();
            throw new Error(err.error || "폴링 오류");
          }
          const pollData = await pollRes.json();
          if (!pollData.pending) {
            // 완료
            toast.success("채널 정보 동기화가 완료되었습니다.");
            onUpdated?.({
              ...seller,
              name: pollData.name ?? seller.name,
              currentFollowers: pollData.currentFollowers ?? seller.currentFollowers,
              snsHandle: pollData.snsHandle ?? seller.snsHandle,
              snsType: pollData.snsType ?? seller.snsType,
              channelUrl: seller.channelUrl || targetUrl,
              currentPostsCount: pollData.currentPostsCount !== undefined ? pollData.currentPostsCount : seller.currentPostsCount,
              profileBio: pollData.profileBio !== undefined ? pollData.profileBio : seller.profileBio,
              profilePicUrl: pollData.profilePicUrl !== undefined ? pollData.profilePicUrl : seller.profilePicUrl,
              profileExternalUrls: pollData.profileExternalUrls !== undefined ? encodeExternalUrls(pollData.profileExternalUrls) : seller.profileExternalUrls,
              createdAt: pollData.createdAt ?? seller.createdAt,
            });
            await fetchHistory();
            return;
          }
        }
        throw new Error("동기화 시간이 초과되었습니다. 잠시 후 다시 시도해주세요.");
      }

      // 동기 모드 (mock, YouTube API 등): 즉시 완료
      toast.success("채널 정보 동기화가 완료되었습니다.");
      onUpdated?.({
        ...seller,
        name: data.name ?? seller.name,
        currentFollowers: data.currentFollowers ?? seller.currentFollowers,
        snsHandle: data.snsHandle ?? seller.snsHandle,
        snsType: data.snsType ?? seller.snsType,
        channelUrl: seller.channelUrl || targetUrl,
        currentPostsCount: data.currentPostsCount !== undefined ? data.currentPostsCount : seller.currentPostsCount,
        profileBio: data.profileBio !== undefined ? data.profileBio : seller.profileBio,
        profilePicUrl: data.profilePicUrl !== undefined ? data.profilePicUrl : seller.profilePicUrl,
        profileExternalUrls: data.profileExternalUrls !== undefined ? encodeExternalUrls(data.profileExternalUrls) : seller.profileExternalUrls,
        createdAt: data.createdAt ?? seller.createdAt,
      });
      await fetchHistory();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "동기화 중 오류가 발생했습니다.");
    } finally {
      setSyncing(false);
    }
  };

  // Sync categoryTags from seller.category static cache string to avoid API fetch lag
  useEffect(() => {
    if (!seller || !seller.category) {
      setCategoryTags([]);
      return;
    }
    const parsed = seller.category.split(",").map((name, idx) => ({
      id: `temp-${idx}-${name.trim()}`,
      name: name.trim(),
    }));
    setCategoryTags(parsed);
  }, [seller]);

  // Fetch linked partner info when seller changes
  useEffect(() => {
    let cancelled = false;
    async function fetchLinkedPartner() {
      if (!seller) {
        if (!cancelled) {
          setLinkedPartner(null);
        }
        return;
      }

      if (!seller.agencyId) {
        if (!cancelled) {
          setLinkedPartner(null);
        }
        return;
      }

      try {
        const response = await fetch("/api/partners");
        if (response.ok && !cancelled) {
          const data = await response.json();
          const partners = Array.isArray(data) ? data : data.partners ?? [];
          const partner = partners.find((p: Record<string, unknown>) => String(p.id) === seller.agencyId);
          if (partner) {
            setLinkedPartner({
              id: String(partner.id),
              name: String(partner.name ?? ""),
              type: String(partner.type ?? ""),
              ceoName: partner.ceoName ? String(partner.ceoName) : undefined,
              businessNumber: partner.businessNumber ? String(partner.businessNumber) : undefined,
              representativeEmail: partner.representativeEmail ? String(partner.representativeEmail) : undefined,
              contactInfo: partner.contactInfo ? String(partner.contactInfo) : undefined,
            });
          } else {
            // Partner not found in list, use agencyName as fallback
            if (seller.agencyName) {
              setLinkedPartner({
                id: seller.agencyId!,
                name: seller.agencyName,
                type: "",
              });
            } else {
              setLinkedPartner(null);
            }
          }
        }
      } catch {
        // If we can't fetch partner details, use agencyName as fallback
        if (!cancelled && seller.agencyName) {
          setLinkedPartner({
            id: seller.agencyId!,
            name: seller.agencyName,
            type: "",
          });
        }
      }
    }

    void fetchLinkedPartner();
    return () => {
      cancelled = true;
    };
  }, [seller]);

  // 정산 신원 단건 조회 — 셀러가 바뀌면 펼침 상태도 초기화한다(앞 셀러의 주민번호가
  // 다음 셀러 화면에 펼쳐진 채로 남지 않도록).
  useEffect(() => {
    let cancelled = false;
    setSettlementInfo(null);
    setSettlementInfoFailed(false);
    setResidentRevealed(false);
    // 정산 신원은 관리자만 본다 — 역할이 확정되기 전에는 부르지 않는다.
    if (!seller?.id || role !== "admin") return;

    fetch(`/api/sellers/${seller.id}/settlement-info`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("정산 정보 조회 실패"))))
      .then((data) => {
        if (cancelled) return;
        setSettlementInfo({
          realName: data.realName ?? null,
          residentNumber: data.residentNumber ?? null,
          accountNumber: data.accountNumber ?? null,
        });
      })
      .catch(() => {
        // 「아직 안 채움」으로 잘못 읽히지 않게 실패를 구역 안에서만 말한다(상세 패널은 막지 않는다).
        if (!cancelled) setSettlementInfoFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [seller?.id, role]);

  // Generic save handler for InlineEditField — PATCHes to /api/sellers/[id]
  const handleFieldSave = async (field: string, value: string | number | boolean) => {
    const patch: Record<string, unknown> = { [field]: value };
    const res = await fetch(`/api/sellers/${seller.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      throw new Error("저장 실패");
    }
    const updated = await res.json();
    const next: SellerSummary = { ...seller, ...patch, ...updated };
    onUpdated?.(next);
    // 인라인 저장 성공은 무음 — InlineEditField의 낙관적 값 갱신이 피드백이고,
    // 실패 토스트는 InlineEditField(withMutationFeedback)가 소유한다. 거래처(usePartners)와 동일 계약.
  };

  // 입력 칸이 아니라 누르면 바로 저장되는 것(적합성·자동 수집) — 실패를 여기서 알린다.
  const saveChoice = (field: string, value: string | boolean) => {
    void handleFieldSave(field, value).catch(() => toast.error("저장하지 못했습니다. 다시 시도해 주세요."));
  };

  const fieldToOpen = useRef<string | null>(null);

  const saveSettlementField = async (
    field: "realName" | "residentNumber" | "accountNumber",
    value: string | number,
  ) => {
    await handleFieldSave(field, value);
    setSettlementInfo((prev) => ({
      realName: prev?.realName ?? null,
      residentNumber: prev?.residentNumber ?? null,
      accountNumber: prev?.accountNumber ?? null,
      [field]: String(value) || null,
    }));
  };

  // F6: 소개자 선택 옵션 — 셀러 목록 1회 로드(자기 자신 제외, alias 우선 표기)
  const [referrerOptions, setReferrerOptions] = useState<{ value: string; label: string }[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/sellers")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`목록 조회 실패 (${res.status})`))))
      .then((data) => {
        if (cancelled) return;
        const list: Array<{ id: string; name: string; alias?: string | null }> = Array.isArray(data?.sellers)
          ? data.sellers
          : [];
        setReferrerOptions(
          list
            .filter((s) => s.id !== seller.id)
            .map((s) => ({ value: s.id, label: s.alias || s.name }))
        );
      })
      .catch((e) => console.warn("[seller-detail] 소개자 옵션 로드 실패:", e));
    return () => {
      cancelled = true;
    };
  }, [seller.id]);

  // Compute scorecard with growth rate
  const scorecard = computeScorecardWithGrowth(seller.campaigns ?? [], snapshots);
  const externalUrls = decodeExternalUrls(seller.profileExternalUrls);
  const partnerLinked = Boolean(linkedPartner ?? seller.agencyId);
  const missingSettlement = (
    [
      { key: "realName", label: "실명" },
      { key: "residentNumber", label: "주민등록번호" },
      { key: "accountNumber", label: "정산 계좌번호" },
    ] as const
  ).filter((field) => settlementInfo && !settlementInfo[field.key] && !opened.has(field.key));
  const emptyFields = [
    { key: "alias", label: "별칭", value: seller.alias },
    { key: "channelUrl", label: "채널 주소", value: seller.channelUrl },
    { key: "acquisitionChannel", label: "유입 경로", value: seller.acquisitionChannel },
    { key: "referredById", label: "소개자", value: seller.referredById },
    { key: "acquisitionNote", label: "유입 메모", value: seller.acquisitionNote },
  ].filter((field) => !field.value && !opened.has(field.key));

  // Handle seller deletion
  const handleDelete = async () => {
    setDeleteLoading(true);
    try {
      const res = await fetch(`/api/sellers/${seller.id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setDeleteDialogOpen(false);
        onClose();
        onDeleted?.(seller.id);
        toast.success("셀러가 삭제되었습니다.");
      } else if (res.status === 409) {
        toast.error("연결된 캠페인이 존재하여 삭제할 수 없습니다.");
      } else {
        toast.error("삭제에 실패했습니다.");
      }
    } catch {
      toast.error("삭제에 실패했습니다.");
    } finally {
      setDeleteLoading(false);
    }
  };

  // Prepare chart data from snapshots
  const chartData = snapshots.map((s) => ({
    date: typeof s.snapshotDate === "string"
      ? s.snapshotDate.slice(0, 10)
      : new Date(s.snapshotDate).toISOString().slice(0, 10),
    followers: s.followersCount,
    posts: s.postsCount,
    er: s.er,
    avgLikes: s.avgLikes,
    avgComments: s.avgComments,
  }));

  return (
    <>
      <div className="h-full w-full overflow-y-auto overflow-x-hidden pr-2">
        <div className="space-y-4 p-1.5 pt-4 w-full max-w-full">
          {/* 첫 줄 — 판단(적합성)과 자주 쓰는 동작. 가끔 쓰는 설정은 더보기 메뉴로 모은다. */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="group" aria-label="적합성" className="inline-flex rounded-lg border border-border p-0.5">
              {["추천", "보류", "비추천", "미진행"].map((level) => {
                const selected = (seller.fitLevel || "미진행") === level;
                return (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => saveChoice("fitLevel", level)}
                    className={cn(
                      "h-7 rounded-md px-3 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                      selected ? SELECTED_TOGGLE : cn(UNSELECTED_TOGGLE, "hover:text-foreground"),
                    )}
                  >
                    {level}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-1">
              {/* 리포트 빠른 열람(오너 확인용) — 관리자 세션은 비밀번호 게이트를 우회하므로
                  바로 셀러 라이브 리포트가 열린다. 링크 생성/비번 관리는 하단 카드가 담당. */}
              {seller.portalSlug ? (
                <Button asChild variant="outline" size="sm">
                  <a href={`/${seller.portalSlug}`} target="_blank" rel="noopener noreferrer">
                    리포트 열기
                    <ExternalLink aria-hidden="true" />
                  </a>
                </Button>
              ) : null}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="size-8" aria-label="셀러 메뉴 더보기">
                    <MoreHorizontal aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  className="w-52"
                  // 메뉴가 닫히며 포커스를 되가져가면 방금 연 입력 칸이 바로 닫힌다 — 닫힌 뒤에 연다.
                  onCloseAutoFocus={(event) => {
                    if (!fieldToOpen.current) return;
                    event.preventDefault();
                    setOpenedFor(fieldToOpen.current);
                    fieldToOpen.current = null;
                  }}
                >
                  <DropdownMenuCheckboxItem
                    checked={seller.isMonitored ?? false}
                    onCheckedChange={(checked) => saveChoice("isMonitored", checked)}
                  >
                    매일 자동 수집
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuItem disabled={syncing} onSelect={() => void handleManualSync()}>
                    지금 채널 정보 새로고침
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => { fieldToOpen.current = "channelUrl"; }}>채널 주소 바꾸기</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => { fieldToOpen.current = "currentFollowers"; }}>팔로워 수 고치기</DropdownMenuItem>
                  {role === "admin" ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => setDeleteDialogOpen(true)}>
                        셀러 삭제
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          {/* 성과 먼저 — 이 셀러와 다시 일할지를 정하는 숫자 셋 */}
          <dl className="grid grid-cols-3 divide-x divide-border rounded-2xl border border-border bg-card py-3">
            <div className="min-w-0 px-4">
              <dt className="text-[11px] text-muted-foreground">누적 매출</dt>
              <dd className="mt-0.5 text-base font-semibold tabular-nums text-foreground">
                {formatCurrency(scorecard.cumulativeSales)}
              </dd>
            </div>
            <div className="min-w-0 px-4">
              <dt className="text-[11px] text-muted-foreground">캠페인</dt>
              {/* 유효 캠페인 수(그룹=1건, 캡 무관 서버 집계) 우선 — scorecard 는 12건 캡 배열
                  기반 폴백. 딜 행 수가 더 크면 병기(오너 G3)로 축소 오독을 막는다. */}
              <dd className="mt-0.5 text-base font-semibold tabular-nums text-foreground">
                {seller.campaignCount ?? scorecard.campaignCount}건
                {(seller.campaignRowCount ?? 0) > (seller.campaignCount ?? scorecard.campaignCount) && (
                  <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                    판매 조건 {seller.campaignRowCount}개
                  </span>
                )}
              </dd>
            </div>
            <div className="min-w-0 px-4">
              <dt className="text-[11px] text-muted-foreground">팔로워</dt>
              <dd className="mt-0.5 text-base font-semibold tabular-nums text-foreground">
                {seller.currentFollowers.toLocaleString()}
                {scorecard.followerGrowthRate != null ? (
                  <span
                    className={cn(
                      "ml-1.5 text-[11px] font-medium",
                      scorecard.followerGrowthRate >= 0 ? "text-status-success" : "text-status-urgent-text",
                    )}
                  >
                    {scorecard.followerGrowthRate >= 0 ? "+" : ""}
                    {formatRate(scorecard.followerGrowthRate)}
                  </span>
                ) : null}
              </dd>
            </div>
          </dl>

          {/* 정산 정보 — 거래처가 연결돼 있으면 거래처 신원을 읽기 전용으로 보여주고,
              없으면 그 자리에서 개인 신원(주민등록번호·계좌)을 직접 입력받는다.
              왜 개인 셀러용 거래처를 따로 만들지 않는가(오너 확정 2026-07-23):
              ① 개인 → 사업자 전환이 실제로 일어나는데(전환자 2명 실측), 거래처를 만들면
                 전환할 때마다 개인용/사업자용 거래처가 둘로 쌓인다.
              ② 거래처는 계약 주체인데 개인 셀러의 계약 주체는 셀러 자신이다.
              ③ 주민등록번호는 소득자 개인에게 귀속되므로 전환해도 바뀌지 않는다.
              전환 대응은 이미 `SalesCampaign.sellerTaxType` 스냅샷이 담당한다 —
              과거 개인 시절 캠페인은 사업자 전환 후에도 INDIVIDUAL 로 남아 원천징수
              대상에 정상 포함된다(`isIndividualSeller` 가 스냅샷을 우선 본다). */}
          <section aria-label="정산 정보" className="rounded-2xl border border-border bg-card py-1">
            <div className="flex min-h-10 items-center justify-between gap-2 px-4">
              <div className="flex items-center gap-1">
                <h3 className="text-[13px] font-semibold text-foreground">정산 정보</h3>
                {partnerLinked ? null : (
                  <HelpTip
                    label="정산 정보"
                    text={`연결된 거래처가 없어 개인(원천징수 ${WITHHOLDING_RATE.label})으로 처리됩니다.${
                      role === "admin" ? " 원천징수 신고에는 실명과 주민등록번호가 필요합니다." : ""
                    }`}
                  />
                )}
              </div>
              <Button variant="ghost" size="sm" className="-mr-2.5" onClick={() => setPartnerLinkSearchOpen(true)}>
                {partnerLinked ? "거래처 바꾸기" : "거래처 연결"}
              </Button>
            </div>

            {partnerLinked ? (
              <div className="divide-y divide-border border-t border-border">
                <DefinitionRow label="거래처" align="end">
                  <a
                    href={`/partners?q=${encodeURIComponent(linkedPartner?.name ?? seller.agencyName ?? "")}`}
                    className="inline-flex max-w-full items-center gap-1 font-semibold hover:underline"
                  >
                    <span className="truncate">{linkedPartner?.name ?? seller.agencyName ?? "연결된 거래처"}</span>
                    <ExternalLink className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                  </a>
                </DefinitionRow>
                {linkedPartner
                  ? [
                      { label: "대표", value: linkedPartner.ceoName },
                      {
                        label: "사업자번호",
                        value: linkedPartner.businessNumber ? formatBusinessNumber(linkedPartner.businessNumber) : undefined,
                      },
                      { label: "연락처", value: linkedPartner.contactInfo },
                      { label: "이메일", value: linkedPartner.representativeEmail },
                    ].map((row) => (
                      <DefinitionRow key={row.label} label={row.label} align="end">
                        {row.value ? (
                          <span className="block truncate tabular-nums" title={row.value}>{row.value}</span>
                        ) : (
                          <span className="text-muted-foreground">없음</span>
                        )}
                      </DefinitionRow>
                    ))
                  : null}
              </div>
            ) : role !== "admin" ? null : settlementInfoFailed ? (
              <p className="border-t border-border px-4 py-3 text-xs text-status-urgent-text">
                정산 정보를 불러오지 못했습니다. 창을 닫았다가 다시 열어 주세요.
              </p>
            ) : !settlementInfo ? (
              <div className="space-y-2 border-t border-border px-4 py-3" aria-busy="true">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
              </div>
            ) : (
              <div className="divide-y divide-border border-t border-border">
                {missingSettlement.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2 px-4 py-2">
                    <span className="text-xs font-medium text-status-caution-text">
                      정산 전에 필요 {missingSettlement.length}
                    </span>
                    {missingSettlement.map((field) => (
                      <Button key={field.key} variant="outline" size="sm" onClick={() => setOpenedFor(field.key)}>
                        <Plus aria-hidden="true" />
                        {field.label}
                      </Button>
                    ))}
                  </div>
                ) : null}
                {/* 실명은 아래 「이름」(=활동명이 들어가는 자리)과 다른 값이다 — 신고 서식은
                    법적 실명을 요구하므로 정산 정보 안에 주민등록번호와 짝으로 둔다. */}
                {settlementInfo.realName || opened.has("realName") ? (
                  <InlineEditField
                    label="실명"
                    description="원천징수 신고·간이지급명세서의 소득자 성명(활동명 아님)"
                    descriptionAsTooltip
                    autoEdit={opened.has("realName")}
                    value={settlementInfo.realName ?? ""}
                    displayValue={settlementInfo.realName || "-"}
                    fieldType="text"
                    onSave={(v) => saveSettlementField("realName", v)}
                    className={FIELD_ROW}
                  />
                ) : null}
                {settlementInfo.residentNumber || opened.has("residentNumber") ? (
                  <InlineEditField
                    label="주민등록번호"
                    description="원천징수 신고·간이지급명세서 제출용"
                    descriptionAsTooltip
                    // 13자리를 홈택스에 그대로 옮겨 적는 값이라 말줄임 금지
                    preserveValueText
                    autoEdit={opened.has("residentNumber")}
                    value={settlementInfo.residentNumber ?? ""}
                    displayValue={
                      settlementInfo.residentNumber
                        ? residentRevealed
                          ? settlementInfo.residentNumber
                          : maskResidentNumber(settlementInfo.residentNumber)
                        : "-"
                    }
                    actionButton={
                      settlementInfo.residentNumber ? (
                        <button
                          type="button"
                          onClick={() => setResidentRevealed((v) => !v)}
                          aria-label={residentRevealed ? "주민등록번호 가리기" : "주민등록번호 보기"}
                          className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          {residentRevealed ? <EyeOff className="size-3.5" aria-hidden="true" /> : <Eye className="size-3.5" aria-hidden="true" />}
                        </button>
                      ) : null
                    }
                    fieldType="text"
                    onSave={(v) => saveSettlementField("residentNumber", v)}
                    className={FIELD_ROW}
                  />
                ) : null}
                {settlementInfo.accountNumber || opened.has("accountNumber") ? (
                  <InlineEditField
                    label="정산 계좌번호"
                    // 계좌번호도 그대로 옮겨 적는 값이다 — 자르지 않는다.
                    preserveValueText
                    autoEdit={opened.has("accountNumber")}
                    value={settlementInfo.accountNumber ?? ""}
                    displayValue={settlementInfo.accountNumber || "-"}
                    fieldType="text"
                    onSave={(v) => saveSettlementField("accountNumber", v)}
                    className={FIELD_ROW}
                  />
                ) : null}
              </div>
            )}
          </section>

          {/* 기본 정보 — 채워진 것만 줄로, 비어 있는 것은 맨 아래 버튼으로 모은다.
              유입 경로는 소개 기반 플라이휠의 outcome 적립 입력면이다 (GROWTH_FLYWHEEL_PLAN.md §F6).
              가용 일정 필드는 제거됐다(오너 확정 2026-07-16) — DB 필드(availabilityNote)는 보존. */}
          <section aria-label="기본 정보" className="divide-y divide-border rounded-2xl border border-border bg-card py-1">
            <div className="flex gap-3 px-4 py-3">
              <SellerProfileImage
                src={seller.profilePicUrl ?? null}
                alt={`${seller.alias || seller.name} 프로필 이미지`}
              />
              <div className="min-w-0 flex-1 text-xs">
                <p className={cn("whitespace-pre-wrap leading-relaxed", seller.profileBio ? "text-foreground" : "text-muted-foreground", !bioExpanded && "line-clamp-3")}>
                  {seller.profileBio ? seller.profileBio.trim() : "소개글 없음"}
                </p>
                {seller.profileBio && (seller.profileBio.split("\n").length > 3 || seller.profileBio.length > 100) && (
                  <button
                    type="button"
                    onClick={() => setBioExpanded(!bioExpanded)}
                    aria-expanded={bioExpanded}
                    className="min-h-6 rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    {bioExpanded ? "접기" : "더 보기"}
                  </button>
                )}
                {externalUrls.map((url) => (
                  <a
                    key={url}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 flex w-fit max-w-full items-center gap-1 text-muted-foreground hover:text-foreground hover:underline"
                  >
                    <span className="truncate">{url}</span>
                    <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                  </a>
                ))}
              </div>
            </div>
            {opened.has("channelUrl") ? (
              <div className="px-4 py-2">
                <ChannelUrlField
                  initialUrl={seller.channelUrl ?? ""}
                  sellerId={seller.id}
                  snsType={seller.snsType}
                  onSync={handleManualSync}
                  syncing={syncing}
                  onInfoApplied={(info) => {
                    const applied = applyChannelInfo(
                      {
                        snsType: seller.snsType,
                        snsHandle: seller.snsHandle,
                        name: seller.name,
                        currentFollowers: seller.currentFollowers,
                      },
                      info,
                    );
                    const next: SellerSummary = {
                      ...seller,
                      channelUrl: info.channelUrl || seller.channelUrl,
                      ...(applied.snsType != null && { snsType: applied.snsType as SnsType }),
                      ...(applied.snsHandle != null && { snsHandle: applied.snsHandle }),
                      ...(applied.name != null && { name: applied.name }),
                      ...(applied.currentFollowers != null && { currentFollowers: applied.currentFollowers }),
                    };
                    onUpdated?.(next);
                    toast.success("셀러 정보가 업데이트되었습니다.");
                  }}
                />
              </div>
            ) : null}
            <InlineEditField
              label="이름"
              value={filterNotionTemp(seller.name) || ""}
              displayValue={filterNotionTemp(seller.name) || "-"}
              fieldType="text"
              onSave={(v) => handleFieldSave("name", v)}
              className={FIELD_ROW}
            />
            {seller.alias || opened.has("alias") ? (
              <InlineEditField
                label="별칭"
                autoEdit={opened.has("alias")}
                value={seller.alias || ""}
                displayValue={seller.alias || "-"}
                fieldType="text"
                onSave={(v) => handleFieldSave("alias", v)}
                className={FIELD_ROW}
              />
            ) : null}
            <InlineEditField
              label={`${displayLabel(snsTypeLabels, seller.snsType)} 계정`}
              value={filterNotionTemp(seller.snsHandle) || ""}
              displayValue={filterNotionTemp(seller.snsHandle) || "-"}
              fieldType="text"
              onSave={(v) => handleFieldSave("snsHandle", v)}
              className={FIELD_ROW}
            />
            {opened.has("currentFollowers") ? (
              <InlineEditField
                label="팔로워"
                autoEdit
                value={String(seller.currentFollowers)}
                displayValue={seller.currentFollowers.toLocaleString()}
                fieldType="number"
                onSave={(v) => handleFieldSave("currentFollowers", v)}
                className={FIELD_ROW}
              />
            ) : null}
            <div className="flex min-h-10 items-center justify-between gap-4 px-4 py-1.5">
              <span className="shrink-0 text-xs text-muted-foreground">카테고리</span>
              <div className="flex flex-1 justify-end">
                <CategoryTagInput
                      selectedTags={categoryTags}
                      maxTags={5}
                      sellerId={seller.id}
                      onTagsChange={(tags) => {
                        setCategoryTags(tags);
                        onUpdated?.({
                          ...seller,
                          category: tags.map((t) => t.name).join(", ") || null,
                        });
                      }}
                      onError={(msg) => toast.error(msg)}
                    />
              </div>
            </div>
            <div className="flex h-10 items-center justify-between gap-2 px-4 text-xs">
              <span className="shrink-0 text-muted-foreground">등록일</span>
              <span className="font-medium tabular-nums text-foreground">
                {seller.createdAt ? formatDate(seller.createdAt) : "-"}
              </span>
            </div>
            {seller.acquisitionChannel || opened.has("acquisitionChannel") ? (
              <InlineEditField
                label="유입 경로"
                autoEdit={opened.has("acquisitionChannel")}
                value={seller.acquisitionChannel ?? ""}
                displayValue={
                  seller.acquisitionChannel
                    ? displayLabel(acquisitionChannelLabels, seller.acquisitionChannel)
                    : "-"
                }
                fieldType="select"
                options={Object.entries(acquisitionChannelLabels).map(([value, label]) => ({ value, label }))}
                onSave={(v) => handleFieldSave("acquisitionChannel", v)}
                className={FIELD_ROW}
              />
            ) : null}
            {seller.referredById || opened.has("referredById") ? (
              <InlineEditField
                label="소개자"
                autoEdit={opened.has("referredById")}
                value={seller.referredById ?? ""}
                displayValue={seller.referredByName ?? "-"}
                fieldType="searchable-select"
                options={referrerOptions}
                onSave={(v) => handleFieldSave("referredById", v)}
                className={FIELD_ROW}
              />
            ) : null}
            {seller.acquisitionNote || opened.has("acquisitionNote") ? (
              <InlineEditField
                label="유입 메모"
                autoEdit={opened.has("acquisitionNote")}
                value={seller.acquisitionNote ?? ""}
                displayValue={seller.acquisitionNote || "-"}
                fieldType="text"
                onSave={(v) => handleFieldSave("acquisitionNote", v)}
                className={FIELD_ROW}
              />
            ) : null}
            {emptyFields.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1 px-4 py-1.5">
                <span className="mr-1 text-xs text-muted-foreground">비어 있음</span>
                {emptyFields.map((field) => (
                  <Button key={field.key} variant="ghost" size="sm" onClick={() => setOpenedFor(field.key)}>
                    <Plus aria-hidden="true" />
                    {field.label}
                  </Button>
                ))}
              </div>
            ) : null}
          </section>

          {/* 선택지 문구는 `LEVELS`(reviewMapping.ts) 가 유일 정본이다 — 종전엔 같은 배열을
              여기 손으로 한 벌 더 적어, AI 제안이 쓰는 어휘와 화면 선택지가 조용히 갈릴 수
              있었다(2026-08-04 광고 반응 문구 개정에서 실제로 위험했다). */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <StepMetricCard
              label="공구 활성화"
              value={seller.collaborationScore ?? ""}
              levels={LEVELS.collaborationScore}
              onSave={(v) => handleFieldSave("collaborationScore", v)}
            />
            <StepMetricCard
              label="광고 반응"
              value={seller.adResponseScore ?? ""}
              levels={LEVELS.adResponseScore}
              onSave={(v) => handleFieldSave("adResponseScore", v)}
            />
            <StepMetricCard
              label="댓글 반응"
              value={seller.commentResponseScore ?? ""}
              levels={LEVELS.commentResponseScore}
              onSave={(v) => handleFieldSave("commentResponseScore", v)}
            />
            <StepMetricCard
              label="활동 빈도"
              value={seller.activityFrequency ?? ""}
              levels={LEVELS.activityFrequency}
              onSave={(v) => handleFieldSave("activityFrequency", v)}
            />
          </div>

          {/* AI 분석 (§12-4) — 수동 평가(위 4필드) 바로 아래 배치: "입력 → AI 대조 → 검토 확정"의
              판단 순서를 만든다(UX 감사 P1-1). 성과/차트 등 다른 섹션은 이 판단 뒤로 밀린다. */}
          <Accordion type="single" collapsible defaultValue="ai-analysis" className="w-full">
            <AccordionItem value="ai-analysis" className="border rounded-2xl border-border bg-card px-4 py-1">
              <AccordionTrigger className="hover:no-underline py-3">
                <h3 className="text-[13px] font-semibold text-foreground">AI 분석</h3>
              </AccordionTrigger>
              <AccordionContent className="pb-3">
                <Separator className="mb-3" />
                <SellerAiAnalysis
                  sellerId={seller.id}
                  snsType={seller.snsType}
                  current={{
                    activityFrequency: seller.activityFrequency ?? null,
                    adResponseScore: seller.adResponseScore ?? null,
                    commentResponseScore: seller.commentResponseScore ?? null,
                    collaborationScore: seller.collaborationScore ?? null,
                    category: seller.category ?? null,
                    fitLevel: seller.fitLevel ?? null,
                  }}
                  onAutoApplied={(patch) => {
                    // 저장은 analyze 라우트가 서버에서 이미 끝냈다(오너 확정 2026-07-16 자동반영).
                    // 여기서는 부모 셀러 상태만 동기화 — 위 평가 카드·'현재' 컬럼이 낡지 않게.
                    onUpdated?.({ ...seller, ...patch });
                  }}
                />
              </AccordionContent>
            </AccordionItem>
          </Accordion>

          {/* Growth Trend Chart */}
          {loadingSnapshots ? (
            <Skeleton className="h-52 w-full rounded-2xl" />
          ) : (
            <SellerGrowthChart data={chartData} growthRate={scorecard.followerGrowthRate} />
          )}

          {/* ER Trend Chart (§11-3) — 팔로워=규모, ER=반응 밀도로 판단 축이 달라 별도 카드 */}
          {!loadingSnapshots && <SellerErChart data={chartData} />}

          {/* 셀러 전용 리포트 링크 — 성과 요약·차트 뒤(성과 그룹 마무리)에 배치. 빠른 열람은 상단
              '리포트 열기' 버튼이 담당하고, 이 카드는 링크 생성·비밀번호 관리(간헐적)를 담당한다. */}
          <SellerPortalLinkSection
            sellerId={seller.id}
            initialToken={seller.portalToken}
            initialSlug={seller.portalSlug}
            initialHasPassword={seller.hasPortalPassword}
            suggestedSlug={suggestPortalSlug(seller.snsHandle)}
          />

          {/* 데이터 수집 */}
          <Accordion type="single" collapsible className="w-full">
            <AccordionItem value="followers" className="border rounded-2xl border-border bg-card px-4 py-1">
              <AccordionTrigger className="hover:no-underline py-3">
                <h3 className="text-[13px] font-semibold text-foreground">데이터 수집</h3>
              </AccordionTrigger>
              <AccordionContent className="pb-3">
                <Separator className="mb-3" />
                
                <AnimatedTabs value={activeTab} onValueChange={setActiveTab} className="w-full">
                  <div className="flex items-center justify-between mb-3 gap-2">
                    <AnimatedTabsList className="bg-muted/50 rounded-md p-0.5 inline-flex h-8 w-[240px]">
                      <AnimatedTabsTrigger value="profile" className="text-[11px] font-semibold rounded-sm h-7 flex-1">프로필 데이터</AnimatedTabsTrigger>
                      <AnimatedTabsTrigger value="bio" className="text-[11px] font-semibold rounded-sm h-7 flex-1">소개글 이력</AnimatedTabsTrigger>
                    </AnimatedTabsList>

                    {activeTab === "profile" && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-[11px] gap-1 hover:bg-slate-50 transition-colors font-semibold"
                        onClick={() => setShowAddHistory(!showAddHistory)}
                      >
                        {showAddHistory ? (
                          <>
                            <X className="size-3" />
                            취소
                          </>
                        ) : (
                          <>
                            <Plus className="size-3" />
                            추가
                          </>
                        )}
                      </Button>
                    )}
                  </div>

                  <AnimatedTabsContent value="profile" className="space-y-3 mt-0">
                    {/* 내역 추가 폼 */}
                    {showAddHistory && (
                      <form onSubmit={handleAddHistory} className="rounded-lg border border-border bg-card p-3.5 animate-fade-in-up shadow-soft-sm">
                        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                          <div className="space-y-1 col-span-1">
                            <label className="text-[10px] font-bold text-muted-foreground">날짜</label>
                            <input
                              type="date"
                              required
                              value={newSnapshotDate}
                              onChange={(e) => setNewSnapshotDate(e.target.value)}
                              className="w-full rounded border border-border/80 px-2.5 py-1.5 text-xs focus:ring-2 focus:ring-focus-ring focus:border-primary outline-none shadow-well"
                            />
                          </div>
                          <div className="space-y-1 col-span-1">
                            <label className="text-[10px] font-bold text-muted-foreground">팔로워 수</label>
                            <input
                              type="number"
                              required
                              min="0"
                              placeholder="예: 15000"
                              value={newFollowersCount}
                              onChange={(e) => setNewFollowersCount(e.target.value)}
                              className="w-full rounded border border-border/80 px-2.5 py-1.5 text-xs font-mono focus:ring-2 focus:ring-focus-ring focus:border-primary outline-none shadow-well"
                            />
                          </div>
                          <div className="space-y-1 col-span-1">
                            <label className="text-[10px] font-bold text-muted-foreground">게시물 수</label>
                            <input
                              type="number"
                              min="0"
                              placeholder="예: 250"
                              value={newPostsCount}
                              onChange={(e) => setNewPostsCount(e.target.value)}
                              className="w-full rounded border border-border/80 px-2.5 py-1.5 text-xs font-mono focus:ring-2 focus:ring-focus-ring focus:border-primary outline-none shadow-well"
                            />
                          </div>
                          <div className="flex justify-end gap-1.5 col-span-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="text-xs h-8 px-3.5 text-muted-foreground hover:text-foreground hover:bg-slate-100"
                              onClick={() => {
                                setShowAddHistory(false);
                                setNewSnapshotDate("");
                                setNewFollowersCount("");
                                setNewPostsCount("");
                              }}
                            >
                              취소
                            </Button>
                            <Button type="submit" size="sm" className="text-xs h-8 px-3.5 font-semibold" disabled={addingHistory}>
                              {addingHistory && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
                              저장
                            </Button>
                          </div>
                        </div>
                      </form>
                    )}

                    {/* 내역 목록 */}
                    {loadingSnapshots ? (
                      <div className="space-y-2" aria-busy="true">
                        <Skeleton className="h-8 w-full" />
                        <Skeleton className="h-8 w-full" />
                        <Skeleton className="h-8 w-full" />
                      </div>
                    ) : snapshots.length === 0 ? (
                      <DataEmpty title="수집된 프로필 데이터 내역 없음" className="py-6" />
                    ) : (
                      <div className="w-full rounded-lg border border-border bg-card shadow-soft-sm overflow-hidden">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-border bg-muted text-[10px] font-semibold text-muted-foreground sticky top-0 z-10">
                              <th className="px-3 py-2.5">날짜</th>
                              <th className="px-3 py-2.5 text-right">팔로워 수</th>
                              <th className="px-3 py-2.5 text-right">게시물 수</th>
                              <th className="px-3 py-2.5 text-center">수집 경로</th>
                              <th className="px-3 py-2.5 text-center w-12">삭제</th>
                            </tr>
                          </thead>
                          <tbody>
                            {[...snapshots].reverse().map((snapshot) => (
                              <tr key={snapshot.id} className="border-b border-border/30 hover:bg-muted/20 transition-colors">
                                <td className="px-3 py-2 font-medium text-foreground">
                                  {formatDate(snapshot.snapshotDate)}
                                </td>
                                <td className="px-3 py-2 text-right font-mono font-medium text-foreground">
                                  {snapshot.followersCount.toLocaleString()}
                                </td>
                                <td className="px-3 py-2 text-right font-mono font-medium text-foreground">
                                  {snapshot.postsCount != null ? snapshot.postsCount.toLocaleString() : "—"}
                                </td>
                                <td className="px-3 py-2 text-center">
                                  {snapshot.source === "MANUAL" ? (
                                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[9px] text-primary font-semibold border border-primary/20">수동</span>
                                  ) : (
                                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] text-slate-600 font-semibold border border-slate-200">자동</span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-center">
                                  <AdminOnly>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon"
                                      className="h-6 w-6 text-muted-foreground hover:text-status-urgent-text hover:bg-status-urgent-bg rounded"
                                      onClick={() => handleDeleteHistory(snapshot.id)}
                                      aria-label={`${formatDate(snapshot.snapshotDate)} 기록 삭제`}
                                    >
                                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                                    </Button>
                                  </AdminOnly>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </AnimatedTabsContent>

                  <AnimatedTabsContent value="bio" className="mt-0">
                    {bioHistories.length === 0 ? (
                      <div className="py-6 text-center text-xs text-muted-foreground border rounded-lg border-border bg-card">
                        소개글 변경 이력 없음
                      </div>
                    ) : (
                      <div className="space-y-2.5 w-full">
                        {bioHistories.map((history) => (
                          <div key={history.id} className="rounded-lg border border-border bg-card p-3 space-y-1.5 shadow-soft-sm transition-colors hover:bg-muted/60">
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] text-muted-foreground font-semibold">
                                {formatDate(history.collectedAt)}
                              </span>
                              {history.source === "MANUAL" ? (
                                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[9px] text-primary font-semibold border border-primary/20">수동</span>
                              ) : (
                                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] text-slate-600 font-semibold border border-slate-200">자동</span>
                              )}
                            </div>
                            <p className="text-[11px] text-foreground whitespace-pre-wrap bg-muted/60 p-2.5 rounded border border-border leading-relaxed font-sans">
                              {history.bio.trim() || "(소개글 없음)"}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </AnimatedTabsContent>
                </AnimatedTabs>
              </AccordionContent>
            </AccordionItem>
          </Accordion>

          {/* Campaign History Table */}
          <Accordion type="single" collapsible className="w-full">
            <AccordionItem value="campaigns" className="border rounded-2xl border-border bg-card px-4 py-1">
              <AccordionTrigger className="hover:no-underline py-3">
                <h3 className="text-[13px] font-semibold text-foreground">캠페인 이력</h3>
              </AccordionTrigger>
              <AccordionContent className="pb-3">
                <Separator className="mb-4" />
                {seller.campaigns?.length === 0 ? (
                  <p className="py-4 text-center text-xs text-muted-foreground">
                    캠페인 이력 없음
                  </p>
                ) : (
                  <div className="space-y-2">
                    {seller.campaigns?.map(c => {
                      const isCompleted = c.status === "COMPLETED";
                      return (
                        <div key={c.id} className="flex items-center justify-between rounded-lg border border-border/50 p-2.5 px-3.5">
                          <div className="flex flex-col gap-1 min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[12px] font-semibold text-foreground truncate">{c.dealName} - {seller.name}</span>
                              {c.brandName && (
                                <div className="flex items-center gap-1 shrink-0">
                                  <Badge variant="outline" className="h-[16px] px-1.5 text-[9px] font-normal text-muted-foreground rounded-full bg-slate-50 border-slate-200/80 leading-none">
                                    브랜드
                                  </Badge>
                                  <span className="text-[10px] text-muted-foreground">{c.brandName}</span>
                                </div>
                              )}
                            </div>
                            <div className="text-[10px] text-muted-foreground font-medium">
                              기간: {c.periodUnset ? "미정" : <>{c.startDate ? formatDate(c.startDate) : "-"} ~ {c.endDate ? formatDate(c.endDate) : "-"}</>} <span className="mx-0.5 text-muted-foreground/50">·</span> 매출: {c.actualSales != null ? formatCurrency(c.actualSales) : "-"}
                            </div>
                          </div>
                          <div className="shrink-0 ml-3">
                            <Badge
                              variant="secondary"
                              className={cn(
                                "text-[9px] px-2 py-0.5 rounded-full font-semibold border transition-colors leading-none",
                                isCompleted
                                  ? "bg-status-success-bg text-status-success hover:bg-status-success-bg border-status-success/20"
                                  : "bg-slate-100 text-slate-600 hover:bg-slate-100 border-transparent"
                              )}
                            >
                              {displayLabel(campaignStatusLabels, c.status)}
                            </Badge>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </AccordionContent>
            </AccordionItem>
          </Accordion>



          {/* Activity Timeline */}
          <Accordion type="single" collapsible className="w-full">
            <AccordionItem value="activity" className="border rounded-2xl border-border bg-card px-4 py-1">
              <AccordionTrigger className="hover:no-underline py-3">
                <h3 className="text-[13px] font-semibold text-foreground">활동 기록</h3>
              </AccordionTrigger>
              <AccordionContent className="pb-3">
                <Separator className="mb-3" />
                <ActivityTimeline
                  entityType="SELLER"
                  entityId={seller.id}
                />
              </AccordionContent>
            </AccordionItem>
          </Accordion>

          {/* 제안 후보 딜 (D2② — 읽기 전용) */}
          <SellerDealCandidates sellerId={seller.id} />

          {/* 첨부 자료 */}
          <SellerAssetSection sellerId={seller.id} />
        </div>
      </div>

      <DeleteConfirmDialog
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        entityName={seller.name}
        entityType="셀러"
        onConfirm={handleDelete}
        loading={deleteLoading}
      />



      <LinkSearchDialog
        open={partnerLinkSearchOpen}
        onOpenChange={setPartnerLinkSearchOpen}
        entityType="partner"
        searchEndpoint="/api/search/partners"
        mode="link"
        onSelect={async (item) => {
          try {
            const res = await fetch("/api/links/seller-partner", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ sellerId: seller.id, partnerId: item.id }),
            });
            if (!res.ok) {
              const data = await res.json().catch(() => null);
              toast.error(data?.error ?? "거래처 연결에 실패했습니다.");
              return;
            }
            setLinkedPartner({
              id: item.id,
              name: item.label,
              type: item.metadata?.type ?? "",
              ceoName: item.metadata?.ceoName || undefined,
              businessNumber: item.metadata?.businessNumber || undefined,
              representativeEmail: item.metadata?.representativeEmail || undefined,
              contactInfo: item.metadata?.contactInfo || undefined,
            });
            toast.success("거래처가 연결되었습니다.");
            setPartnerLinkSearchOpen(false);
            onUpdated?.({ ...seller, agencyId: item.id, agencyName: item.label });
          } catch {
            toast.error("거래처 연결에 실패했습니다.");
          }
        }}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// SellerAssetSection — 셀러 상세 패널 내 파일 업로드·목록 섹션
// ---------------------------------------------------------------------------

const SELLER_ASSET_SECTIONS: { value: AssetSection; label: string }[] = [
  { value: "PRODUCT_INTRO", label: assetSectionLabels["PRODUCT_INTRO"] },
  { value: "PRICE_TABLE", label: assetSectionLabels["PRICE_TABLE"] },
  { value: "SNS_CREATIVE", label: assetSectionLabels["SNS_CREATIVE"] },
  { value: "CONTRACT_SETTLEMENT", label: assetSectionLabels["CONTRACT_SETTLEMENT"] },
  { value: "ETC", label: assetSectionLabels["ETC"] },
];

type AssetItem = {
  id: string;
  fileName: string;
  section: string;
  sizeBytes: number;
  externalUrl?: string | null;
  archivedAt?: string | null;
};

/**
 * 셀러 프로필 이미지 — 라벨 없는 정사각형(모서리 약간 둥근, 오너 확정 2026-07-16).
 * 로드 실패 시 깨진 이미지 아이콘 대신 플레이스홀더로 강등한다: 서명 CDN URL이 만료된
 * 구 레코드 대응(영구 URL 치유는 history GET가 백그라운드로 수행 — seller-profile-image.ts).
 */
function SellerProfileImage({ src, alt }: { src: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);
  // 패널이 다른 셀러로 재사용될 때 실패 상태가 새 이미지에 들러붙지 않게 리셋
  useEffect(() => {
    setFailed(false);
  }, [src]);
  const showImage = Boolean(src) && !failed;
  return (
    <div className="aspect-square w-16 shrink-0 self-start overflow-hidden rounded-lg border border-border/70 bg-muted shadow-soft-sm flex items-center justify-center">
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src as string}
          alt={alt}
          className="size-full object-cover"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <ImageIcon aria-hidden="true" className="size-6 text-muted-foreground" />
      )}
    </div>
  );
}

function SellerAssetSection({ sellerId }: { sellerId: string }) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [section, setSection] = useState<AssetSection>("SNS_CREATIVE");
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/assets?entityType=SELLER&entityId=${encodeURIComponent(sellerId)}`)
      .then((r) => r.json())
      .then((data: { assets?: AssetItem[] }) => {
        if (data.assets) setAssets(data.assets);
      })
      .catch(() => undefined);
  }, [sellerId]);

  async function handleUpload(file: File) {
    setBusy(true);
    setErrorMsg(null);
    const formData = new FormData();
    formData.set("entityType", "SELLER");
    formData.set("entityId", sellerId);
    formData.set("section", section);
    formData.set("file", file);
    const res = await fetch("/api/assets", { method: "POST", body: formData });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) {
      setErrorMsg((data as { error?: string }).error ?? "업로드 실패");
      return;
    }
    const typed = data as { asset?: AssetItem };
    if (typed.asset) setAssets((prev) => [typed.asset!, ...prev]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleArchive(assetId: string) {
    const res = await fetch(`/api/assets/${assetId}`, { method: "PATCH" });
    if (!res.ok) return;
    const data = (await res.json()) as { asset: AssetItem };
    setAssets((prev) => prev.map((a) => (a.id === assetId ? data.asset : a)));
  }

  async function handleOpen(assetId: string) {
    const res = await fetch(`/api/assets/${assetId}?download=1`);
    const data = (await res.json()) as { downloadUrl?: string };
    if (data.downloadUrl) window.open(data.downloadUrl, "_blank", "noreferrer");
  }

  const visibleAssets = assets.filter((a) => !a.archivedAt);

  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <h3 className="text-xs font-semibold text-foreground">첨부 자료</h3>

      <div className="mt-3 flex gap-2">
        <div className="flex-1">
          <select
            value={section}
            onChange={(e) => setSection(e.target.value as AssetSection)}
            className="h-8 w-full rounded-lg border border-key-edge bg-card px-2.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-focus-ring shadow-key"
          >
            {SELLER_ASSET_SECTIONS.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
        </div>
        <label
          className={`flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-key-edge bg-card shadow-key active:shadow-key-pressed px-3.5 text-xs font-medium text-slate-600 transition-colors hover:border-primary/50 hover:bg-primary/5 hover:text-primary ${
            busy ? "pointer-events-none opacity-50" : ""
          }`}
        >
          <Upload className="size-3.5" />
          {busy ? "업로드 중..." : "파일 선택"}
          <input
            ref={fileInputRef}
            type="file"
            className="sr-only"
            accept=".pdf,.xls,.xlsx,.png,.jpg,.jpeg,.webp,.doc,.docx"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleUpload(file);
            }}
          />
        </label>
      </div>
      {errorMsg ? <p className="mt-1.5 text-xs text-destructive">{errorMsg}</p> : null}

      {visibleAssets.length > 0 ? (
        <ul className="mt-3 space-y-1.5">
          {visibleAssets.map((asset) => (
            <li
              key={asset.id}
              className="flex items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2"
            >
              <div className="flex min-w-0 items-center gap-2">
                <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium">{asset.fileName}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {assetSectionLabels[asset.section as AssetSection]} · {formatBytes(asset.sizeBytes)}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 gap-0.5">
                <button
                  type="button"
                  className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-slate-100 hover:text-foreground"
                  onClick={() => void handleOpen(asset.id)}
                  title="열기"
                >
                  <ExternalLink className="size-3" />
                </button>
                <button
                  type="button"
                  className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-slate-100 hover:text-foreground"
                  onClick={() => void handleArchive(asset.id)}
                  title="보관"
                >
                  <Archive className="size-3" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-3 rounded-md border border-dashed border-border/50 bg-slate-50/60 py-4 text-center text-xs text-muted-foreground">
          첨부된 파일 없음
        </div>
      )}
    </section>
  );
}
