# Agente de Telegram, fase 2 (foto de ID): plan de implementación

> **Para agentes:** sub-skill requerida: superpowers:subagent-driven-development o superpowers:executing-plans. Los pasos usan checkboxes (`- [ ]`).

**Objetivo:** que un usuario vinculado mande la foto de una licencia/ID y el bot busque a esa persona por nombre y apellido, igual que si los hubiera escrito, sin guardar la imagen en ningún lado.

**Arquitectura:** todo en el workflow de n8n (`n8n/telegram-agent.json`); el back no cambia. La foto se descarga de Telegram, un nodo de OpenAI con visión extrae solo nombre y apellido en JSON, un Code node arma con eso un mensaje de texto y ese texto entra al mismo `Agent` de la fase 1. El agente nunca ve la imagen.

**Tecnología:** n8n (Telegram node `file/get`, `@n8n/n8n-nodes-langchain.openAi` imagen → analizar, Code node), OpenAI `gpt-4.1-mini`.

**Spec:** `docs/superpowers/specs/2026-12-18-telegram-agent-design.md` (secciones 5.4 punto 3, 5.5 y fila "2. Foto de ID" de la sección 6).

## Restricciones globales

- La imagen del ID no se guarda en ningún lado: ni en el back, ni en Cloudinary, ni en la memoria del chat, ni en las ejecuciones de n8n.
- De la foto solo se usan nombre y apellido; el resto de los datos del ID (fecha de nacimiento, número, dirección) no se le pasa al agente ni se responde.
- Sin reconocimiento facial: una foto que no es un ID no se usa para buscar.
- Sin borrador abierto toda foto es de consulta. Los borradores llegan en la fase 4; en esta fase todas las fotos son de consulta.
- El workflow de dev usa solo `Telegram – DEV`, `OpenAI – Royal Bans` y `Agent secret (back) – DEV`.
- Rama `feature/telegram-agent-id-photo` desde `dev` → PR a `dev` → prueba con @royal_bans_dev_bot.

## Decisiones tomadas en este plan (corregibles)

- **Visión en un paso aparte, no dentro del agente.** Alternativa descartada: pasarle la imagen al `Agent` (opción "passthrough binary images"). Es más simple, pero la imagen entraría al loop del agente y no se controla qué datos del ID usa.
- **Ejecuciones con error tampoco se guardan** (`saveDataErrorExecution: "none"`). Si no, una ejecución que falla después de bajar la foto deja la imagen guardada en n8n. Costo: los errores del bot (también los de texto) ya no quedan para revisar en n8n; el usuario igual recibe el mensaje de error del bot.
- **Se acepta la foto como foto comprimida o como archivo de imagen** (`document` con `mime_type` `image/*`). Otros archivos, stickers y audio siguen con el aviso (el audio llega en la fase 3).
- **Varios nombres de pila:** se busca con el primer nombre + apellido.

## Review Focus

1. Foto que no es un ID (una cara, un ticket) → avisa que no ve un ID y que no reconoce caras; no busca.
2. ID ilegible o cortado → pide una foto más clara o que escriba el nombre; no inventa un nombre.
3. Lectura con un error de letra → la búsqueda trae "similar" y el bot pregunta "Did you mean…?" (sale de la fase 1, hay que verificarlo con foto).
4. Foto con texto al pie ("send me the notice") → se tiene en cuenta el pie además del nombre.
5. Falla OpenAI o la descarga de Telegram → mensaje de error del bot, sin quedar colgado.

---

### Tarea 1: rama de fotos en el workflow

**Archivos:**
- Modificar: `n8n/telegram-agent.json`
- Prueba: `C:/Users/matia/AppData/Local/Temp/claude/s/071434074496/scratchpad/test_parse_id.js` (prueba local del Code node, no va al repo)

**Interfaces:**
- Produce: el nodo `Parse ID` devuelve `{ found: boolean, chatInput: string, reply: string }`. Con `found: true`, `chatInput` es el texto que recibe el `Agent`; con `found: false`, `reply` es el mensaje al usuario.

- [ ] **Paso 1: prueba del Code node `Parse ID`.** Script de node que carga el código del nodo y verifica:
  - `{"isId":true,"givenNames":"Raymond","lastName":"Binge"}` + pie vacío → `found: true`, `chatInput` contiene `Raymond Binge` y no contiene otros campos.
  - Igual con pie `send me the notice` → `chatInput` contiene el pie.
  - `{"isId":false}` → `found: false`, `reply` menciona que no es un ID y que no reconoce caras.
  - `{"isId":true,"givenNames":"","lastName":"Binge"}` → `found: false`, `reply` pide una foto más clara o escribir el nombre.
  - Texto no JSON o JSON dentro de ```json … ``` → lo parsea si es válido; si no, `found: false` con el `reply` de foto ilegible.
