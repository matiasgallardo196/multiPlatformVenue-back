# Agente de Telegram para bans — Diseño

Fecha: 2026-12-18 · Estado: revisado, pendiente de aprobación

## 1. Intención

Los managers, supervisores y head managers de los locales necesitan operar el sistema de bans desde el teléfono, en la puerta o en el salón, sin abrir la web. Un bot de Telegram con IA les permite:

1. Consultar si una persona está baneada (por nombre escrito, audio o foto de un ID).
2. Recibir el barring notice (PDF) de una persona.
3. Reportar un incidente por texto o audio y, tras revisar un resumen y confirmar, dejar creado el ban en el sistema (con las mismas reglas de aprobación que la web).

Telegram es el canal inicial para avanzar rápido; WhatsApp podrá venir después reutilizando el mismo núcleo.

## 2. Objetivos, no-objetivos y anti-objetivos

**Objetivos**
- El bot actúa **como el usuario que escribe**, con su rol y su local: ve y hace exactamente lo que vería y haría en la web.
- Un ban creado por Telegram sigue el flujo normal: queda pendiente o auto-aprobado según el rol, dispara el webhook del notice cuando se aprueba y queda en el historial con el canal `telegram`.
- Pasar a WhatsApp más adelante debe implicar cambiar solo la capa de canal en n8n.

**No-objetivos (por ahora)**
- Reconocimiento facial o comparación de fotos de caras.
- Editar, aprobar, rechazar o borrar bans desde el bot.
- Guardar fotos como "evidencia del incidente" separadas de la persona.
- WhatsApp.

**Anti-objetivos (sería un fracaso aunque funcione)**
- Que el modelo de IA pueda crear un ban sin una confirmación explícita del usuario por botón.
- Que el bot responda a alguien no vinculado o muestre datos de locales/personas que ese usuario no puede ver en la web.
- Que un número de incidente, fechas o locales inventados por el modelo terminen en un ban sin que el usuario los haya visto en el resumen.
- Guardar fotos de documentos de identidad.

## 3. Restricciones y estado actual

- **Back:** NestJS 11 + TypeORM sobre Neon (ramas dev y prod). Guards globales: Throttler, JwtAuthGuard (Supabase, respeta `@Public()`), RolesGuard (ADMIN > HEAD_MANAGER > MANAGER > STAFF). ValidationPipe con `whitelist` + `forbidNonWhitelisted`. Migraciones SQL manuales en `src/db/migrations` (prod no usa `synchronize`).
- **Usuarios** (`src/module/user/user.entity.ts`): `userName`, `email`, `supabaseUserId`, `role`, `placeId`. **No hay teléfono.**
- **Crear ban** (`CreateBannedDto`): `personId`, `incidentNumber` (entero, único, lo carga el usuario), `startingDate`, `endingDate`, `motive[]`, `peopleInvolved?`, `incidentReport`, `actionTaken?`, `policeNotified` (+ `policeNotifiedDate/Time/Event` si es true), `placeIds[]`.
- **Aprobación** (`BannedService.create`): ADMIN auto-aprueba todos los locales; HEAD_MANAGER auto-aprueba solo su local; MANAGER deja todo pendiente. STAFF no puede crear.
- **Historial:** `BannedHistory` tiene `details` (jsonb): ahí se registra `channel: 'telegram'`. `PersonHistory` existe para personas.
- **Personas** (`Person`): `name`, `lastName`, `nickname`, `gender`, `imagenProfileUrl`. **No hay fecha de nacimiento** y no se agrega en este trabajo.
- **Visibilidad actual en la web** (el bot la copia tal cual, decisión del usuario): listado de bans → STAFF ve solo su local (`findAll`); detalle de ban y notice → por ciudad (`findOne`, que reusa `downloadNotice`); personas → su local más los locales que comparten con él (`getAccessiblePersonIds`).
- **Gestión de usuarios:** hoy HEAD_MANAGER en adelante (`GET/POST/DELETE /users`, `POST /users/invite`). No existe `PATCH /users/:id`.
- **Fotos:** viven en la persona (`Person.imagenProfileUrl: string[]`, URLs de Cloudinary). Se suben con firma (`POST /cloudinary/signature`, carpeta `CLOUDINARY_UPLOAD_FOLDER`).
- **Notice:** `BanNoticeService.downloadNotice(id, userId)` ya devuelve el PDF (vía n8n + Drive) con control de acceso.
- **n8n** self-hosted (`n8n.matiasgallardo.cloud`), con workflows de notice ya en producción.
- **Privacidad:** datos de personas reales en Australia (Privacy Act). Lo que se manda a OpenAI (nombres, descripciones, fotos de ID) sale del sistema; las fotos de ID no se guardan.

