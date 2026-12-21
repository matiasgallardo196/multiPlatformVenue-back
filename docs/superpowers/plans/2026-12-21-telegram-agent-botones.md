# Agente de Telegram, botones para elegir: plan de implementación

> **Para agentes:** sub-skill requerida: superpowers:subagent-driven-development o superpowers:executing-plans. Los pasos usan checkboxes (`- [ ]`).

**Objetivo:** cuando el bot pide elegir, el usuario toca un botón en vez de escribir o grabar la respuesta.

**Arquitectura:** solo el workflow de n8n (`n8n/telegram-agent.json`). El trigger recibe también toques de botón (`callback_query`). Un nodo nuevo, `Incoming`, los convierte en un mensaje equivalente, así el resto del workflow no cambia de forma. Las respuestas con opciones se mandan con botones pegados al mensaje (inline keyboard). El back no cambia: cada pedido sigue pasando por sus permisos.

**Tecnología:** n8n (Telegram Trigger con `callback_query`, Telegram node `sendMessage` con `inlineKeyboard`, `answerQuery`, `editMessageText`, Code nodes).

**Spec:** `docs/superpowers/specs/2026-12-18-telegram-agent-design.md`. La sección 5.5 ya prevé el trigger "mensajes y `callback_query`", y la fase 4 usa botones Confirmar/Cancelar.

## Restricciones globales

- Un botón solo lleva ids (persona o ban), nunca datos de bans. El back valida cada pedido con el usuario que tocó el botón: un botón viejo o fabricado no da acceso a nada que el usuario no pueda ver.
- Las reglas en código siguen igual: nombres parecidos siempre se confirman y una foto sin pie nunca manda el notice.
- El workflow no guarda ejecuciones; para depurar se prende un rato y se borran después.
- Rama `feature/telegram-agent-buttons` desde `dev` → PR a `dev` → prueba con @royal_bans_dev_bot.

## Decisiones tomadas en este plan (corregibles)

- **Dónde aparecen botones:**
  1. Nombres parecidos ("Did you mean…?" / "Who did you mean?"): un botón por persona, `Nombre Apellido (apodo)`.
  2. Varias personas con el mismo nombre exacto, si el bot pregunta cuál: un botón por persona.
  3. Oferta del notice: un botón `📄 Send the barring notice` (en español `📄 Enviar el barring notice`).
- **Qué pasa al tocar:**
  - El bot quita los botones del mensaje y le agrega la elección al final (`→ Raymond Binge Jr`), para que no se toque dos veces.
  - Tocar una persona equivale a decir "es esta": el agente recibe `Button: the user picked "<nombre>" (personId <id>)` y responde con el estado de sus bans.
  - Tocar el notice equivale a pedirlo: el código fija el ban del botón y se manda el PDF.
- **Idioma:** el modelo devuelve el idioma de la respuesta (`language`, código de 2 letras) y el botón lo guarda. La respuesta a un toque sale en ese idioma, aunque el toque no tenga palabras.
- **Datos del botón:** `p:<idioma>:<personId>` o `n:<idioma>:<banId>`, con un máximo de 64 bytes (límite de Telegram). Un botón con datos que no tienen esa forma solo se cierra y no hace nada.
- **Hasta 5 botones por mensaje**, porque la búsqueda devuelve hasta 5 personas.
- **Cómo se mandan:** el nodo de Telegram de n8n no acepta una lista de botones armada por código. Se verificó con un workflow temporal, ya borrado: solo acepta botones fijos, y Telegram rechaza un botón vacío. Por eso hay un envío por cantidad de botones (`Reply 1` … `Reply 5`), y un Switch elige el que corresponde. Sin botones se usa el `Reply` de siempre.
- **Botones viejos:** un botón de una pregunta anterior que no se tocó sigue funcionando como una elección nueva. No es un riesgo, porque el back valida los permisos.

## Review Focus

1. Tocar el botón de una persona → estado de sus bans, en el idioma de la pregunta.
2. Tocar el notice → llega el PDF. Un ban sin notice, o uno de otra sede, → el mensaje de error de siempre.
3. Tocar dos veces rápido, o un botón viejo → no se rompe y no se duplica nada grave.
4. Usuario no vinculado que toca un botón (por ejemplo, un mensaje reenviado) → se ignora como hoy.
5. Las respuestas sin opciones salen igual que antes, sin botones.

---

### Tarea 1: recibir toques de botón (`Incoming`)

**Archivos:**
- Modificar: `n8n/telegram-agent.json`
- Prueba: `test_incoming.js` (scratchpad, se corre desde el repo del back con `node`)

