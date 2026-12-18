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
```

## Barring notices (n8n + Google Drive)

- `BAN_NOTICE_WEBHOOK_URL`: n8n recibe los eventos `ban.created` / `ban.approved`, genera el notice en Drive y manda el mail.
- `BACKEND_PUBLIC_URL`: URL pública de este back. Se envía a n8n como `noticeCallbackUrl` para que devuelva el ID del documento (`PATCH /banneds/:id/notice`).
- `BAN_NOTICE_DOWNLOAD_URL`: webhook de n8n que recibe `{ fileId }` y devuelve el PDF. Lo usa `GET /banneds/:id/notice`.
- `BAN_NOTICE_SECRET`: secreto compartido con n8n, enviado en el header `x-ban-notice-secret` en ambos sentidos. Tiene que ser el mismo en n8n.
- Antes de desplegar en producción correr `src/db/migrations/009-add-ban-notice.sql`.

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
