-- FKC-01: product entitlements (additive; existing tenants keep PazarVision, get no FaturaKes Cloud).
ALTER TABLE "tenants" ADD COLUMN "pazarvision_enabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "tenants" ADD COLUMN "faturakes_plan" TEXT;
