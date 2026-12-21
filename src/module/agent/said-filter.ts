import { BanDraftInputDto } from './dto/ban-draft.dto';

/**
 * El modelo a veces inventa el número de incidente o la fecha de fin. n8n manda
 * el mensaje del usuario (encabezado x-agent-message) y estos dos datos solo
 * pasan si el usuario los dijo en ese mensaje. Borrar uno (null) siempre pasa.
 */
const UNIT = String.raw`(?:days?|weeks?|months?|years?|d[ií]as?|semanas?|mes(?:es)?|a[ñn]os?)`;
const COUNT = String.raw`(?:\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce)`;
const MONTH = String.raw`(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|ene|abr|ago|dic)[a-z]*`;
const LENGTH = new RegExp(String.raw`\b${COUNT}\s*${UNIT}\b`, 'i');
const UNTIL = new RegExp(
  String.raw`\b(?:until|till|through|hasta)\b[^.\n]{0,25}?(?:\d{1,2}[/.-]\d{1,2}|\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+|de\s+)?${MONTH}|${MONTH}\s+\d{1,2}|\d{4}-\d{2}-\d{2})`,
  'i',
);
const FOREVER =
  /\b(?:forever|permanent(?:ly)?|indefinite(?:ly)?|lifetime|para siempre|de por vida)\b/i;

export function dropUnsaid(
  input: BanDraftInputDto,
  said: string | undefined,
): BanDraftInputDto {
  if (said === undefined) return input;
  const out = { ...input };
  if (
    typeof out.incidentNumber === 'number' &&
    // Suelto: "E12345" (el evento de la policía) no es el incidente 12345
    !new RegExp(
      String.raw`(^|[^0-9A-Za-z])${out.incidentNumber}([^0-9A-Za-z]|$)`,
    ).test(said)
  ) {
    delete out.incidentNumber;
  }
  if (
    typeof out.endingDate === 'string' &&
    !(LENGTH.test(said) || UNTIL.test(said) || FOREVER.test(said))
  ) {
    delete out.endingDate;
  }
  return out;
}

/** El encabezado viene con encodeURIComponent; mal codificado = como si no viniera. */
export function readSaid(header: unknown): string | undefined {
  if (typeof header !== 'string') return undefined;
  try {
    return decodeURIComponent(header);
  } catch {
    return undefined;
  }
}