- [ ] **Paso 2: correr la prueba y ver que falla** (el nodo todavía no existe). `node test_parse_id.js` → error.
- [ ] **Paso 3: cambios en el workflow.**
  - `Is text?` se reemplaza por un switch `Message kind` con salidas `text` (hay `message.text`), `photo` (hay `message.photo`, o `message.document.mime_type` empieza con `image/`) y fallback `other`.
  - `text` → `Typing` + `Agent`, como hoy.
  - `photo` → `Typing` → `Download photo` (Telegram `file/get`, `download: true`, `fileId` = último elemento de `message.photo` o `message.document.file_id`; 3 reintentos como los demás nodos de Telegram) → `Prepare image` (Code: foto → data URL) → `Read ID` (HTTP a OpenAI chat completions, `gpt-4.1-mini`, detalle alto; prompt: devolver solo JSON `{"isId":bool,"givenNames":string,"lastName":string}` con los nombres de pila y el apellido tal como están impresos, sin ningún otro dato; `Parse ID` usa el primer nombre de pila) → `Parse ID` → `Name read?` (if `found`) → sí: `Agent`; no: `Photo not usable` (Telegram, texto = `reply`).
  - `chatInput` del `Parse ID`: `ID photo. Name read from it: "<primer nombre de pila> <lastName>".` y, si hay pie, ` The user also wrote: "<caption>".`
  - `Agent.text` pasa a `{{ $('Telegram Trigger').first().json.message.text || $json.chatInput }}`.
  - `other` → `Only text for now` con el texto `For now I can read text messages and photos of IDs.`
  - Prompt del agente, sección nueva "ID photos": cuando el mensaje dice que un nombre se leyó de una foto de ID, buscar con ese nombre y apellido; la lectura puede tener errores, así que es normal que salgan "similar" y se pregunta como siempre; nunca mencionar ni pedir otros datos del ID.
  - Errores de `Download photo` y `Read ID` van a un mensaje `Couldn't read the photo, please try again or type the name.` (salida de error, como `Get notice` → `Notice error`).
  - `settings.saveDataErrorExecution: "none"`.
- [ ] **Paso 4: correr la prueba y ver que pasa.** `node test_parse_id.js` → todos OK.
- [ ] **Paso 5: validar y subir a dev.** `n8n_validate_workflow` sin errores; subir el JSON al workflow "Telegram agent (dev)" importándolo como explica `n8n/README.md` (o con el script local `push_agent.py`, que no está en el repo: hace un `PUT` por la API de n8n conservando las credenciales y reactiva el workflow); `n8n_get_workflow` muestra el workflow activo con los nodos nuevos y las credenciales por nombre.
- [ ] **Paso 6: commit.** `git add -- n8n/telegram-agent.json && git commit -m "feat(agent): search persons from an ID photo"`

### Tarea 2: prueba en Telegram, doc y merge

**Archivos:**
- Modificar: `docs/superpowers/specs/2026-12-18-telegram-agent-design.md` (decisión de no guardar ejecuciones con error; foto como archivo).
- Imágenes de prueba en el scratchpad, generadas con Python: licencias falsas con nombres de personas que existen en la base de dev (sin datos reales).

- [ ] **Paso 1: generar 4 imágenes:** licencia de una persona existente con un ban activo, licencia con una letra cambiada de esa misma persona, licencia de alguien que no existe, y una foto sin ID (un paisaje simple).
- [ ] **Paso 2: mandarlas al bot de dev por Telegram Web (Chrome) y comprobar:**
  - persona existente → mismo resultado que escribiendo el nombre (estado, foto, oferta de notice);
  - letra cambiada → "Did you mean…?" sin estado; "Yes" → estado;
  - inexistente → "could not find", sin decir que no está baneada;
  - sin ID → aviso de que no es un ID, sin búsqueda;
  - licencia como archivo → igual que como foto;
  - licencia con pie `send me the notice` → llega el PDF;
  - un mensaje de voz → aviso de que todavía no lee audio.
- [ ] **Paso 3: verificar que no quedó nada guardado:** sin ejecuciones nuevas en n8n (`n8n_executions` lista solo las previas) y la memoria del chat solo tiene la nota de la última consulta.
- [ ] **Paso 4: actualizar el diseño y commit** de la doc por path.
- [ ] **Paso 5: push, PR a `dev`, revisar los comentarios de CodeRabbit, merge.**
