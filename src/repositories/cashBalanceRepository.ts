import { getPrisma } from "@/lib/prisma";

/** 오너가 적은 통장 잔액. 고치지 않고 새 줄을 쌓는다 — 가장 최근 줄이 지금 잔액이다. */
export const cashBalanceRepository = {
  findLatest() {
    return getPrisma().cashBalanceEntry.findFirst({
      orderBy: { asOf: "desc" },
      select: { amount: true, asOf: true },
    });
  },
  create(amount: number, createdBy: string) {
    return getPrisma().cashBalanceEntry.create({ data: { amount, createdBy } });
  },
};
