"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeftIcon, SearchIcon } from "lucide-react";
import { CrmShell } from "@/components/crm/crm-shell";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { KatalkArchiveTab } from "./archive-tab";
import { KatalkUploadTab } from "./upload-tab";
import { KatalkManageTab } from "./manage-tab";
import { useUserRole } from "@/hooks/use-user-role";

const TAB_CLASS =
  "h-9 rounded-none border-0 border-b-2 border-transparent bg-transparent px-3 text-xs text-muted-foreground shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:font-bold data-[state=active]:text-foreground data-[state=active]:shadow-none!";
const MIN_SEARCH_LENGTH = 2;
const SEARCH_DELAY_MS = 300;

export function KatalkPage() {
  // 대화 보관함과 「방 관리」는 관리자 전용이다. operator 에게는 업로드만 남긴다.
  const role = useUserRole();
  const [tab, setTab] = React.useState("talk");
  const [typed, setTyped] = React.useState("");
  const [query, setQuery] = React.useState("");

  // 글자를 칠 때마다 찾지 않고 손이 멈추면 찾는다.
  React.useEffect(() => {
    const next = typed.trim();
    const timer = setTimeout(() => setQuery(next.length >= MIN_SEARCH_LENGTH ? next : ""), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);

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

  // 볼 것이 업로드 하나뿐이면 탭 껍데기도 뺀다.
  if (role === "operator") {
    return (
      <CrmShell>
        <div className="flex flex-col gap-2 p-6 md:p-8">
          <div className="flex justify-end">{backLink}</div>
          <KatalkUploadTab />
        </div>
      </CrmShell>
    );
  }

  return (
    <CrmShell>
      <div className="flex h-full min-h-[32rem] w-full flex-col px-5 pb-5 pt-5 md:px-8">
        <Tabs value={tab} onValueChange={setTab} className="min-h-0 flex-1 gap-0 rounded-2xl border border-border bg-card shadow-ambient">
          <div data-testid="katalk-toolbar" className="flex min-h-12 shrink-0 flex-wrap items-center gap-4 border-b border-border px-5 py-3">
            <TabsList className="mr-auto h-9 bg-transparent p-0">
              <TabsTrigger value="talk" className={TAB_CLASS}>대화</TabsTrigger>
              <TabsTrigger value="upload" className={TAB_CLASS}>업로드</TabsTrigger>
              <TabsTrigger value="manage" className={TAB_CLASS}>방 관리</TabsTrigger>
            </TabsList>
            {tab === "talk" && (
              <InputGroup className="h-9 rounded-lg border border-slate-200 bg-white shadow-soft-sm sm:w-72">
                <InputGroupAddon>
                  <SearchIcon aria-hidden className="size-4 text-muted-foreground" />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                  placeholder="모든 방에서 대화·파일 찾기"
                  aria-label="모든 방에서 대화·파일 찾기"
                  title="두 글자부터 찾습니다"
                  maxLength={100}
                  className="h-full text-xs md:text-xs"
                />
              </InputGroup>
            )}
            {backLink}
          </div>
          {/* 역할이 확정되기 전에는 관리자 전용 조회를 쏘지 않는다(use-user-role.ts). */}
          <TabsContent value="talk" className="flex min-h-0 flex-col">
            {role === "admin" && <KatalkArchiveTab query={query} />}
          </TabsContent>
          <TabsContent value="upload" className="min-h-0 overflow-y-auto p-5 [scrollbar-gutter:stable]">
            <KatalkUploadTab />
          </TabsContent>
          <TabsContent value="manage" className="min-h-0 overflow-y-auto p-5 [scrollbar-gutter:stable]">
            <KatalkManageTab />
          </TabsContent>
        </Tabs>
      </div>
    </CrmShell>
  );
}
