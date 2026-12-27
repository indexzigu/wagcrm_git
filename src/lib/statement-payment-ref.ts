// 정산서 메일에서 읽은 공급사 대금 기안의 모양 — **순수 모듈**(결재함 카드도 import 한다. Prisma·node 의존 금지).
import { z } from "zod";

/** 정산서 메일 수집이 기안을 올릴 때 쓰는 createdBy — 사람 승인자와 겹치지 않는다(self-approval 게이트). */
export const STATEMENT_MAIL_CREATED_BY = "SYSTEM_STATEMENT_MAIL";

export const STATEMENT_PAYMENT_ACTION = "apply_statement_payment";

const YMD = z.string().date();
const KRW = z.number().int().nonnegative();

export const applyStatementPaymentArgsSchema = z
  .object({
    /** 그룹 캠페인이면 그룹 id — 승인할 때 구성이 그대로인지 본다 */
    groupId: z.string().min(1).nullable(),
    /** 정산서에 적힌 대금의 합 */
    totalKrw: z.number().int().positive(),
    /** 캠페인마다 넣을 물품대금 — 합이 totalKrw */
    members: z.array(z.object({ campaignId: z.string().min(1), name: z.string(), goodsCostKrw: KRW }).strict()).min(1).max(30),
    /** 넣을 지급 예정일. null = 정산서에서 못 읽음(날짜는 그대로 둔다) */
    payoutDate: YMD.nullable(),
    /** 기안할 때 적혀 있던 지급 예정일 */
    expectedPayoutDate: YMD.nullable(),
    /** 정산서 달별 내역 */
    lines: z
      .array(z.object({ yearMonth: z.string().regex(/^\d{4}-\d{2}$/), amountKrw: KRW, dueDate: YMD.nullable(), label: z.string() }).strict())
      .min(1),
    /** 정산서의 셀러 이름이 캠페인 셀러와 같았는가 */
    sellerMatched: z.boolean(),
  })
  .strict()
  .refine((v) => v.members.reduce((sum, m) => sum + m.goodsCostKrw, 0) === v.totalKrw, { message: "캠페인별 금액의 합이 총액과 다릅니다." })
  .refine((v) => v.lines.reduce((sum, l) => sum + l.amountKrw, 0) === v.totalKrw, { message: "정산서 내역의 합이 총액과 다릅니다." })
  .refine((v) => v.groupId !== null || v.members.length === 1, { message: "그룹이 아닌 캠페인은 하나여야 합니다." })
  .refine((v) => new Set(v.members.map((m) => m.campaignId)).size === v.members.length, { message: "같은 캠페인이 두 번 있습니다." });

export type ApplyStatementPaymentArgs = z.infer<typeof applyStatementPaymentArgsSchema>;
