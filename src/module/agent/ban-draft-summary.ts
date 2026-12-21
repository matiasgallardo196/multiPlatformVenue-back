import { BAN_MOTIVES, isOtherMotive } from '../../shared/ban-motives';
import { BanDraftData } from '../../shared/entities/banDraft.entity';

/** Todo lo que hace falta para armar el borrador; lo resuelve BanDraftService. */
export interface DraftSummaryInput {
  data: BanDraftData;
  /** Persona elegida (existente o nueva), o null si todavía no hay. */
  person: { fullName: string; nickname: string | null; isNew: boolean } | null;
  /** Locales elegidos que existen. */
  places: { id: string; name: string }[];
  /** Locales elegidos donde la persona ya tiene un ban activo. */
  activeBanPlaceNames: string[];
  /** Motivo por el que BannedService.create rechazaría todo el pedido. */
  blockingConflict: string | null;
  incidentNumberTaken: boolean;
}

export interface DraftSummary {
  missing: string[];
  problems: string[];
  notes: string[];
  canConfirm: boolean;
  text: string;
}

const MISSING = 'MISSING';
const EMPTY = '—';

const filled = (value: unknown) =>
  value !== null &&
  value !== undefined &&
  !(typeof value === 'string' && value.trim() === '') &&
  !(Array.isArray(value) && value.length === 0);

/** "2026-12-21" -> "21 December 2026" (sin zona horaria: es una fecha de calendario). */
function formatDate(value?: string | null): string {
  if (!value) return MISSING;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-AU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

/**
 * Arma el borrador que ve el usuario antes de confirmar. Es determinista y
 * siempre en inglés: lo que se confirma es exactamente este texto.
 */
export function summarizeDraft(input: DraftSummaryInput): DraftSummary {
  const { data, person, places } = input;

  const missing: string[] = [];
  if (!person) missing.push('person');
  if (!filled(data.incidentNumber)) missing.push('incident number');
  if (!filled(data.startingDate)) missing.push('ban start date');
  if (!filled(data.endingDate)) missing.push('ban end date');
  if (!filled(data.motive)) missing.push('reasons');
  if (!filled(data.otherReasons)) missing.push('other reasons (what happened)');
  if (!filled(data.incidentReport)) missing.push('incident report');
  if (typeof data.policeNotified !== 'boolean') {
    missing.push('whether police were notified');
  } else if (data.policeNotified) {
    if (!filled(data.policeNotifiedDate))
      missing.push('police notification date');
    if (!filled(data.policeNotifiedTime))
      missing.push('police notification time');
    if (!filled(data.policeNotifiedEvent)) missing.push('police event number');
  }
  if (!filled(data.placeIds)) missing.push('venues');

  const problems: string[] = [];
  for (const motive of data.motive ?? []) {
    if (
      !isOtherMotive(motive) &&
      !(BAN_MOTIVES as readonly string[]).includes(motive)
    ) {
      problems.push(`Unknown reason: ${motive}.`);
    }
  }
  if (
    data.startingDate &&
    data.endingDate &&
    data.endingDate < data.startingDate
  ) {
    problems.push('The ban end date is before the start date.');
  }
  if (input.incidentNumberTaken) {
    problems.push(`Incident number ${data.incidentNumber} is already used.`);
  }
  if (input.blockingConflict) problems.push(input.blockingConflict);
  if ((data.placeIds ?? []).length > places.length) {
    problems.push('Some venues do not exist.');
  }

  const notes: string[] = [];
  const banned = new Set(input.activeBanPlaceNames);
  if (places.length > 0 && places.every((p) => banned.has(p.name))) {
    problems.push(
      `Already banned at every chosen venue: ${[...banned].join(', ')}.`,
    );
  } else {
    for (const name of input.activeBanPlaceNames) {
      notes.push(`${name}: already banned there, it will not be added.`);
    }
  }

  const text = renderText(input);
  const lines = [text];
  if (notes.length) lines.push('', ...notes.map((n) => `Note: ${n}`));
  if (problems.length) lines.push('', ...problems.map((p) => `Problem: ${p}`));

  return {
    missing,
    problems,
    notes,
    canConfirm: missing.length === 0 && problems.length === 0,
    text: lines.join('\n'),
  };
}

function renderText({ data, person, places }: DraftSummaryInput): string {
  const personText = person
    ? `${person.fullName}${person.isNew ? ' (new person)' : person.nickname ? ` (${person.nickname})` : ''}`
    : MISSING;
  const optional = (value?: string | null) =>
    filled(value) ? String(value).trim() : EMPTY;

  let police = MISSING;
  if (data.policeNotified === false) police = 'No';
  if (data.policeNotified === true) {
    police = `Yes, ${formatDate(data.policeNotifiedDate)} at ${data.policeNotifiedTime || MISSING}, event ${data.policeNotifiedEvent || MISSING}`;
  }
  const photos = data.photoUrls?.length ?? 0;

  return [
    'BAN DRAFT',
    `Person: ${personText}`,
    `Incident number: ${filled(data.incidentNumber) ? data.incidentNumber : MISSING}`,
    `Ban from: ${formatDate(data.startingDate)}`,
    `Ban until: ${formatDate(data.endingDate)}`,
    `Venues: ${places.length ? places.map((p) => p.name).join(', ') : MISSING}`,
    `Reasons: ${filled(data.motive) ? data.motive!.join('; ') : MISSING}`,
    `Other reasons: ${filled(data.otherReasons) ? data.otherReasons!.trim() : MISSING}`,
    'Incident report:',
    filled(data.incidentReport) ? data.incidentReport!.trim() : MISSING,
    `People involved: ${optional(data.peopleInvolved)}`,
    `Action taken: ${optional(data.actionTaken)}`,
    `Police notified: ${police}`,
    `Photos: ${photos ? `${photos} to add` : 'none'}`,
  ].join('\n');
}
