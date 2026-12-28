"use client";

import * as React from "react";
import Link from "next/link";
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
const SEARCH_LABELS: Record<string, string | undefined> = { talk: "모든 방에서 대화·파일 찾기", files: "파일 이름 찾기" };
const MIN_SEARCH_LENGTH = 2;
const SEARCH_DELAY_MS = 300;

export function KatalkPage() {
  // 「방 관리」는 관리자 전용이다. operator 에게는 탭을 뺀다.
  const isOperator = useUserRole() === "operator";
  const [tab, setTab] = React.useState("talk");
  const [spot, setSpot] = React.useState<ArchiveSpot>();
  const [typed, setTyped] = React.useState("");
  const [query, setQuery] = React.useState("");

  // 찾던 말은 탭마다 뜻이 달라(대화 전체 / 파일 이름) 탭을 옮기면 비운다. 직접 옮기면 넘어온 자리도 잊는다.
  const openTab = (next: string, at?: ArchiveSpot) => {
    setTab(next);
    setSpot(at);
    setTyped("");
    setQuery("");
  };

  // 글자를 칠 때마다 찾지 않고 손이 멈추면 찾는다.
  React.useEffect(() => {
    const next = typed.trim();
    const timer = setTimeout(() => setQuery(next.length >= MIN_SEARCH_LENGTH ? next : ""), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const openFile = React.useCallback((at: ArchiveSpot) => openTab("talk", at), []);
  const searchLabel = SEARCH_LABELS[tab];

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
        <Tabs value={tab} onValueChange={(next) => openTab(next)} className="min-h-0 flex-1 gap-0 rounded-2xl border border-border bg-card shadow-ambient">
          <div data-testid="katalk-toolbar" className="flex min-h-12 shrink-0 flex-wrap items-center gap-4 border-b border-border px-5 py-3">
            <TabsList className="mr-auto h-9 bg-transparent p-0">
              <TabsTrigger value="talk" className={TAB_CLASS}>대화</TabsTrigger>
              <TabsTrigger value="files" className={TAB_CLASS}>파일</TabsTrigger>
              <TabsTrigger value="upload" className={TAB_CLASS}>업로드</TabsTrigger>
              {!isOperator && <TabsTrigger value="manage" className={TAB_CLASS}>방 관리</TabsTrigger>}
            </TabsList>
            {searchLabel && (
              <InputGroup className="h-9 rounded-lg border border-slate-200 bg-white shadow-soft-sm sm:w-72">
                <InputGroupAddon>
                  <SearchIcon aria-hidden className="size-4 text-muted-foreground" />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                  placeholder={searchLabel}
                  aria-label={searchLabel}
                  title="두 글자부터 찾습니다"
                  maxLength={100}
                  className="h-full text-xs md:text-xs"
                />
              </InputGroup>
            )}
            {backLink}
          </div>
          <TabsContent value="talk" className="flex min-h-0 flex-col">
            <KatalkArchiveTab query={query} initial={spot} />
          </TabsContent>
          <TabsContent value="files" className="flex min-h-0 flex-col">
            <KatalkFilesTab query={query} onOpen={openFile} />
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
