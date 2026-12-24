-- AlterTable
ALTER TABLE "Deal" ADD COLUMN     "officialMallUrl" TEXT;

-- CreateTable
CREATE TABLE "ChannelPriceRecord" (
    "id" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "mall" TEXT,
    "price" INTEGER NOT NULL,
    "shippingFee" INTEGER,
    "url" TEXT,
    "observedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChannelPriceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChannelPriceRecord_dealId_observedAt_idx" ON "ChannelPriceRecord"("dealId", "observedAt");

-- AddForeignKey
ALTER TABLE "ChannelPriceRecord" ADD CONSTRAINT "ChannelPriceRecord_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- EnableRowLevelSecurity
-- P6 「New Table ⇒ New RLS」 — 정책 0개(anon·authenticated 전면 거부). 계약: `rls-coverage.contract.test.ts`.
ALTER TABLE "ChannelPriceRecord" ENABLE ROW LEVEL SECURITY;
