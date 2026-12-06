-- CreateTable
CREATE TABLE "ExternalOrderLine" (
    "id" TEXT NOT NULL,
    "salesCampaignId" TEXT NOT NULL,
    "uploadId" TEXT NOT NULL,
    "orderKey" TEXT NOT NULL,
    "lineKey" TEXT NOT NULL,
    "orderedAt" TIMESTAMP(3) NOT NULL,
    "optionLabel" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "amount" DECIMAL(65,30),
    "rawStatus" TEXT,
    "excluded" BOOLEAN NOT NULL DEFAULT false,
    "identityId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalOrderLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuyerIdentity" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "originRef" TEXT NOT NULL,
    "salesCampaignId" TEXT NOT NULL,
    "buyerNameEnc" TEXT NOT NULL DEFAULT '',
    "buyerPhoneEnc" TEXT NOT NULL DEFAULT '',
    "recipientNameEnc" TEXT NOT NULL DEFAULT '',
    "recipientPhoneEnc" TEXT NOT NULL DEFAULT '',
    "addressEnc" TEXT NOT NULL DEFAULT '',
    "zipCodeEnc" TEXT NOT NULL DEFAULT '',
    "naverMemberEnc" TEXT NOT NULL DEFAULT '',
    "orderedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BuyerIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuyerMatchKey" (
    "id" TEXT NOT NULL,
    "identityId" TEXT NOT NULL,
    "salesCampaignId" TEXT NOT NULL,
    "keyType" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "keyVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "BuyerMatchKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExternalOrderLine_salesCampaignId_idx" ON "ExternalOrderLine"("salesCampaignId");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalOrderLine_salesCampaignId_lineKey_key" ON "ExternalOrderLine"("salesCampaignId", "lineKey");

-- CreateIndex
CREATE INDEX "BuyerIdentity_salesCampaignId_idx" ON "BuyerIdentity"("salesCampaignId");

-- CreateIndex
CREATE UNIQUE INDEX "BuyerIdentity_source_originRef_key" ON "BuyerIdentity"("source", "originRef");

-- CreateIndex
CREATE INDEX "BuyerMatchKey_keyHash_idx" ON "BuyerMatchKey"("keyHash");

-- CreateIndex
CREATE INDEX "BuyerMatchKey_salesCampaignId_idx" ON "BuyerMatchKey"("salesCampaignId");

-- CreateIndex
CREATE UNIQUE INDEX "BuyerMatchKey_identityId_keyType_key" ON "BuyerMatchKey"("identityId", "keyType");

-- AddForeignKey
ALTER TABLE "ExternalOrderLine" ADD CONSTRAINT "ExternalOrderLine_salesCampaignId_fkey" FOREIGN KEY ("salesCampaignId") REFERENCES "SalesCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalOrderLine" ADD CONSTRAINT "ExternalOrderLine_identityId_fkey" FOREIGN KEY ("identityId") REFERENCES "BuyerIdentity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyerIdentity" ADD CONSTRAINT "BuyerIdentity_salesCampaignId_fkey" FOREIGN KEY ("salesCampaignId") REFERENCES "SalesCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyerMatchKey" ADD CONSTRAINT "BuyerMatchKey_identityId_fkey" FOREIGN KEY ("identityId") REFERENCES "BuyerIdentity"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- New tables get RLS (deployment.md "New Table => New RLS"; no policies, Prisma owner role bypasses)
ALTER TABLE "ExternalOrderLine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BuyerIdentity" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BuyerMatchKey" ENABLE ROW LEVEL SECURITY;
