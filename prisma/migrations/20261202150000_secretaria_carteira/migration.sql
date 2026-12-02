-- Carteira e renovações da secretária (Wellington, 2026-12-02): avisos 30, 15 e 5 dias antes do vencimento
CREATE TABLE "SecretaryPolicy" (
    "id" TEXT NOT NULL,
    "client" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "product" TEXT NOT NULL DEFAULT 'outro',
    "insurer" TEXT,
    "number" TEXT,
    "item" TEXT,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3) NOT NULL,
    "premium" DOUBLE PRECISION,
    "owner" TEXT,
    "ownerPhone" TEXT,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ativa',
    "alerted" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "renewedAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SecretaryPolicy_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SecretaryPolicy_status_endsAt_idx" ON "SecretaryPolicy"("status", "endsAt");
