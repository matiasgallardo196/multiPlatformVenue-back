-- Vinculación de usuarios con el bot de Telegram.
-- phone: formato E.164 (+61412345678), lo carga un head-manager/admin desde la web.
-- telegramUserId: lo guarda el back cuando el usuario comparte su contacto con el bot.

ALTER TABLE "users"
ADD COLUMN IF NOT EXISTS "phone" VARCHAR(32) NULL UNIQUE;

ALTER TABLE "users"
ADD COLUMN IF NOT EXISTS "telegramUserId" VARCHAR(32) NULL UNIQUE;
