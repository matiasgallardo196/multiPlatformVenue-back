# Agente de Telegram, fase 4 (crear ban): plan de implementación

> **Para agentes:** sub-skill requerida: superpowers:subagent-driven-development o superpowers:executing-plans. Los pasos usan checkboxes (`- [ ]`).

**Objetivo:** un MANAGER o superior reporta un incidente por texto o audio, el bot pide lo que falta y fotos, muestra un resumen armado por el back y, solo al tocar **Confirm**, queda creado el ban con `channel: telegram`.

**Arquitectura:** el back guarda un borrador por usuario (`ban_drafts`), lo valida y arma el resumen; el modelo solo completa campos con herramientas. Confirmar y cancelar son ramas de n8n sin IA disparadas por botones. Dos PRs: parte A (back) y parte B (workflow).

**Tecnología:** NestJS 11 + TypeORM (Neon), class-validator, Cloudinary (subida firmada desde el back), n8n (HTTP tools del agente, Telegram, Code nodes).

**Spec:** `docs/superpowers/specs/2026-12-18-telegram-agent-design.md`, secciones 5.4–5.7 y fase 4 de la sección 6.

## Restricciones globales

- El modelo **nunca** confirma: no existe herramienta de confirmar. Solo el botón llama `POST /agent/drafts/:id/confirm`.
- Lo que se confirma es el resumen del back, con la `version` del botón: si el borrador cambió, la confirmación se rechaza.
- El ban se crea con `BannedService.create` (mismas reglas de aprobación que la web): MANAGER deja todo pendiente; HEAD_MANAGER aprueba su local; ADMIN todo. STAFF no crea (403).
- Los tokens de Telegram están **solo** en n8n: el back nunca descarga de Telegram.
- Ninguna foto de ID se guarda: una foto solo se sube si el usuario tocó "Add to the person" con un borrador abierto.
- Workflow sin ejecuciones guardadas (prenderlo solo para depurar y después borrar las ejecuciones).
- Rama `feature/telegram-agent-create-ban` desde `dev` → PR a `dev`. Migración nueva `011-add-ban-drafts.sql`; en prod se corre solo con el OK del usuario.

## Decisiones tomadas en este plan (corregibles)

- **Fotos (cambia la spec 5.4):** como el back no tiene el token del bot, n8n descarga la foto de Telegram y la manda al back en `multipart` (`POST /agent/drafts/:id/photos`, campo `photo`); el back la sube a Cloudinary con firma (`CLOUDINARY_*` ya existen).
- **Endpoints del borrador "actual":** el modelo usa `POST /agent/drafts` y `PATCH /agent/drafts/current` (sin id), porque la memoria del agente se borra tras cada consulta y perdería el id. Fotos, confirmar y cancelar usan el id (van en botones).
- **`GET /agent/ban-options`** reemplaza a `GET /agent/places`: devuelve locales y motivos (`BAN_MOTIVES`, la misma lista que la web). Los motivos se validan contra esa lista.
- **Valores por defecto visibles en el resumen:** `startingDate` = hoy en Australia/Sydney; `placeIds` = el local del usuario (como la web). El usuario los ve y puede cambiarlos antes de confirmar.
- **Idioma del resumen:** header `x-agent-language: en|es` (lo fija n8n desde el nodo `Language`, nunca el modelo); por defecto inglés.
- **Fotos de una persona existente:** solo si el usuario puede editarla en la web (ADMIN o local dueño); si no, el endpoint de fotos responde 403 con `Only the venue that created this person can add photos.` Máximo 5 fotos por borrador, JPEG/PNG/WebP, hasta 10 MB.
- **Persona nueva:** se crea al confirmar, con `notes: 'channel: telegram'` en su historial; su id queda en el borrador, así un reintento tras un error (p. ej. número de incidente repetido) no la duplica.
- **El resumen reemplaza la respuesta del modelo** cuando el borrador está completo, para que el usuario confirme exactamente el texto del back.
- **Datos de botones (≤ 64 bytes):** `c:<lang>:<draftId>:<version>` (Confirm), `x:<lang>:<draftId>` (Cancel), `f:y:<lang>:<draftId>` y `f:n:<lang>` (foto con borrador abierto).

## Review Focus

1. Tocar Confirm dos veces, o un Confirm viejo tras corregir un dato → un solo ban, y el viejo responde que el borrador cambió.
2. Número de incidente repetido al confirmar → mensaje claro, el borrador sigue abierto y una persona nueva no se crea dos veces.
3. La persona ya tiene ban activo en un local elegido → el resumen lo dice (y no ofrece Confirm si `create` rechazaría todo).
4. Foto sin borrador abierto → sigue siendo una consulta y no se guarda.
5. Un STAFF pide crear un ban → el bot dice que no puede, sin crear borrador.

