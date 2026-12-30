"use client";

import * as React from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon, SearchIcon } from "lucide-react";
import { CrmShell } from "@/components/crm/crm-shell";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { KatalkArchiveTab, type ArchiveSpot } from "./archive-tab";
import { KatalkFilesTab } from "./files-tab";
import { KatalkUploadTab } from "./upload-tab";
import { KatalkManageTab } from "./manage-tab";
import { useUserRole } from "@/hooks/use-user-role";

const TAB_CLASS =
  "h-9 rounded-none border-0 border-b-2 border-transparent bg-transparent px-3 text-xs text-muted-foreground shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:font-bold data-[state=active]:text-foreground data-[state=active]:shadow-none!";
const SEARCH_LABELS = { talk: "모든 방에서 대화·파일 찾기", files: "파일 이름 찾기" };
type SearchTab = keyof typeof SEARCH_LABELS;
const NO_SEARCH: Record<SearchTab, string> = { talk: "", files: "" };
const toQuery = (typed: string) => (typed.trim().length >= MIN_SEARCH_LENGTH ? typed.trim() : "");
const MIN_SEARCH_LENGTH = 2;
const SEARCH_DELAY_MS = 300;

export function KatalkPage() {
  // 「방 관리」는 관리자 전용이다. operator 에게는 탭을 뺀다.
  const isOperator = useUserRole() === "operator";
  const [tab, setTab] = React.useState("talk");
  const [spot, setSpot] = React.useState<ArchiveSpot>();
  const [filesVisited, setFilesVisited] = React.useState(false);
  // 찾는 말은 탭마다 따로 둔다(대화 전체 / 파일 이름).
  const [typed, setTyped] = React.useState(NO_SEARCH);
  const [query, setQuery] = React.useState(NO_SEARCH);
  const queryClient = useQueryClient();

  const changeTab = (next: string) => {
    // 올린 대화와 바꾼 방 상태가 대화·파일 탭에 바로 보이게 한다.
    if (tab === "upload" || tab === "manage") void queryClient.invalidateQueries({ queryKey: ["kakao-archive"] });
    if (next === "files") setFilesVisited(true);
    setSpot(undefined);
    setTab(next);
  };

  // 파일을 받은 대화로 간다. 대화 탭에서 찾던 말이 남아 있으면 검색 결과가 그 대화를 가린다.
  const openFile = React.useCallback((at: ArchiveSpot) => {
    setSpot(at);
    setTyped((current) => ({ ...current, talk: "" }));
    setQuery((current) => ({ ...current, talk: "" }));
    setTab("talk");
  }, []);

  // 글자를 칠 때마다 찾지 않고 손이 멈추면 찾는다.
  React.useEffect(() => {
    const timer = setTimeout(() => setQuery({ talk: toQuery(typed.talk), files: toQuery(typed.files) }), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const searchTab: SearchTab | null = tab === "talk" || tab === "files" ? tab : null;

  // 페이지 머리(제목·설명)는 두지 않는다 — 오너 디자인 방침(2026-10-21). 「캠페인 자료」로 돌아가는
  // 링크는 탭줄 오른쪽 끝이 소유한다(탭이 이 화면의 첫 도구줄이다).
  const backLink = (
    <Link
      href="/assets/archive"
      className="inline-flex w-fit shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
    >
      <ArrowLeftIcon className="size-3.5" />
      캠페인 자료
    </Link>
  );

  return (
    <CrmShell>
      <div className="flex h-full min-h-[32rem] w-full flex-col px-5 pb-5 pt-5 md:px-8">
        <Tabs value={tab} onValueChange={changeTab} className="min-h-0 flex-1 gap-0 rounded-2xl border border-transparent bg-card shadow-ambient">
          <div data-testid="katalk-toolbar" className="flex min-h-12 shrink-0 flex-wrap items-center gap-4 border-b border-border px-5 py-3">
            <TabsList className="mr-auto h-9 bg-transparent p-0 shadow-none">
              <TabsTrigger value="talk" className={TAB_CLASS}>대화</TabsTrigger>
              <TabsTrigger value="files" className={TAB_CLASS}>파일</TabsTrigger>
              <TabsTrigger value="upload" className={TAB_CLASS}>업로드</TabsTrigger>
              {!isOperator && <TabsTrigger value="manage" className={TAB_CLASS}>방 관리</TabsTrigger>}
            </TabsList>
            {searchTab && (
              <InputGroup className="h-9 rounded-lg border border-well-edge bg-well shadow-well sm:w-72">
                <InputGroupAddon>
                  <SearchIcon aria-hidden className="size-4 text-muted-foreground" />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  value={typed[searchTab]}
                  onChange={(event) => setTyped({ ...typed, [searchTab]: event.target.value })}
                  placeholder={SEARCH_LABELS[searchTab]}
                  aria-label={SEARCH_LABELS[searchTab]}
                  title="두 글자부터 찾습니다"
                  maxLength={100}
                  className="h-full text-xs md:text-xs md:text-xs"
                />
              </InputGroup>
            )}
            {backLink}
          </div>
          <TabsContent value="talk" className="flex min-h-0 flex-col">
            <KatalkArchiveTab query={query.talk} initial={spot} />
          </TabsContent>
          {/* 파일을 열어 보고 돌아와도 고른 업체·종류와 보던 자리가 남게 한 번 연 뒤로는 숨기기만 한다. */}
          <TabsContent value="files" forceMount={filesVisited || undefined} className="flex min-h-0 flex-col data-[state=inactive]:hidden">
            <KatalkFilesTab query={query.files} onOpen={openFile} />
          </TabsContent>
          <TabsContent value="upload" className="min-h-0 overflow-y-auto p-5 [scrollbar-gutter:stable]">
            <KatalkUploadTab />
          </TabsContent>
          {!isOperator && (
            <TabsContent value="manage" className="min-h-0 overflow-y-auto p-5 [scrollbar-gutter:stable]">
              <KatalkManageTab />
            </TabsContent>
          )}
        </Tabs>
      </div>
    </CrmShell>
  );
}