## 4. Enfoques considerados

| Enfoque | Qué es | Trade-off | Decisión |
|---|---|---|---|
| **A. Endpoints `/agent/...` en el back como herramientas del agente de n8n** | El agente de n8n (OpenAI) tiene herramientas HTTP que llaman a endpoints nuevos del back, autenticados con un secreto de servicio + el ID de Telegram de quien escribe. El back resuelve el usuario y reutiliza los servicios existentes. | Hay que escribir endpoints nuevos, pero permisos y reglas quedan en un solo lugar y testeables. | **Elegido** por el usuario. |
| B. n8n llama a los endpoints actuales de la web | Requiere un token de Supabase por usuario, que un bot no tiene; obliga a un usuario genérico y se pierden los permisos individuales. | Descartado. |
| C. n8n escribe directo en la base | Se saltea permisos, aprobación y webhook del notice. | Descartado. |

Otras decisiones tomadas con el usuario:
- **Orquestación e IA:** todo lo de IA en n8n con la API de OpenAI (chat, transcripción de audio, lectura de fotos de ID). La lógica de negocio queda en el back.
- **Canal:** Telegram.
- **Fotos enviadas por el chat:** se suman a las fotos de la persona (`imagenProfileUrl`), igual que en la web.
- **Roles:** STAFF puede consultar y pedir notices; MANAGER en adelante puede además crear bans.
- **Búsqueda:** solo por nombre y apellido (sin fecha de nacimiento), devolviendo también coincidencias aproximadas como opciones.
- **Fotos de ID vs. fotos de la persona:** sin borrador abierto, toda foto es de consulta y nunca se guarda; con borrador abierto, el bot pregunta con botones si se agrega a la persona.
- **Visibilidad:** el bot copia las reglas actuales de la web, incluida la visibilidad por ciudad del detalle y el notice.
- **Teléfonos:** HEAD_MANAGER carga/borra el de los usuarios de su local; ADMIN el de cualquiera; desde la pantalla de usuarios de la web.
- **Orden de fases:** (1) consulta + notice → (2) foto de ID → (3) audio → (4) crear ban.

## 5. Diseño

### 5.1 Vista general

```
Telegram ──► n8n: Telegram Trigger
               ├─ /start + contacto compartido ──► POST /agent/link            (sin IA)
               ├─ botón Confirmar/Cancelar ──────► POST /agent/drafts/:id/...  (sin IA)
               └─ texto / audio / foto
                    ├─ audio → OpenAI transcripción → texto
                    ├─ foto  → se guarda el file_id para que las herramientas la usen
                    └─ AI Agent (OpenAI) + memoria por chat
                          └─ herramientas HTTP → /agent/... en el back
                                 (secreto de servicio + telegramUserId del mensaje)
```

**Regla central:** el `telegramUserId` que se envía al back **lo toma n8n del mensaje de Telegram**, nunca del modelo. Las herramientas HTTP del agente lo agregan como header fijo; el modelo no puede elegirlo ni cambiarlo.

### 5.2 Identidad y vinculación

