"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CrmShell } from "@/components/crm/crm-shell";
import { cn } from "@/lib/utils";

export const ASSET_SECTIONS = [
  { href: "/assets/archive", label: "캠페인 자료" },
  { href: "/assets/price-sheets", label: "가격표" },
  { href: "/assets/katalk", label: "카톡 기록" },
  { href: "/assets/inbox", label: "미분류 레퍼런스" },
  { href: "/admin/stories", label: "스토리 분류함" },
] as const;

/**
 * 자료 다섯 화면의 공통 틀. 화면을 오가는 탭 줄이 늘 같은 자리에 있어 「캠페인 자료」로 돌아가는 링크를
 * 화면마다 따로 두지 않는다. 제목과 설명을 여기에 더하지 말 것(페이지 머리 금지 방침).
 */
export function AssetSectionShell({
  children,
  fill = false,
}: {
  children: ReactNode;
  /** 본문이 화면 높이를 채우고 안에서 스크롤하는 화면(카톡 기록)에서 켠다. */
  fill?: boolean;
}) {
  const pathname = usePathname() ?? "";
  return (
    <CrmShell>
      <div className={cn("flex flex-col", fill ? "h-full" : "min-h-full")}>
        <nav
          aria-label="자료 종류"
          className="sticky top-0 z-20 flex shrink-0 gap-1 overflow-x-auto border-b border-border bg-ground px-5 pt-3 md:px-8"
        >
          {ASSET_SECTIONS.map((section) => {
            const active = pathname === section.href || pathname.startsWith(`${section.href}/`);
            return (
              <Link
                key={section.href}
                href={section.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px flex h-9 shrink-0 items-center border-b-2 px-3 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring",
                  active
                    ? "border-primary font-bold text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {section.label}
              </Link>
            );
          })}
        </nav>
        {children}
      </div>
    </CrmShell>
  );
}
