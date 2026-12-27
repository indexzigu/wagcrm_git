"use client";

import type { ReactNode } from "react";
import { useUserRole } from "@/hooks/use-user-role";

/** operator 에게는 그리지 않는다 — 눌러도 서버가 막는 버튼을 숨길 뿐, 경계는 `operator-routes.ts` 다. */
export function AdminOnly({ children }: { children: ReactNode }) {
  return useUserRole() === "operator" ? null : children;
}