---

## Parte A — back

### Task 1: Tabla `ban_drafts`, motivos y `channel` en el historial

**Files:**
- Create: `src/db/migrations/011-add-ban-drafts.sql`, `src/shared/entities/banDraft.entity.ts`, `src/shared/ban-motives.ts`
- Modify: `src/module/banned/banned.service.ts`, `src/module/person/person.service.ts`, `src/module/banned/banned.service.spec.ts`

**Interfaces:**
- Produces: entidad `BanDraft { id: uuid; createdByUserId: uuid; channel: 'telegram'; data: BanDraftData (jsonb); status: 'open'|'confirmed'|'cancelled'|'expired'; version: int (default 1); bannedId: uuid|null; createdAt; updatedAt; expiresAt }`; `BAN_MOTIVES: readonly string[]` (copia exacta de `BAN_MOTIVES` en `multiPlatformVenue-front/components/banned/motive-select.tsx`); `BannedService.create(data, userId, channel?: 'web'|'telegram')`; `PersonService.create(data, userId, channel?: 'web'|'telegram')`.
- `BanDraftData`: `personId?`, `newPerson?: { name; lastName?; nickname?; gender: 'Male'|'Female' }`, `incidentNumber?`, `startingDate?`/`endingDate?` (`YYYY-MM-DD`), `motive?: string[]`, `incidentReport?`, `peopleInvolved?`, `actionTaken?`, `policeNotified?`, `policeNotifiedDate?`, `policeNotifiedTime?`, `policeNotifiedEvent?`, `placeIds?: string[]`, `photoUrls?: string[]`, `createdPersonId?`.

- [ ] **Step 1:** Arreglar el armado de `banned.service.spec.ts` (hoy fallan 5 tests porque al módulo de prueba le faltan `PersonPlaceAccessRepository`, `PlaceSettingsRepository` y `HttpService`). Run: `npx jest src/module/banned/banned.service.spec.ts`. Expected: 5/5 PASS, sin tocar la lógica.
- [ ] **Step 2: Test que falla:** `it('registra el canal telegram en el historial de creación')`: con el armado de "should allow create when no active ban", llamar `create(dto, userId, 'telegram')` y esperar `bannedHistoryRepository.create` con `details` que contiene `channel: 'telegram'`; con `create(dto, userId)`, `details` sin `channel`.
- [ ] **Step 3:** Run el spec. Expected: FAIL en ese test.
- [ ] **Step 4:** Agregar el parámetro `channel` a `BannedService.create` (solo agrega `details.channel` cuando es `'telegram'`) y a `PersonService.create` (`notes: 'channel: telegram'` en `recordHistory`). Escribir la migración (`CREATE TABLE IF NOT EXISTS "ban_drafts"` con índice parcial único `("createdByUserId") WHERE status = 'open'`), la entidad y `BAN_MOTIVES`.
- [ ] **Step 5:** Run `npx jest src/module/banned src/module/person`. Expected: PASS. Correr la migración en la rama dev de Neon (`br-wild-snow-afggb6vn`) y verificar la tabla.
- [ ] **Step 6:** Commit `feat(agent): ban drafts table and telegram channel in history`.

### Task 2: Resumen del borrador (función pura)

**Files:**
- Create: `src/module/agent/ban-draft-summary.ts`, `src/module/agent/ban-draft-summary.spec.ts`

**Interfaces:**
- Produces: `summarizeDraft(input: DraftSummaryInput, lang: 'en'|'es'): { missing: string[]; problems: string[]; notes: string[]; canConfirm: boolean; text: string }`.
- `DraftSummaryInput`: `data: BanDraftData`, `person: { fullName; nickname; photoCount } | null`, `places: { id; name }[]` (los elegidos), `activeBanPlaceNames: string[]` (locales elegidos donde ya hay ban activo), `blockingConflict: string | null` (el mensaje con que `create` rechazaría todo), `incidentNumberTaken: boolean`, `todaySydney: string`.

