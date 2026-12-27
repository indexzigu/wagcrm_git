import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/api-auth";
import type { UserRole } from "@/lib/auth-roles";

/** 보관함 조회 라우트의 공통 틀 — 로그인 확인, 주소 값 확인, 실패 문구, 저장 금지. */
export function archiveRoute<T extends z.ZodType>(schema: T, read: (input: z.output<T>, viewer: UserRole) => Promise<unknown>) {
  return async function GET(request: Request) {
    const auth = await requireAuth();
    if (!auth.authenticated) return auth.response;
    const input = schema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!input.success) return NextResponse.json({ error: "대화를 찾을 수 없습니다." }, { status: 400 });
    try {
      return NextResponse.json(await read(input.data, auth.context.role), { headers: { "Cache-Control": "private, no-store" } });
    } catch (error) {
      console.error("[kakao-archive]", error);
      return NextResponse.json({ error: "대화를 불러오지 못했습니다." }, { status: 500 });
    }
  };
}

export const roomSchema = z.object({ source: z.enum(["KAKAO", "KAKAO_TXT"]), roomKey: z.string().min(1) });
