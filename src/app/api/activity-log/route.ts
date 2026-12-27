import { NextRequest, NextResponse } from "next/server";
import { getPrisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/api-auth";
import { getAuthContext } from "@/lib/auth-context";
import { FIELD_LABELS } from "@/lib/field-labels";
import { SELLER_IDENTITY_FIELDS } from "@/lib/operator-limits";
import { createMemoSchema } from "@/lib/validations/activity-log";
import { recordActivityMemo } from "@/lib/activity-log";
import { AUDIT_FIELD_LABEL } from "@/lib/resident-number-audit";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const entityType = searchParams.get("entityType");
  const entityId = searchParams.get("entityId");
  const typeFilter = searchParams.get("type");
  const limit = parseInt(searchParams.get("limit") || "50", 10);
  const offset = parseInt(searchParams.get("offset") || "0", 10);

  if (!entityType || !entityId) {
    return NextResponse.json(
      { error: "entityType and entityId are required query parameters" },
      { status: 400 },
    );
  }

  const where: Record<string, unknown> = { entityType, entityId };
  if (typeFilter) {
    where.type = typeFilter;
  }

  // 실명·주민등록번호가 바뀐 기록에는 그 값이 남아 있다.
  if (entityType === "SELLER" && (await getAuthContext())?.role === "operator") {
    const identityNames = [...SELLER_IDENTITY_FIELDS, ...SELLER_IDENTITY_FIELDS.flatMap((field) => FIELD_LABELS[field] || []), AUDIT_FIELD_LABEL];
    where.OR = [{ fieldName: null }, { fieldName: { notIn: identityNames } }];
  }

  const [entries, total] = await Promise.all([
    getPrisma().activityLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    getPrisma().activityLog.count({
      where,
    }),
  ]);

  return NextResponse.json({ entries, total });
}

export async function POST(request: Request) {
  const auth = await requireAuth();
  if (!auth.authenticated) return auth.response;

  const parsed = createMemoSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { entityType, entityId, content } = parsed.data;
  const entry = await recordActivityMemo(entityType, entityId, content, auth.context.email);
  return NextResponse.json(entry, { status: 201 });
}
