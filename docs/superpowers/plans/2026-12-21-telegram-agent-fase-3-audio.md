# Agente de Telegram, fase 3 (audio): plan de implementación

> **Para agentes:** sub-skill requerida: superpowers:subagent-driven-development o superpowers:executing-plans. Los pasos usan checkboxes (`- [ ]`).

**Objetivo:** que un mensaje de voz (o un archivo de audio) funcione igual que el texto equivalente: consulta, nombres parecidos, notice.

**Arquitectura:** solo el workflow de n8n (`n8n/telegram-agent.json`). El audio se descarga de Telegram, se transcribe con OpenAI y la transcripción entra al mismo `Agent` como si fuera texto. El back no cambia.

**Tecnología:** n8n (Telegram `file/get`, HTTP Request multipart a `POST https://api.openai.com/v1/audio/transcriptions`, Code node), modelo `gpt-4o-mini-transcribe`.

**Spec:** `docs/superpowers/specs/2026-12-18-telegram-agent-design.md` (5.5 punto 3 "audio/voz → descargar archivo → OpenAI transcripción → texto" y fila "3. Audio" de la sección 6: "Un audio funciona igual que el texto equivalente en las fases 1–2").

## Restricciones globales

- El audio no se guarda en ningún lado (el workflow ya no guarda ejecuciones de ningún tipo).
- La transcripción se trata como texto escrito por el usuario: mismas reglas, mismos controles en código.
- Las reglas de la fase 2 siguen: una foto sin pie nunca manda el notice. Un audio sí puede pedirlo ("send me the notice of …").
- Rama `feature/telegram-agent-voice` desde `dev` → PR a `dev` → prueba con @royal_bans_dev_bot.

## Decisiones tomadas en este plan (corregibles)

- **El bot muestra lo que entendió:** la respuesta a un audio empieza con `🎙️ "<transcripción>"` en una línea aparte. Si entendió mal un nombre, el usuario lo ve enseguida.
- **Límite de 60 segundos:** un audio más largo recibe "Please keep voice messages under a minute." y no se transcribe (costo y tiempo de respuesta).
- **Qué se acepta:** mensajes de voz (`message.voice`) y archivos de audio (`message.audio`). Los videos circulares (`video_note`) siguen con el aviso genérico.
- **Pista para la transcripción:** se le pasa a OpenAI un `prompt` corto ("Venue staff asking whether a person is banned or asking for a barring notice. Includes people's first and last names.") para que escriba mejor los nombres. No se fija el idioma: se detecta solo y el bot contesta en el idioma del audio.

## Review Focus

1. Audio vacío, ruido o silencio → "I couldn't understand the audio, please try again or type it."; no busca nada.
2. Nombre mal transcripto → la búsqueda trae "similar" y el bot pregunta "Did you mean…?" (sale de la fase 1).
3. Audio que pide el notice → manda el PDF (el control de la foto no debe bloquearlo).
4. Audio en español → respuesta en español.
5. Falla la descarga o la transcripción → mensaje de error, sin quedar colgado (timeout corto como en `Read ID`).

---

### Tarea 1: rama de audio en el workflow

**Archivos:**
- Modificar: `n8n/telegram-agent.json`
- Pruebas locales (scratchpad, no van al repo): `test_parse_voice.js` (nuevo) y `test_confirm.js` (existente).

**Interfaces:**
- Produce: el Code node `Parse voice` devuelve `{ found: boolean, chatInput: string, reply: string }`, igual que `Parse ID`, para reutilizar el mismo `if` y el mismo envío de error.
- Consume: `Confirm similar names` pasa a decidir "foto sin pie" con `message.photo` o `message.document` + sin `caption` (hoy usa "sin texto", que también abarcaría al audio).

- [ ] **Paso 1: pruebas que fallan.**
  - `test_parse_voice.js` (carga el código del nodo `Parse voice` desde el JSON):
    - `{ text: "Is Zack Ritchie banned?" }` → `found: true`, `chatInput` = `Is Zack Ritchie banned?`.
    - `{ text: "   " }` y `{}` → `found: false`, `reply` contiene `couldn't understand`.
    - Texto de más de 500 caracteres → `chatInput` recortado a 500.
  - `test_confirm.js`, caso nuevo: mensaje `{ voice: {...} }` con `noticeRequested: true` → se mantiene `true` y la respuesta no cambia.
  - `test_confirm.js`, caso nuevo: el mensaje de voz agrega al principio `🎙️ "<transcripción>"\n\n` a la respuesta; el texto escrito no lo agrega.
- [ ] **Paso 2: correrlas y ver que fallan.**
- [ ] **Paso 3: cambios en el workflow.**
  - `Message kind`: salida nueva `voice` (`message.voice` o `message.audio` existe).
  - `voice` → `Voice too long?` (if `duration > 60`) → sí: mensaje "Please keep voice messages under a minute."; no: `Typing` + `Download audio` (Telegram `file/get` con `voice.file_id` o `audio.file_id`; 3 reintentos; salida de error) → `Transcribe` (HTTP POST multipart a `/v1/audio/transcriptions`, credencial `OpenAI – Royal Bans`, campos `file` = binario `data`, `model` = `gpt-4o-mini-transcribe`, `prompt` = la pista de arriba, `response_format` = `json`; timeout 25 s, 2 intentos; salida de error) → `Parse voice` → `Name read?` existente (se renombra a `Usable input?`) → `Agent`.
  - Errores de `Download audio` y `Transcribe` → mensaje "I couldn't process that audio. Please try again or type it."
  - `Agent.text` queda igual (`message.text || $json.chatInput`).
  - `Confirm similar names`: `onlyPhoto` = `(message.photo || message.document) && !caption`; si el mensaje es de voz, antepone `🎙️ "<transcripción>"` y una línea en blanco a `output.reply`. La transcripción sale de `$('Parse voice')`.
  - `Only text for now`: texto `For now I can read text, voice messages and photos of IDs.`
- [ ] **Paso 4: correr las pruebas y ver que pasan.** `node test_parse_voice.js && node test_confirm.js && node test_parse_id.js` → todo OK.
- [ ] **Paso 5: subir a dev**, verificar que quedó activo, con credenciales y sin guardar ejecuciones.
- [ ] **Paso 6: commit.** `feat(agent): voice messages work like text`

### Tarea 2: prueba en Telegram, doc y merge

- [ ] **Paso 1: generar audios con la voz de Windows** (System.Speech, Zira en inglés y Helena en español) y mandarlos al bot desde Telegram Web:
  - "Is Zack Ritchie banned?" → estado y foto, con la transcripción arriba;
  - "Is Zack Richie banned?" (nombre parecido) → "Did you mean…?";
  - "Send me the barring notice of Zack Ritchie" → llega el PDF;
  - la misma pregunta en español (Helena) → respuesta en español;
  - un audio de silencio → "couldn't understand";
  - un audio de más de 60 s → aviso de duración;
  - regresión: una foto de licence y una consulta de texto siguen igual.
- [ ] **Paso 2: pedirle al usuario un mensaje de voz real** desde su teléfono (Telegram Web no puede grabar desde aquí) y revisar la respuesta.
- [ ] **Paso 3: verificar que no quedaron ejecuciones guardadas.**
- [ ] **Paso 4: actualizar el diseño** (cómo quedó la fase 3) y commit por path.
- [ ] **Paso 5: revisión final, push, PR a `dev`, comentarios de CodeRabbit, merge.**