- [ ] **Step 1: Tests que fallan**, uno por regla:
  - `missing`: sin persona → `['person']`; con `policeNotified: true` sin fecha/hora/evento → incluye `policeNotifiedDate`, `policeNotifiedTime`, `policeNotifiedEvent`. Campos requeridos: `person`, `incidentNumber`, `endingDate`, `motive`, `incidentReport`, `policeNotified`, `placeIds`.
  - `problems`: motivo fuera de `BAN_MOTIVES`; `endingDate` < `startingDate`; `incidentNumberTaken`; `blockingConflict` → cada uno un texto; `canConfirm` false.
  - `notes`: `activeBanPlaceNames: ['Royal Hotel']` con otro local elegido → nota `Royal Hotel: already banned there, it will not be added.` y `canConfirm` sigue true.
  - `text` completo en inglés contiene, en este orden, `Person:`, `Incident number:`, `From:`, `Until:`, `Venues:`, `Reasons:`, `Report:`, `Police notified:`, `Photos:`; en `es`, `Persona:`, `Número de incidente:`, `Desde:`, `Hasta:`, `Locales:`, `Motivos:`, `Reporte:`, `Policía avisada:`, `Fotos:`. Una persona nueva se marca `(new person)` / `(persona nueva)`.
- [ ] **Step 2:** Run `npx jest src/module/agent/ban-draft-summary.spec.ts`. Expected: FAIL (no existe).
- [ ] **Step 3:** Implementar `summarizeDraft` sin acceso a base (todo llega en `input`).
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(agent): deterministic ban draft summary`.

### Task 3: Subida a Cloudinary desde el back

**Files:**
- Create: `src/module/cloudinary/cloudinary.service.ts`, `src/module/cloudinary/cloudinary.service.spec.ts`
- Modify: `src/module/cloudinary/cloudinary.module.ts` (provee y exporta el servicio)

**Interfaces:**
- Produces: `CloudinaryService.uploadImage(file: { buffer: Buffer; mimetype: string }): Promise<string>` (devuelve `secure_url`).

- [ ] **Step 1: Tests que fallan** (con `global.fetch` mockeado): firma `sha1("folder=<CLOUDINARY_UPLOAD_FOLDER>&timestamp=<t>" + secret)` igual a la de `CloudinaryController`; POST a `https://api.cloudinary.com/v1_1/<CLOUDINARY_CLOUD_NAME>/image/upload`; devuelve `secure_url`; respuesta no-OK → `BadGatewayException('Could not upload the photo')`; sin credenciales → `BadRequestException('Cloudinary credentials not configured')`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implementar con `fetch` + `FormData`/`Blob` nativos de Node.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(cloudinary): server-side signed image upload`.

### Task 4: Servicio y endpoints de borradores

**Files:**
- Create: `src/module/agent/ban-draft.service.ts`, `src/module/agent/dto/ban-draft.dto.ts`, `src/module/agent/agent-drafts.spec.ts`
- Modify: `src/module/agent/agent.controller.ts`, `src/module/agent/agent.guard.ts`, `src/module/agent/agent.module.ts`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces (todas con `x-agent-secret` + `x-telegram-user-id`; header opcional `x-agent-language`):
  - `GET /agent/ban-options` (MANAGER) → `{ places: {id,name,city}[]; motives: string[] }`
  - `POST /agent/drafts` (MANAGER) body `BanDraftInput` → `DraftView` (cancela el abierto anterior)
  - `PATCH /agent/drafts/current` (MANAGER) body `BanDraftInput` → `DraftView` (`null` en un campo lo borra; `version + 1`); sin borrador abierto → 404 `No open ban draft.`
  - `GET /agent/drafts/current` (STAFF) → `DraftView | null`
  - `POST /agent/drafts/:id/photos` (MANAGER) multipart `photo` → `DraftView`
  - `POST /agent/drafts/:id/confirm` (MANAGER) body `{ version: number }` → `{ bannedId; text }`
  - `POST /agent/drafts/:id/cancel` (MANAGER) → `{ text }`
  - `DraftView = { draftId; version; missing; problems; notes; canConfirm; canAddPhotos; summary }`
  - Decorador `@AgentMinRole(role)` en `agent.guard.ts` (usa `hasRoleOrAbove`; si no alcanza → 403 `Your role cannot create bans.`).
- `BanDraftInput`: los campos de `BanDraftData` salvo `photoUrls` y `createdPersonId`, validados con `whitelist`/`forbidNonWhitelisted` (fechas `YYYY-MM-DD`, `incidentNumber` entero positivo, `personId`/`placeIds` UUID, `gender` `Male|Female`). `personId` y `newPerson` son excluyentes.