- Migración nueva: en `users` agregar `phone VARCHAR(32) NULL UNIQUE` (formato E.164, p. ej. `+61412345678`) y `telegramUserId VARCHAR(32) NULL UNIQUE`.
- El teléfono lo cargan HEAD_MANAGER (solo su propio usuario y los MANAGER/STAFF de su local, para que no pueda operar el bot como un ADMIN u otro HEAD_MANAGER) y ADMIN (cualquiera). Nuevo endpoint `PATCH /users/:id/phone { phone: string | null }` con JWT normal, `@Roles(HEAD_MANAGER)` y control de local en el servicio. Borrar el teléfono también borra `telegramUserId` (desvincula). En el front: columna/campo "Phone" en la pantalla de usuarios con edición inline o diálogo. Va en la fase 0.
- Vinculación:
  1. El usuario escribe `/start` al bot. n8n responde con un botón de Telegram "Compartir mi contacto" (`request_contact`).
  2. Telegram envía el contacto. n8n verifica que `contact.user_id === from.id` (que sea el propio contacto, no uno reenviado). Si no coincide, rechaza.
  3. n8n llama `POST /agent/link { telegramUserId, phone }`. El back normaliza el teléfono, busca `users.phone`, y si existe y no tiene otro `telegramUserId`, lo guarda. Responde con nombre y rol.
  4. Si no existe: el bot responde una única vez "Tu número no está habilitado, pedile a un administrador que lo cargue". Después de eso, mensajes de usuarios no vinculados se ignoran (sin respuesta) salvo `/start`.
- Desvincular: HEAD_MANAGER/ADMIN borra el teléfono del usuario (lo que también borra `telegramUserId`). Si un usuario cambia de teléfono, se repite la vinculación.

### 5.3 Autenticación de `/agent/...`

- Nuevo `AgentModule` con `AgentController` bajo `/agent`, marcado `@Public()` y protegido por `AgentSecretGuard`:
  - Header `x-agent-secret` comparado con `AGENT_SECRET` usando `timingSafeEqual` (mismo patrón que `BanNoticeSecretGuard`).
  - Header `x-telegram-user-id`: el guard busca el usuario con ese `telegramUserId` y lo adjunta al request. Si no existe → 401. Excepción: `POST /agent/link`, que solo exige el secreto.
- Decorador `@AgentRoles(...)` (o reutilizar la jerarquía de `hasRoleOrAbove`) para exigir rol mínimo por endpoint.
- Los endpoints llaman a los **servicios existentes** con el `userId` resuelto, para heredar el control de acceso por rol y local (p. ej. `BannedService.findOne(id, userId)`, búsqueda de personas con el mismo filtro que `GET /persons`).
- Nueva variable `AGENT_SECRET` (dev y prod distintas), guardada también como credencial httpHeaderAuth en n8n.
- Throttling: los endpoints `/agent` siguen bajo el ThrottlerGuard global.

### 5.4 Endpoints

Respuestas pensadas para un modelo: compactas, solo los campos necesarios, sin datos de otros locales que el usuario no puede ver.

