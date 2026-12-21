# Workflow de n8n: agente de Telegram

`telegram-agent.json` es el workflow de **dev**. Fases incluidas: vinculación (0) y consulta + notice (1). No contiene tokens ni secretos. Si se cambia en n8n, volver a exportarlo acá.

## Importar en dev

1. En el back de dev, cargar `AGENT_SECRET` y desplegar.
2. En n8n, crear la credencial **Header Auth** `Agent secret (back) – DEV`: Name `x-agent-secret`, Value el mismo `AGENT_SECRET`.
3. Importar el archivo y revisar que cada nodo haya tomado su credencial: `Telegram – DEV`, `OpenAI – Royal Bans` y `Agent secret (back) – DEV`.
4. Revisar la URL del back en el nodo `Config` y activar el workflow.

## Pasar a prod

Duplicar el workflow y cambiar: las credenciales a `Telegram – PROD` y `Agent secret (back) – PROD` (con otro secreto), la URL del nodo `Config` y el nombre.

## A tener en cuenta

- **Un webhook por bot:** al probar el trigger desde el editor, n8n cambia el webhook del bot a la URL de prueba y el workflow activo deja de recibir mensajes. Al terminar, desactivarlo y volver a activarlo. No probar nunca desde el editor con el bot de prod.
- El ID de Telegram que recibe el back sale siempre del mensaje (`message.from.id`); el modelo no puede elegirlo.
- El modelo solo elige de qué ban enviar el notice: el PDF lo pide y lo envía n8n, y el back valida los permisos.
- Las ejecuciones exitosas no se guardan, porque contienen datos personales. Para depurar en dev se puede activar en Settings → Save successful production executions.
- La memoria de la conversación vive en n8n y se pierde si se reinicia.
