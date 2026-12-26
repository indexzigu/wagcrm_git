-- CreateTable
CREATE TABLE "CashBalanceEntry" (
    "id" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "asOf" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL DEFAULT 'SYSTEM',

    CONSTRAINT "CashBalanceEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CashBalanceEntry_asOf_idx" ON "CashBalanceEntry"("asOf");

-- EnableRowLevelSecurity
-- P6 「New Table ⇒ New RLS」 — 정책 0개(anon·authenticated 전면 거부). 계약: `rls-coverage.contract.test.ts`.
ALTER TABLE "CashBalanceEntry" ENABLE ROW LEVEL SECURITY;