- [ ] **Step 1: Tests que fallan** en `agent-drafts.spec.ts` (mismo estilo que `agent.spec.ts`: supertest con servicios y repositorio mockeados):
  1. STAFF → `POST /agent/drafts` 403; `GET /agent/drafts/current` 200 `null`.
  2. MANAGER crea → `startingDate` = hoy Sydney y `placeIds` = su local en el resumen; `missing` lista lo que falta; un segundo `POST` deja el anterior `cancelled`.
  3. `PATCH current` sube `version`; un `personId` que el usuario no ve (no está en `findSearchable`) → `problems` `Person not found.`
  4. Borrador con `expiresAt` vencido → `GET current` devuelve `null` y queda `expired`.
  5. Confirm con versión vieja → 409 `The draft changed. Check the new summary.`; con borrador de otro usuario → 404; con faltantes → 400 con el resumen.
  6. Confirm completo → llama `BannedService.create(dto, userId, 'telegram')` una vez, marca `confirmed` + `bannedId`; el texto dice por local `pending approval` / `approved` (según el `BannedPlace` creado). Un segundo confirm → 409 `This draft is no longer open.`
  7. Confirm con persona nueva → `PersonService.create(..., 'telegram')` con las fotos del borrador; si `create` del ban tira `ConflictException('Incident number already exists')` → 409 con ese texto, borrador `open` con `createdPersonId`; el reintento no crea otra persona.
  8. Confirm con persona existente y fotos → `PersonService.update` agrega las URLs a las que ya tenía.
  9. Fotos: tipo no imagen → 400; sexta foto → 400 `Up to 5 photos.`; persona de otro local (sin acceso OWNER) → 403 `Only the venue that created this person can add photos.`; OK → `uploadImage` y `photoUrls` + 1, `version` + 1.
  10. Cancel → `cancelled`, texto `Ban draft cancelled. Nothing was saved.`
- [ ] **Step 2:** Run `npx jest src/module/agent/agent-drafts.spec.ts`. Expected: FAIL.
- [ ] **Step 3:** Implementar `BanDraftService` (lectura perezosa de vencidos, armado de `DraftSummaryInput` con `PersonService.findSearchable`, `BannedService.checkActiveBansByPersonAndPlaces`, la misma regla de conflicto bloqueante de `create`, y chequeo de número de incidente existente), el decorador y los endpoints. Antes de crear, validar el DTO completo con `validate()` de class-validator sobre `CreateBannedDto`. Fotos con `FileInterceptor('photo', { limits: { fileSize: 10 * 1024 * 1024 } })`.
- [ ] **Step 4:** Run `npx jest src/module/agent`. Expected: PASS (incluye `agent.spec.ts` y `name-match.spec.ts`).
- [ ] **Step 5:** Commit `feat(agent): ban draft endpoints`.

### Task 5: PR de la parte A

- [ ] **Step 1:** Run `npx jest` y `npx tsc --noEmit`. Expected: todo PASS (incluido `banned.service.spec.ts`, arreglado en Task 1).
- [ ] **Step 2:** Prueba contra el back de dev desplegado (tras merge a `dev`): `curl` con el secreto de dev y el `telegramUserId` de un usuario MANAGER de prueba: crear, completar, confirmar y ver el ban pendiente en la web con historial `channel: telegram`. Borrar después ese ban de prueba **solo con el OK del usuario**.
- [ ] **Step 3:** PR a `dev` con la migración 011 señalada.

---

## Parte B — workflow (`n8n/telegram-agent.json`)

Pruebas de nodos en el scratchpad con el mismo patrón que `test_incoming.js` / `test_buttons.js` (cargar el `jsCode` del JSON y ejecutarlo con `$` mockeado); se suman a `suite.sh`.

### Task 6: Herramientas del agente y prompt

**Files:** Modify: `n8n/telegram-agent.json`

**Interfaces:**
- Produces: herramientas `get_ban_options`, `get_ban_draft` (GET current), `start_ban_draft` (POST), `update_ban_draft` (PATCH current). Body: `{{ $fromAI('fields', 'JSON object with the draft fields to set', 'json') }}`. Headers fijos: credencial `Agent secret (back) – DEV`, `x-telegram-user-id` desde `Incoming`, `x-agent-language` desde `Language`.