**Interfaces:**
- Produce: nodo `Incoming` (Code) con la salida `{ message, callback }`.
  - `message` tiene la forma de un mensaje de Telegram: `chat`, `from`, `message_id` y `text`.
  - `callback` es `null`, o `{ id, kind: 'person'|'notice'|'invalid', lang, targetId, label, messageId, originalText }`.
  - Todas las referencias `$('Telegram Trigger')` del workflow pasan a `$('Incoming')`.

- [ ] **Paso 1: prueba que falla.** Casos:
  - Un mensaje normal sale igual, con `callback: null`.
  - `p:es:<uuid>` → `kind 'person'`, `lang 'es'`, `label` = texto del botón tocado, `message.text` = `Button: the user picked "<label>" (personId <uuid>). Reply in Spanish.`
  - `n:en:<uuid>` → `kind 'notice'` y texto `Button: the user asked for the barring notice of ban <uuid>. Reply in English.`
  - Datos con otra forma → `kind 'invalid'` y `text: ''`.
  - `message.from` es quien tocó el botón (`callback_query.from`), no el bot.
- [ ] **Paso 2:** correrla. Esperado: falla con "no existe el nodo Incoming".
- [ ] **Paso 3:** agregar `Incoming` entre el trigger y `Private chat?`, poner `updates: ['message','callback_query']` en el trigger y reemplazar las referencias.
- [ ] **Paso 4:** correr esta prueba y las de antes (`test_parse_id`, `test_confirm`, `test_parse_voice`, `test_audio_name`). Esperado: todas `TODO OK`.

### Tarea 2: qué botones lleva cada respuesta

**Interfaces:**
- `Reply format` suma dos campos:
  - `language`: código de 2 letras del idioma de la respuesta.
  - `offerNoticeBanId`: id del ban cuyo notice se ofrece, o `null`.
- `Confirm similar names` devuelve `output.buttons: [{ text, data }]`, con 5 botones como máximo.

- [ ] **Paso 1: prueba que falla** (en `test_confirm.js`):
  - Solo parecidos → un botón por persona, `p:<lang>:<id>`.
  - Dos exactas sin `get_person_bans` → un botón por cada una.
  - Una exacta con estado → sin botones de personas.
  - `offerNoticeBanId` que aparece en las herramientas con `hasNotice: true` y `noticeRequested` en false → botón de notice. Si no aparece, o tiene `hasNotice: false` → sin botón.
  - Toque de notice (`callback.kind === 'notice'`) → `noticeRequested: true` y `noticeBanId` = id del botón, diga lo que diga el modelo.
  - Foto sin pie que pidió el notice → oferta con botón.
  - Idioma desconocido → `en`.
- [ ] **Paso 2:** correrla. Esperado: falla.
- [ ] **Paso 3:** implementar en `Confirm similar names` y en el esquema. En el system prompt, agregar la regla de `Button:` ("llamá a `get_person_bans` con ese personId") y la de `offerNoticeBanId`.
- [ ] **Paso 4:** todas las pruebas en `TODO OK`.

### Tarea 3: mandar los botones y responder al toque

- [ ] **Paso 1: prueba que falla** (en `test_incoming.js`):
  - Existe el Switch `Buttons?`, con salidas 0 a 5 conectadas a `Reply` … `Reply 5`.
  - `Reply k` tiene k botones, y cada uno usa `$json.output.buttons[i]`.
  - Todos siguen hacia `Photos to send` y `Notice requested?`.
  - `Message kind` tiene una salida `button` antes de `text`, que va a `Answer button` (`answerQuery`), a `Close buttons` (`editMessageText`, texto original + `\n\n→ <label>`, sin botones) y, si el tipo no es `invalid`, a `Typing` y `Agent`.
- [ ] **Paso 2:** correrla. Esperado: falla.
- [ ] **Paso 3:** implementar.
- [ ] **Paso 4:** todas las pruebas en `TODO OK`. Publicar en n8n dev (`push_agent.py none`) y validar el workflow. Commit.

### Tarea 4: prueba en Telegram (Telegram Web, @royal_bans_dev_bot)

- [ ] Prender el guardado de ejecuciones mientras dura la prueba.
- [ ] "Raymon binge" → aparecen 2 botones. Tocar "Raymond Binge Jr" → estado de sus bans en español. Los botones desaparecen y queda `→ Raymond Binge Jr`.
- [ ] "Is Zack Ritchie banned?" → estado y botón del notice. Tocarlo → llega el PDF.
- [ ] Audio con un nombre parecido → la respuesta empieza con 🎙️ y trae botones.
- [ ] Foto de ID sin pie → oferta del notice con botón, sin PDF automático.
- [ ] Tocar otra vez un botón viejo → responde sin romperse.
- [ ] Respuesta sin opciones ("hola") → sin botones.
- [ ] Apagar el guardado y borrar las ejecuciones. Commit de docs: nota "Cómo quedó" en el spec. PR a `dev`.
