-- Borradores de ban que arma el bot de Telegram antes de que el usuario confirme.
-- Un solo borrador abierto por usuario; vencen a las 24 h (se marcan al leerlos).

CREATE TABLE IF NOT EXISTS "ban_drafts" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "createdByUserId" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "channel" VARCHAR(16) NOT NULL DEFAULT 'telegram',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "status" VARCHAR(16) NOT NULL DEFAULT 'open'
    CHECK ("status" IN ('open', 'confirmed', 'cancelled', 'expired')),
  "version" INTEGER NOT NULL DEFAULT 1,
  "bannedId" UUID NULL REFERENCES "banned"("id") ON DELETE SET NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "expiresAt" TIMESTAMPTZ NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "ban_drafts_one_open_per_user"
  ON "ban_drafts" ("createdByUserId") WHERE "status" = 'open';
