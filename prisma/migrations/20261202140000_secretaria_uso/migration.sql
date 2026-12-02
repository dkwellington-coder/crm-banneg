-- Medidor de uso da secretária (Wellington, 2026-12-02): custo da IA por pedido e por pessoa
CREATE TABLE "SecretaryUsage" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "chatId" TEXT NOT NULL,
    "person" TEXT,
    "phone" TEXT,
    "role" TEXT,
    "model" TEXT NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 1,
    "input" INTEGER NOT NULL DEFAULT 0,
    "output" INTEGER NOT NULL DEFAULT 0,
    "cacheRead" INTEGER NOT NULL DEFAULT 0,
    "cacheWrite" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    CONSTRAINT "SecretaryUsage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SecretaryUsage_at_idx" ON "SecretaryUsage"("at");
CREATE INDEX "SecretaryUsage_phone_at_idx" ON "SecretaryUsage"("phone", "at");