- [ ] **Step 1: Spike** (workflow temporal, borrado al final): confirmar que `httpRequestTool` manda el JSON de `$fromAI` tal cual como body. Si no, usar un parámetro por campo. Anotar el resultado como Ruling.
- [ ] **Step 2: Test que falla** (`test_draft_tools.js`): existen las 4 herramientas conectadas al Agent, con esos headers y sin ninguna que llame `confirm` o `cancel`; el prompt tiene la sección `Creating a ban`.
- [ ] **Step 3:** Agregar herramientas y sección de prompt: llamar `get_ban_draft` antes de hablar de un incidente; `start_ban_draft` solo si no hay uno abierto o el usuario empieza otro incidente; buscar a la persona con `search_persons` y usar su `personId` (o `newPerson` si el usuario confirma que no existe); motivos solo de `get_ban_options`; preguntar lo de `missing` de a poco; **nunca decir que el ban se creó** ni pedir que escriba "confirm": el botón aparece solo.
- [ ] **Step 4:** Run `suite.sh`. Expected: TODO OK.
- [ ] **Step 5:** Commit `feat(agent): ban draft tools for the Telegram agent`.

### Task 7: Resumen con botones Confirm/Cancel

**Files:** Modify: `n8n/telegram-agent.json` (Code `Confirm similar names`)

- [ ] **Step 1: Tests que fallan** (`test_buttons.js`): si la última observación de una herramienta de borrador tiene `canConfirm: true`, la salida es `reply = summary` (texto del back) y `buttons = [{text:'✅ Confirm', data:'c:en:<id>:<v>'}, {text:'✖ Cancel', data:'x:en:<id>'}]` (`es`: `✅ Confirmar`, `✖ Cancelar`); con `canConfirm: false` no hay botones de borrador; un draftId que no es UUID → sin botones.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implementar en `Confirm similar names` (tiene prioridad sobre botones de personas/notice).
- [ ] **Step 4:** Run `suite.sh`. Expected: TODO OK.
- [ ] **Step 5:** Commit.

### Task 8: Toques de Confirm/Cancel sin IA

**Files:** Modify: `n8n/telegram-agent.json` (`Incoming`, `Message kind`, nodos nuevos `Draft action`, `Draft result`, `Forget draft chat`)

- [ ] **Step 1: Tests que fallan:** `Incoming` reconoce `c:` y `x:` → `callback.kind` `confirm`/`cancel` con `draftId`, `version`, `lang`; `Message kind` los manda a `Draft action` (no al Agent); `Draft action` llama confirm/cancel con `x-telegram-user-id` del `from.id` del toque; `Draft result` edita el mensaje del resumen con el texto del back (o el error) y sin botones; tras confirmar o cancelar se borra la memoria del chat.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implementar. Un error del back (409/400/404) se muestra con su `message`; un 5xx con `I couldn't save it. Please try again.`
- [ ] **Step 4:** Run `suite.sh`. Expected: TODO OK.
- [ ] **Step 5:** Commit.

### Task 9: Foto con borrador abierto

**Files:** Modify: `n8n/telegram-agent.json` (rama de fotos, `Incoming`)

- [ ] **Step 1: Tests que fallan:** foto con `GET /agent/drafts/current` → `null` o `canAddPhotos: false` sigue a la lectura del ID como hoy; con borrador abierto y `canAddPhotos` → se responde **como respuesta a la foto** "Add this photo to <persona>?" con `📷 Add to the person` (`f:y:<lang>:<draftId>`) y `🔎 It's for a lookup` (`f:n:<lang>`); `Incoming` con `f:y` toma el `file_id` más grande de `message.reply_to_message.photo` y va a `Download photo` → `POST /agent/drafts/:id/photos`; con `f:n` arma un mensaje de foto con ese `reply_to_message` y sigue a la lectura del ID.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run `suite.sh`. Expected: TODO OK.
- [ ] **Step 5:** Commit.

### Task 10: Prueba con el bot de dev y cierre

- [ ] **Step 1:** Publicar en el workflow dev (`push_agent.py none`). Probar en @royal_bans_dev_bot, con un usuario MANAGER de dev:
  1. Incidente por texto de una persona existente → preguntas por lo que falta → resumen con Confirm/Cancel → Confirm → ban pendiente en la web con historial `channel: telegram`.
  2. Lo mismo por audio y en español.
  3. Persona que no existe → `(new person)` en el resumen → Confirm crea persona y ban.
  4. Número de incidente repetido → error, corregir, Confirm OK.
  5. Corregir un dato después del resumen y tocar el Confirm viejo → rechazo.
  6. Foto con borrador abierto → "Add to the person" la suma; "It's for a lookup" busca y no la guarda.
  7. Cancel → nada creado.
- [ ] **Step 2:** Validar con `n8n_validate_workflow`; dejar ejecuciones en `none` y borrar las de prueba.
- [ ] **Step 3:** Agregar "Cómo quedó (fase 4)" en la spec y PR a `dev`. Los bans y personas de prueba se borran solo con el OK del usuario.