| Endpoint | Rol mín. | Fase | Qué hace |
|---|---|---|---|
| `POST /agent/link` | (solo secreto) | 1 | Vincula `telegramUserId` ↔ usuario por teléfono. |
| `GET /agent/me` | STAFF | 1 | Nombre, rol y local del usuario (para que el agente sepa con quién habla). |
| `GET /agent/persons/search?name=&lastName=` (o `q=` libre) | STAFF | 1 | Busca personas visibles para el usuario por nombre, apellido y apodo. Devuelve exactas primero y después **coincidencias aproximadas** (errores de tipeo, transcripción de audio o lectura del ID; p. ej. extensión `pg_trgm` de Postgres o normalización + `ILIKE`), cada una con `match: exact | similar`, hasta 5 en total: `id`, nombre completo, apodo, primera foto y, solo en las exactas, el estado (`activeBan` sí/no, hasta cuándo, en qué locales visibles): en las aproximadas primero hay que confirmar quién es. |
| `GET /agent/persons/:id/bans` | STAFF | 1 | Bans de la persona visibles para el usuario: `id`, `incidentNumber`, fechas, motivos, estado por local, `hasNotice`. |
| `GET /agent/bans/:id/notice` | STAFF | 1 | Devuelve el PDF (reusa `BanNoticeService.downloadNotice`). n8n lo reenvía como documento de Telegram; no pasa por el modelo. |
| `GET /agent/places` | MANAGER | 4 | Locales que el usuario puede elegir al crear un ban (para que el agente pregunte "¿en qué locales?"). |
| `POST /agent/drafts` | MANAGER | 4 | Crea un borrador de ban (ver 5.6). Valida con las mismas reglas que `CreateBannedDto` salvo los campos faltantes; devuelve `draftId`, campos faltantes y un resumen legible. |
| `PATCH /agent/drafts/:id` | MANAGER | 4 | Completa/corrige campos del borrador. Devuelve el resumen actualizado y lo que falta. |
| `GET /agent/drafts/current` | MANAGER | 4 | Devuelve el borrador abierto del usuario o `null` (lo usa el router de fotos). |
| `POST /agent/drafts/:id/photos` | MANAGER | 4 | Recibe `telegramFileId`s; el back descarga las fotos de Telegram y las sube a Cloudinary; quedan asociadas al borrador hasta confirmar. |
| `POST /agent/drafts/:id/confirm` | MANAGER | 4 | **Solo lo llama la rama sin IA de n8n (botón).** Crea el ban vía `BannedService.create`, agrega las fotos a `Person.imagenProfileUrl`, registra `channel: 'telegram'` en el historial y marca el borrador como confirmado. |
| `POST /agent/drafts/:id/cancel` | MANAGER | 4 | Cancela el borrador. |

Notas:
- Para la fase 2 (foto de ID) no hace falta endpoint nuevo: n8n manda la imagen a OpenAI (visión) para extraer nombre y apellido, y el agente usa `persons/search`; si no hay exacta, ofrece las aproximadas como opciones. La imagen no se guarda en ningún lado.
  - Cómo quedó (fase 2): `Download photo` → `Prepare image` → `Read ID` (HTTP a OpenAI chat completions, `gpt-4.1-mini`, detalle alto, respuesta JSON `{isId, givenNames, lastName}`) → `Parse ID` → `Agent`. El agente recibe solo el texto `ID photo. Name read from it: "<primer nombre> <apellido>".` (más el pie de la foto, si lo hay), nunca la imagen ni otros datos del ID.
  - `Parse ID` deja solo letras, apóstrofes y guiones (nombre de pila: una palabra; apellido: hasta tres), pasa las mayúsculas a formato normal y descarta cualquier otro texto, para que lo impreso en una imagen no llegue al agente como instrucción.
  - Se aceptan fotos y archivos de imagen JPEG/PNG/WebP; el resto (HEIC, audio, stickers) recibe el aviso de que todavía no se lee.
  - Una foto sin pie nunca manda el notice: si el modelo lo pide igual, `Confirm similar names` lo anula y cambia la frase por la oferta.
  - Para que la imagen no quede guardada, el workflow no guarda ejecuciones, ni exitosas ni con error (`saveDataErrorExecution: none`). Para depurar hay que activarlo un rato y borrar esas ejecuciones después.
