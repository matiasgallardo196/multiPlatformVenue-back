# Configuración de Variables de Entorno

Para que el servidor funcione correctamente, necesitas configurar las variables de entorno.

## Crear archivo `.env.development`

Crea un archivo llamado `.env.development` en el directorio `multiPlatformVenue-back` con el siguiente contenido:

```env
# Database
DATABASE_URL=postgresql://usuario:password@localhost:5432/nombre_db

# Cloudinary
CLOUDINARY_CLOUD_NAME=tu_cloud_name
CLOUDINARY_API_KEY=tu_api_key
CLOUDINARY_API_SECRET=tu_api_secret
CLOUDINARY_UPLOAD_FOLDER=multiPlatformVenue/persons

# Supabase (REQUERIDO para autenticación)
SUPABASE_URL=https://tu-proyecto.supabase.co
SUPABASE_ANON_KEY=tu_clave_publica_anon
SUPABASE_SERVICE_ROLE_KEY=tu_clave_service_role_opcional

# CORS
CORS_ORIGIN=http://localhost:3000

# Server
PORT=3001
NODE_ENV=development

# Barring notices (n8n)
BAN_NOTICE_WEBHOOK_URL=https://n8n.example.com/webhook/banNotice
BAN_NOTICE_DOWNLOAD_URL=https://n8n.example.com/webhook/banNoticeDownload
BAN_NOTICE_SECRET=secreto_compartido_con_n8n
BACKEND_PUBLIC_URL=https://api.example.com
BAN_NOTICE_DRIVE_FOLDER_ID=id_de_la_carpeta_de_drive_del_entorno
BAN_NOTICE_BACKFILL_URL=https://n8n.example.com/webhook/banNoticeBackfill
AGENT_SECRET=secreto_del_agente_distinto_por_entorno
```

## Barring notices (n8n + Google Drive)

- `BAN_NOTICE_WEBHOOK_URL`: n8n recibe los eventos `ban.created` / `ban.approved`, genera el notice en Drive y manda el mail.
- `BACKEND_PUBLIC_URL`: URL pública de este back. Se envía a n8n como `noticeCallbackUrl` para que devuelva el ID del documento (`PATCH /banneds/:id/notice`).
- `BAN_NOTICE_DOWNLOAD_URL`: webhook de n8n que recibe `{ fileId }` y devuelve el PDF. Lo usa `GET /banneds/:id/notice`.
- `BAN_NOTICE_SECRET`: secreto compartido con n8n, enviado en el header `x-ban-notice-secret` en ambos sentidos. Tiene que ser el mismo en n8n.
- Antes de desplegar en producción correr `src/db/migrations/009-add-ban-notice.sql`.
- `BAN_NOTICE_DRIVE_FOLDER_ID`: carpeta de Drive donde n8n guarda los notices. **El Drive es compartido entre entornos**: dev usa `barring-dev` (`1t_--6zPO6bOITjtpXW8Q8b8YHJNBlcwT`) y prod `barring` (`1Czt38U571-dPxySF_TYH8ZXWMPwZ9pNQ`). Si no se define, n8n usa la de producción.
- `BAN_NOTICE_BACKFILL_URL`: webhook de n8n que usa el script de backfill.

### Backfill de notices de bans existentes

Genera (sin mandar mail) o vincula el notice de cada ban aprobado que no lo tiene. Busca primero en la carpeta del entorno por nombre (`Barring Notice- Nombre Apellido- dd-MM-yyyy`).

```bash
npm run backfill:ban-notices                       # simulación, no cambia nada
npm run backfill:ban-notices -- --apply --limit 5  # aplica a 5 bans
npm run backfill:ban-notices -- --apply            # aplica a todos
# Producción (exige confirmación explícita):
NODE_ENV=production npm run backfill:ban-notices -- --apply --confirm-production
```

Se niega a correr sin `BAN_NOTICE_DRIVE_FOLDER_ID`, y si apunta a la carpeta de producción exige `--confirm-production`.

## Agente de Telegram (n8n)

- `AGENT_SECRET`: secreto que n8n manda en el header `x-agent-secret` a los endpoints `/agent/...`. Distinto en dev y prod, y con el mismo valor en la credencial de n8n del entorno. Sin esta variable, `/agent` responde siempre 401.
- Antes de desplegar en producción correr `src/db/migrations/010-add-user-phone-telegram.sql`.
- Los tokens de los bots de Telegram y la API key de OpenAI viven solo en las credenciales de n8n.
- Workflow e instrucciones: `n8n/README.md`.

## Obtener Variables de Supabase

1. Ve a [https://supabase.com](https://supabase.com)
2. Inicia sesión y selecciona tu proyecto
3. Ve a **Settings** → **API**
4. Copia:
   - **Project URL** → `SUPABASE_URL`
   - **anon public** → `SUPABASE_ANON_KEY`
   - **service_role** (opcional) → `SUPABASE_SERVICE_ROLE_KEY`

## Ejecutar el Servidor

```bash
npm run start:dev
```

Si ves el warning:

```
⚠️  WARNING: Supabase environment variables not configured!
```

Significa que necesitas configurar las variables de Supabase en tu archivo `.env.development`.
