import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/api-auth";
import type { AuthContext } from "@/lib/auth-context";
import { getPrisma } from "@/lib/prisma";
import { getCrmUsers } from "@/lib/user-registry";

type Params = { params: Promise<{ id: string }> };

// GET /api/campaigns/[id]/notes — 노트 목록 조회
export async function GET(_req: NextRequest, { params }: Params) {
  const { id } = await params;
  const prisma = getPrisma();
  const notes = await prisma.campaignNote.findMany({
    where: { campaignId: id },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json({
    notes: notes.map((note) => ({
      id: note.id,
      campaignId: note.campaignId,
      content: note.content,
      actor: note.actor,
      actorName: note.actorName,
      createdAt: note.createdAt.toISOString(),
    })),
  });
}

const NAME_LOOKUP_TIMEOUT_MS = 2000;

/** 화면에 보일 작성자 이름. 계정 목록을 못 읽거나 늦으면 메모 저장을 막지 않고 이메일 앞부분을 쓴다. */
async function authorNameOf(auth: AuthContext): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("시간 초과")), NAME_LOOKUP_TIMEOUT_MS);
  });
  const users = await Promise.race([getCrmUsers(), timeout])
    .catch((error: unknown) => {
      console.warn("[campaign-notes] 작성자 이름 조회 실패", error);
      return [];
    })
    .finally(() => clearTimeout(timer));
  return users.find((user) => user.id === auth.userId)?.displayName.trim() || auth.email.split("@")[0];
}

// POST /api/campaigns/[id]/notes — 노트 추가
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAuth();
  if (!auth.authenticated) return auth.response;

  const { id } = await params;
  const { content } = (await req.json()) as { content?: string };

  if (!content?.trim()) {
    return NextResponse.json({ error: "내용을 입력해주세요." }, { status: 400 });
  }

  const prisma = getPrisma();
  const note = await prisma.campaignNote.create({
    data: {
      campaignId: id,
      content: content.trim(),
      actor: auth.context.email,
      actorName: await authorNameOf(auth.context),
    },
  });

  return NextResponse.json({
    id: note.id,
    campaignId: note.campaignId,
    content: note.content,
    actor: note.actor,
    actorName: note.actorName,
    createdAt: note.createdAt.toISOString(),
  });
}

// DELETE /api/campaigns/[id]/notes?noteId=xxx — 노트 삭제
export async function DELETE(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const noteId = req.nextUrl.searchParams.get("noteId");

  if (!noteId) {
    return NextResponse.json({ error: "noteId가 필요합니다." }, { status: 400 });
  }

  const prisma = getPrisma();
  const existing = await prisma.campaignNote.findFirst({
    where: {
      id: noteId,
      campaignId: id,
    },
    select: {
      id: true,
    },
  });

  if (!existing) {
    return NextResponse.json({ error: "노트를 찾을 수 없습니다." }, { status: 404 });
  }

  await prisma.campaignNote.delete({
    where: {
      id: noteId,
    },
  });
  return NextResponse.json({ ok: true });
}