- Cómo quedó (fase 3, audio): mensajes de voz y archivos de audio de hasta 60 s → `Download audio` → `Audio file name` (renombra `.oga` a `.ogg`: OpenAI rechaza la extensión `.oga` que Telegram da a las notas de voz) → `Transcribe` (OpenAI `/v1/audio/transcriptions`, `gpt-4o-mini-transcribe`, sin `prompt`: con silencio el modelo devolvía la pista como si fuera lo dicho) → `Parse voice` → `Agent` como si fuera texto. La respuesta empieza con `🎙️ "<lo que entendió>"`. Un audio vacío pide repetirlo; uno más largo recibe un aviso y no se transcribe. El control "foto sin pie no manda el notice" aplica solo a fotos: un audio puede pedir el notice.
- Cómo quedó (botones para elegir): el trigger recibe también `callback_query`. `Incoming` convierte un toque en un mensaje equivalente (`Button: the user picked "<nombre>" (personId <id>). Reply in <idioma>.` o el pedido del notice de un ban), así que el resto del workflow no distingue toques de mensajes. Los datos del botón son `p:<idioma>:<personId>` o `n:<idioma>:<banId>`; cualquier otra forma solo se cierra. `Confirm similar names` arma hasta 5 botones con ids que devolvieron las herramientas: personas parecidas, varias exactas cuando el modelo pregunta cuál, y el notice que se ofrece (`offerNoticeBanId`, solo si el ban vino de las herramientas y no se sabe que no tiene notice). Como el nodo de Telegram no acepta una lista de botones armada por código, hay un envío por cantidad (`Reply` … `Reply 5`) elegido por `Buttons?`. Al tocar, `Answer button` cierra el aviso de carga y `Close buttons` quita los botones y agrega `→ <elección>`. Solo los mensajes `Button:` pueden saltear `search_persons`: si no, el modelo reusaba el id de la nota para un nombre parecido.
- Cómo quedó (idioma): se responde en inglés salvo que el usuario escriba en español. Lo decide el nodo `Language` (antes de `Agent`) por palabras comunes del español o `¿`/`¡`, sin contar los nombres (tampoco "de", "la", "del", "el" ni "y", que aparecen en apellidos); en una foto solo cuenta el pie. Agrega al final del mensaje `(Reply language: English|Spanish)` y los botones guardan ese idioma. Antes lo decidía el modelo y contestaba en español mensajes que eran solo un nombre, como "Raimon binge".
- Si en el flujo 4 la persona **no existe** en el sistema, el borrador puede incluir los datos de una persona nueva (nombre, apellido, apodo, género); al confirmar, el back crea la persona y luego el ban. Ver 6.1.

### 5.5 Workflows de n8n

Un workflow principal "Telegram agent" (exportado como JSON al repo, en `n8n/telegram-agent.json`, en cada cambio):

1. **Telegram Trigger** (mensajes y `callback_query`).
2. **Router** (Switch, sin IA):
   - `/start` o contacto → rama de vinculación (5.2).
   - `callback_query` con `confirm:<draftId>:<version>` / `cancel:<draftId>` → llama al endpoint correspondiente con el `from.id` del callback, edita el mensaje con el resultado. Verifica que el usuario que toca el botón sea el mismo que creó el borrador (el back también lo valida).
   - Mensaje de usuario no vinculado → fin sin respuesta (o el aviso único).
   - Resto → rama del agente.
3. **Pre-proceso:** audio/voz → descargar archivo → OpenAI transcripción → texto. Foto:
   - Sin borrador abierto del usuario (n8n lo consulta con `GET /agent/drafts/current`): es una consulta. Se pasa al modelo de visión para extraer nombre y apellido y **no se guarda en ningún lado**.
   - Con borrador abierto: n8n responde con botones "¿Agrego esta foto a la persona?" → `Sí` (rama sin IA: `POST /agent/drafts/:id/photos` con el `file_id`) / `No, es para buscar` (se trata como consulta y no se guarda).
4. **AI Agent** (OpenAI chat) con:
   - Prompt de sistema: rol del bot, idioma del usuario (inglés por defecto, responde en el idioma que le escriban), reglas: nunca afirmar que un ban se creó, siempre pedir lo que falta, mostrar candidatos cuando hay más de una coincidencia, nunca adivinar la persona.
   - Memoria por chat (Postgres Chat Memory o la de n8n), ventana corta; se limpia al confirmar/cancelar un borrador.
   - Herramientas HTTP hacia `/agent/...` con credencial `x-agent-secret` y header `x-telegram-user-id` fijado por expresión desde el mensaje del Trigger.
5. **Salida:** texto al chat. Cuando una herramienta de borrador devuelve un resumen completo, n8n (no el modelo) envía el resumen con botones inline "Confirmar" / "Cancelar". Cuando se pide un notice, n8n envía el PDF como documento.

Credenciales nuevas en n8n: Telegram Bot (token de BotFather), OpenAI API, "Agent secret (back)" (httpHeaderAuth). Un bot por entorno (dev y prod), cada uno con su workflow apuntando a su back.

