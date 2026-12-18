/**
 * Backfill de barring notices.
 *
 * Para cada ban aprobado que no tiene notice guardado:
 *   - si el documento ya existe en la carpeta de Drive del entorno, lo vincula;
 *   - si no existe, n8n lo genera (sin mandar mail) y se vincula.
 *
 * El Drive es compartido entre dev y prod: cada entorno usa su propia carpeta
 * (BAN_NOTICE_DRIVE_FOLDER_ID). El script se niega a correr sin esa variable.
 *
 * Uso:
 *   npm run backfill:ban-notices                     # simulación (no toca nada)
 *   npm run backfill:ban-notices -- --apply          # aplica
 *   npm run backfill:ban-notices -- --apply --limit 5
 *   NODE_ENV=production npm run backfill:ban-notices -- --apply --confirm-production
 *
 * Variables (.env.<NODE_ENV>): DATABASE_URL, BAN_NOTICE_SECRET,
 * BAN_NOTICE_BACKFILL_URL, BAN_NOTICE_DRIVE_FOLDER_ID
 */
import { config } from 'dotenv';
import { DataSource } from 'typeorm';

const NODE_ENV = process.env.NODE_ENV || 'development';
const ENV_FILE = `.env.${NODE_ENV}`;
// override: el archivo del entorno manda sobre lo que haya exportado la terminal,
// así la base y la carpeta siempre salen del mismo archivo.
const envFromFile = config({ path: ENV_FILE, override: true }).parsed ?? {};

/** Carpeta "barring" de producción: solo se permite con --confirm-production. */
const PROD_FOLDER_ID = '1Czt38U571-dPxySF_TYH8ZXWMPwZ9pNQ';
const SECRET_HEADER = 'x-ban-notice-secret';

interface Args {
  apply: boolean;
  limit?: number;
  confirmProduction: boolean;
}

interface BanRow {
  id: string;
  incidentNumber: number;
  startingDate: Date;
  howlong: { years: string; months: string; days: string } | null;
  motive: string[];
  name: string;
  lastName: string;
  gender: string;
}

interface BackfillResponse {
  fileId: string | null;
  created: boolean;
  wouldCreate?: boolean;
  fileName?: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { apply: false, confirmProduction: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') args.apply = true;
    else if (a === '--confirm-production') args.confirmProduction = true;
    else if (a === '--limit') args.limit = Number(argv[++i]);
    else throw new Error(`Argumento desconocido: ${a}`);
  }
  if (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1)) {
    throw new Error('--limit tiene que ser un entero positivo');
  }
  return args;
}

/** Exige que la variable esté definida en el archivo del entorno (no solo en la terminal). */
function requireEnv(name: string): string {
  const value = envFromFile[name];
  if (!value) throw new Error(`Falta la variable ${name} en ${ENV_FILE}`);
  return value;
}

function validateResponse(result: BackfillResponse, dryRun: boolean): BackfillResponse {
  const okFileId =
    typeof result?.fileId === 'string' && result.fileId.length > 0;
  if (typeof result?.fileName !== 'string' || !result.fileName) {
    throw new Error(`Respuesta de n8n inválida: ${JSON.stringify(result)}`);
  }
  if (dryRun) {
    if (!okFileId && result.wouldCreate !== true) {
      throw new Error(`Respuesta de n8n inválida: ${JSON.stringify(result)}`);
    }
  } else if (!okFileId || typeof result.created !== 'boolean') {
    throw new Error(`Respuesta de n8n inválida: ${JSON.stringify(result)}`);
  }
  return result;
}

function dbHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '(no se pudo leer el host)';
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function callBackfill(
  url: string,
  secret: string,
  body: unknown,
): Promise<BackfillResponse> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [SECRET_HEADER]: secret },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      if (!text) throw new Error('n8n respondió vacío');
      return JSON.parse(text) as BackfillResponse;
    } catch (error) {
      lastError = error;
      if (attempt === 1) await sleep(3000);
    }
  }
  throw lastError;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const databaseUrl = requireEnv('DATABASE_URL');
  const secret = requireEnv('BAN_NOTICE_SECRET');
  const backfillUrl = requireEnv('BAN_NOTICE_BACKFILL_URL');
  const folderId = requireEnv('BAN_NOTICE_DRIVE_FOLDER_ID');

  const isProdFolder = folderId === PROD_FOLDER_ID;
  // La carpeta tiene que corresponder al entorno: evita guardar en una base
  // IDs de archivos de la carpeta del otro entorno.
  if (isProdFolder !== (NODE_ENV === 'production')) {
    throw new Error(
      `La carpeta de Drive (${isProdFolder ? 'producción' : 'no producción'}) no ` +
        `corresponde a NODE_ENV=${NODE_ENV}. Revisá ${ENV_FILE}.`,
    );
  }
  if (isProdFolder && !args.confirmProduction) {
    throw new Error(
      'Esto apunta a PRODUCCIÓN (carpeta "barring" o NODE_ENV=production). ' +
        'Si es intencional, agregá --confirm-production.',
    );
  }

  console.log('──────── Backfill de barring notices ────────');
  console.log(`Modo:          ${args.apply ? 'APLICAR' : 'SIMULACIÓN (sin cambios)'}`);
  console.log(`Entorno:       ${NODE_ENV} (${ENV_FILE})`);
  console.log(`Base de datos: ${dbHost(databaseUrl)}`);
  console.log(`Carpeta Drive: ${folderId}${isProdFolder ? ' (PRODUCCIÓN)' : ''}`);
  if (args.limit) console.log(`Límite:        ${args.limit}`);
  console.log('─────────────────────────────────────────────\n');

  const ds = new DataSource({ type: 'postgres', url: databaseUrl, entities: [] });
  await ds.initialize();

  try {
    const bans: BanRow[] = await ds.query(
      `SELECT b.id, b."incidentNumber", b."startingDate", b.howlong, b.motive,
              p.name, p."lastName", p.gender
         FROM "banned" b
         JOIN "Persons" p ON p.id = b."personId"
        WHERE b."noticeFileId" IS NULL
          AND EXISTS (SELECT 1 FROM "BannedPlaces" bp
                       WHERE bp."bannedId" = b.id AND bp.status = 'approved')
        ORDER BY b."startingDate", b."incidentNumber"
        ${args.limit ? 'LIMIT ' + args.limit : ''}`,
    );

    console.log(`Bans aprobados sin notice: ${bans.length}\n`);

    const totals = {
      linked: 0,
      created: 0,
      skipped: 0,
      wouldLink: 0,
      wouldCreate: 0,
      errors: 0,
    };

    for (const [i, ban] of bans.entries()) {
      const label = `[${i + 1}/${bans.length}] #${ban.incidentNumber} ${ban.name} ${ban.lastName}`;
      try {
        const raw = await callBackfill(backfillUrl, secret, {
          dryRun: !args.apply,
          driveFolderId: folderId,
          ban: {
            id: ban.id,
            incidentNumber: ban.incidentNumber,
            startingDate: new Date(ban.startingDate).toISOString(),
            howlong: ban.howlong,
            motive: ban.motive,
          },
          person: { name: ban.name, lastName: ban.lastName, gender: ban.gender },
        });
        const result = validateResponse(raw, !args.apply);

        if (!args.apply) {
          if (result.fileId) {
            totals.wouldLink++;
            console.log(`${label} → vincularía documento existente (${result.fileName})`);
          } else {
            totals.wouldCreate++;
            console.log(`${label} → generaría "${result.fileName}"`);
          }
          continue;
        }

        // Se vuelve a exigir que siga sin notice y aprobado al momento de escribir
        const [, affected] = (await ds.query(
          `UPDATE "banned" b SET "noticeFileId" = $1, "noticeGeneratedAt" = now()
            WHERE b."id" = $2 AND b."noticeFileId" IS NULL
              AND EXISTS (SELECT 1 FROM "BannedPlaces" bp
                           WHERE bp."bannedId" = b.id AND bp.status = 'approved')`,
          [result.fileId, ban.id],
        )) as [unknown[], number];

        if (!affected) {
          totals.skipped++;
          console.warn(
            `${label} → OMITIDO: ya tenía notice o dejó de estar aprobado.` +
              (result.created
                ? ` Se generó ${result.fileId} y quedó sin vincular (revisar en Drive).`
                : ''),
          );
        } else {
          if (result.created) totals.created++;
          else totals.linked++;
          console.log(
            `${label} → ${result.created ? 'generado' : 'vinculado'} ${result.fileId}`,
          );
        }

        // Respetar las cuotas de las APIs de Google
        if (result.created) await sleep(1500);
      } catch (error: any) {
        totals.errors++;
        console.error(`${label} → ERROR: ${error?.message ?? error}`);
      }
    }

    console.log('\n──────── Resumen ────────');
    if (args.apply) {
      console.log(`Generados:  ${totals.created}`);
      console.log(`Vinculados: ${totals.linked}`);
      console.log(`Omitidos:   ${totals.skipped}`);
    } else {
      console.log(`Generaría:  ${totals.wouldCreate}`);
      console.log(`Vincularía: ${totals.wouldLink}`);
    }
    console.log(`Errores:    ${totals.errors}`);
    if (totals.errors) process.exitCode = 1;
  } finally {
    await ds.destroy();
  }
}

main().catch((error) => {
  console.error(`\n✖ ${error?.message ?? error}`);
  process.exit(1);
});
