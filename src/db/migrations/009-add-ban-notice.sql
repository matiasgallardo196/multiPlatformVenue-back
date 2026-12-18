-- Migración para guardar la referencia al barring notice (Google Doc en Drive) de cada ban

ALTER TABLE "banned"
ADD COLUMN IF NOT EXISTS "noticeFileId" VARCHAR(255) NULL;

ALTER TABLE "banned"
ADD COLUMN IF NOT EXISTS "noticeGeneratedAt" TIMESTAMPTZ NULL;