### 5.6 Borradores de ban (fase 4)

- Tabla nueva `ban_drafts`: `id uuid`, `createdByUserId`, `channel` (`telegram`), `data jsonb` (campos del ban, posible persona nueva, URLs de fotos subidas), `status` (`open` | `confirmed` | `cancelled` | `expired`), `bannedId` (al confirmar), `createdAt`, `updatedAt`, `expiresAt` (24 h).
- Solo un borrador `open` por usuario; crear uno nuevo cancela el anterior.
- El **resumen** lo arma el back (texto determinista con todos los campos que se van a guardar, incluidos número de incidente, fechas, locales y persona con foto), no el modelo. Eso es lo que el usuario confirma.
- Si la persona ya tiene un ban activo en alguno de los locales elegidos, `BannedService.create` hoy saltea esos locales sin avisar. El resumen hace el mismo chequeo y lo muestra ("En X ya tiene ban activo, no se agrega"), para que lo confirmado coincida con lo guardado. (Decisión del constructor.)
- Además, `create` hoy rechaza **todo** el pedido (no saltea) en dos casos: un ADMIN que elige un local donde ya hay un ban activo, y los demás roles si el ban activo es en su propio local. En esos casos el resumen explica por qué no se puede crear y no ofrece el botón Confirmar.
- Cada cambio del borrador incrementa su `version`. El botón lleva `confirm:<draftId>:<version>` y el back rechaza la confirmación si la versión ya no es la actual, para que nunca se cree un ban distinto del resumen que se vio.
- `confirm` vuelve a validar todo (DTO completo, permisos, que el borrador sea del usuario, que no esté vencido) antes de crear. Si falla (p. ej. número de incidente duplicado), devuelve el error en texto y el borrador sigue abierto para corregir.
- Borradores vencidos se marcan `expired` de forma perezosa al leerlos (no hace falta cron).
- Fotos subidas a un borrador que se cancela o vence quedan en Cloudinary sin uso; se acepta por ahora.
- Cómo quedó (fase 4, crear ban):
  - El bot actúa como quien toma una declaración: arma el borrador en inglés aunque se le cuente en español (resumen, motivos, `otherReasons` con 1 a 3 frases de lo que pasó y el reporte en tercera persona) y en cada respuesta muestra el borrador completo que devuelve el back, con lo que falta como `MISSING`. Las correcciones reescriben el reporte entero.
  - Herramientas del modelo: `get_ban_options`, `get_ban_draft`, `start_ban_draft`, `update_ban_draft`. El cuerpo es una expresión de una línea con `$fromAI('fields', …, 'json')` y una descripción sin llaves, paréntesis ni comillas: con otra forma n8n mandaba el cuerpo vacío. La documentación de los campos va en la descripción de la herramienta.
  - El modelo inventaba el número de incidente y la fecha de fin aunque el prompt lo prohíbe. Por eso n8n manda el mensaje del usuario en el header `x-agent-message` y el back (`said-filter.ts`) descarta un `incidentNumber` que no esté suelto en el mensaje (`E12345`, el evento de la policía, no cuenta) y un `endingDate` si el mensaje no dice un plazo ("6 months", "por seis meses"), un "hasta <fecha>" o "para siempre". Un plazo dicho de otra forma ("hasta Pascua") se vuelve a preguntar.
  - Los botones los arma n8n, nunca el modelo: con `canConfirm` se manda el resumen con `✅ Confirm` (`c:<idioma>:<draftId>:<version>`) y `✖ Cancel` (`x:<idioma>:<draftId>`). Un Confirm viejo responde "The draft changed. Check the new summary." Confirmar o cancelar edita el mensaje con el resultado y borra la memoria del chat.
  - Foto con borrador abierto: se pregunta "Add this photo to <persona>?" con `📷 Add to the person` (`f:y:<idioma>:<draftId>`) y `🔎 It's for a lookup` (`f:n:<idioma>`, se trata como la consulta de siempre). Sumar una foto cambia la versión, así que si el borrador está completo se reenvía con un Confirm nuevo.
  - El parser de la respuesta tiene `autoFix`: antes, una respuesta fuera de formato terminaba en "I couldn't process that".
  - Probado en dev con el bot: persona existente, persona nueva con 2 fotos, número repetido, Confirm viejo, corrección, foto para consulta y Cancelar. Los bans de prueba son los incidentes 990101 y 990102.

### 5.7 Historial y auditoría

- Al confirmar, `BannedService.create` registra el `CREATED` normal; se agrega `details.channel = 'telegram'` (parámetro opcional `channel` en `create`, default `'web'` sin registrar nada nuevo para la web).
- Si se crea una persona nueva desde el bot, `PersonHistory` registra lo mismo con `channel`.
- Logs del back por cada llamada a `/agent` con `userId`, endpoint y resultado (sin contenido de mensajes).

## 6. Fases y criterios de "listo"

| Fase | Entrega | Listo cuando |
|---|---|---|
| **0. Base** | Migración `phone` + `telegramUserId`, `PATCH /users/:id/phone` + campo en la web, `AgentModule`, guard, `POST /agent/link`, `GET /agent/me`, bot de Telegram dev, workflow con router y vinculación. | Un usuario cargado se vincula compartiendo su contacto; uno no cargado recibe el aviso; un contacto reenviado es rechazado. |
| **1. Consulta + notice** | `persons/search`, `persons/:id/bans`, `bans/:id/notice`, agente con esas herramientas. | "¿Está baneado X?" devuelve candidatos con foto y estado correcto para el rol/local del usuario; "mandame el notice de X" envía el PDF; la visibilidad coincide con la web para cada rol (un STAFF no lista bans de otros locales; detalle y notice siguen la regla por ciudad); un nombre mal escrito devuelve las aproximadas como opciones. |
| **2. Foto de ID** | Rama de visión en n8n. | Foto de una licencia → busca por nombre y apellido, ofrece exactas y aproximadas; la imagen no se guarda. |
| **3. Audio** | Rama de transcripción. | Un audio funciona igual que el texto equivalente en las fases 1–2. |
| **4. Crear ban** | `ban_drafts`, endpoints de borrador, `places`, fotos a Cloudinary, botones, `channel` en historial. | Un MANAGER reporta un incidente, el bot pide lo que falta y fotos, muestra el resumen del back, al tocar Confirmar el ban queda pendiente (o aprobado si es HEAD_MANAGER en su local) con `channel: telegram`; Cancelar no crea nada; un STAFF no puede crear. |

Cada fase: rama desde `dev` → PR a dev → prueba en dev con el bot de dev → luego a main (convención del proyecto).

### 6.1 Casos a cubrir

- Varias personas con el mismo nombre → el bot muestra candidatos (nombre, apodo, foto) y pide elegir.
- Persona no encontrada en consulta → muestra las aproximadas si hay; si no, "No encontré a nadie con ese nombre" + sugerencia de dar apellido o apodo.
- Persona no encontrada al crear ban → el bot propone crearla con los datos que tenga y los muestra en el resumen.
- Ban sin notice todavía (pendiente) → el bot lo dice en lugar de fallar.
- Back o n8n caído / error de OpenAI → mensaje corto "No pude procesar eso, probá de nuevo".
- Número de incidente duplicado → error claro y el borrador sigue abierto.

## 7. Lo que queda a criterio del constructor

- Estructura interna del `AgentModule` (servicio propio que orquesta servicios existentes, DTOs de respuesta).
- Cómo se implementa la búsqueda por nombre (reusar el `search` de `PersonService` o una consulta específica con similitud), siempre aplicando el mismo filtro de visibilidad que la web.
- Formato exacto de los mensajes del bot y del prompt de sistema.
- Modelo concreto de OpenAI y de transcripción (configurable en n8n).
- Tests: unitarios del guard y de los endpoints (como `ban-notice.service.spec.ts`), y pruebas manuales con el bot de dev por fase.
